import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { loadRostersFromWorkspace } from "../../../../shared/rosters/privateRoster";
import { openPdfPrintDialog, openPrintWindow } from "../../../../lib/browser/browserPrint";
import { fetchLessonPlan, fetchInstructorClasses, resultRosterApi, type InstructorClass, type InstructorSession } from "../../../../lib/serverApi";
import type { PdfArtifact } from "../../../../shared/pdf/types";
import { SavedEntry } from "../PrintPlans.logic";
export function usePlanPrintPreviewLogic({ session, courses, week, combined, marking = false, interleaved = false }: {
    session: InstructorSession;
    courses: InstructorClass[];
    week: string;
    combined: boolean;
    marking?: boolean;
    interleaved?: boolean;
}) {
    const { capabilities, loading: authLoading } = useAuth();
    const workspace = usePrivateWorkspace();
    const newSchema = authLoading || capabilities !== undefined;
    const epoch = useRef(0);
    const renderedEpoch = useRef(-1);
    const courseScope = JSON.stringify([courses.map(course => course.id), week, marking, interleaved]);
    const scope = useRef({ session: session.id, account: workspace.accountId, locked: workspace.isLocked, workspace: workspace.workspace, courseScope });
    if (scope.current.session !== session.id || scope.current.account !== workspace.accountId || scope.current.locked !== workspace.isLocked || scope.current.workspace !== workspace.workspace || scope.current.courseScope !== courseScope) {
        scope.current = { session: session.id, account: workspace.accountId, locked: workspace.isLocked, workspace: workspace.workspace, courseScope }; epoch.current++;
    }
    const [artifact, setArtifact] = useState<PdfArtifact | null>(null);
    const [printDocument, setPrintDocument] = useState<Document | null>(null);
    const [previewHtml, setPreviewHtml] = useState<string | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let active = true;
        const currentEpoch = ++epoch.current;
        const isCurrent = () => active && currentEpoch === epoch.current;
        const clear = () => { epoch.current++; setArtifact(null); setPrintDocument(null); setPreviewHtml(null); setPreviewUrl(null); setLoading(false); setError(""); };
        const offClear = workspace.onClear(clear);
        let objectUrl: string | null = null;
        setArtifact(null);
        setPrintDocument(null);
        setPreviewHtml(null);
        setPreviewUrl(null);
        setLoading(true);
        setError("");

        async function loadPreview() {
            try {
                if (newSchema && (marking || interleaved) && workspace.isLocked) throw new Error("Marking sheets are unavailable until the roster is ready.");
                const results = await Promise.all(courses.map(async (course) => ({
                    course,
                    plan: (await fetchLessonPlan(session.id, course.id, week)).plan,
                })));
                if (!isCurrent()) return;
                const saved = results.filter((entry): entry is SavedEntry =>
                    entry.plan !== null
                );
                if (!saved.length) return;

                if (marking || interleaved) {
                    const { buildCombinedSkillMarkingDocument } = await import(
                        "../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument"
                    );
                    let studentsByClass: Map<string, {name: string}[]>;
                    if (newSchema) {
                        const [assigned, roster] = await Promise.all([fetchInstructorClasses(session.id), loadRostersFromWorkspace({ sessionId: session.id, workspace })]);
                        if (!isCurrent()) return;
                        const allowed = new Set(assigned.classes.map(course => course.id));
                        if (saved.some(entry => !allowed.has(entry.course.id))) throw new Error("Your class access changed. Refresh the page before printing.");
                        const confirmed = await Promise.all(saved.map(entry => resultRosterApi.get(entry.course.id)));
                        if (!isCurrent()) return;
                        studentsByClass = new Map(saved.map((entry, index) => {
                            const ids = new Set(confirmed[index].enrolmentIds);
                            const students = (roster?.students ?? []).filter(student => student.class_id === entry.course.id && student.enrolment_id && ids.has(student.enrolment_id) && !student.waitlist);
                            if (new Set(students.map(student => student.enrolment_id)).size !== students.length) throw new Error("Resolve duplicate roster identities before printing.");
                            return [entry.course.id, students.map(student => ({ name: student.name }))];
                        }));
                    } else {
                        const { loadMarkingStudents } = await import("../loadMarkingStudents");
                        studentsByClass = new Map(saved.map(entry => [entry.course.id, loadMarkingStudents(session, entry.course)]));
                    }
                    const buildDocument = interleaved
                        ? (await import("../../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument")).buildLessonPlanMarkingDocument
                        : buildCombinedSkillMarkingDocument;
                    const prepared = buildDocument(session, saved.map((entry) => ({
                        ...entry, students: studentsByClass.get(entry.course.id) ?? [],
                    })));
                    if (!isCurrent()) return;
                    renderedEpoch.current = currentEpoch;
                    setPrintDocument(prepared);
                    setPreviewHtml(`<!doctype html>${prepared.documentElement.outerHTML}`);
                    return;
                }
                const { generateCombinedLessonPlanPdf, generateLessonPlanPdf } =
                    await import("../../../../workflows/swimming/print/lesson-plan/generateLessonPlanPdf");
                const pdf = combined
                    ? await generateCombinedLessonPlanPdf(session, saved)
                    : await generateLessonPlanPdf(session, saved[0].course, saved[0].plan);
                if (!isCurrent()) return;
                objectUrl = URL.createObjectURL(pdf.blob);
                renderedEpoch.current = currentEpoch;
                setArtifact(pdf);
                setPreviewUrl(objectUrl);
            } catch (e) {
                if (isCurrent()) {
                    setError(e instanceof Error
                        ? e.message
                        : "Unable to load the lesson plan preview.");
                }
            } finally {
                if (isCurrent()) setLoading(false);
            }
        }
        void loadPreview();
        return () => {
            active = false; epoch.current++; offClear();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [session.id, courses, week, combined, marking, interleaved, retry, newSchema, workspace.isLocked, workspace.accountId, workspace.workspace, workspace.onClear]);

    async function printPdf() {
        if (newSchema && (marking || interleaved) && (workspace.isLocked || renderedEpoch.current !== epoch.current)) return;
        if (printDocument) {
            const target = openPrintWindow(printDocument.title);
            if (!target) {
                setError("Allow popups to print your PDF.");
                return;
            }
            try {
                const { printPreparedAttendanceDocument } = await import(
                    "../../../../workflows/swimming/print/attendance/printAttendanceHtml"
                );
                await printPreparedAttendanceDocument(printDocument, target);
            } catch (cause) {
                target.close();
                setError(cause instanceof Error ? cause.message : "Unable to print the prepared sheets.");
            }
            return;
        }
        if (!artifact) return;
        const target = openPrintWindow(artifact.title);
        if (!target) {
            setError("Allow popups to print your PDF.");
            return;
        }
        if (!openPdfPrintDialog(artifact.blob, target, artifact)) {
            target.close();
            setError("Unable to print the PDF.");
        }
    }

    return {
        view: "ready" as const,
        error,
        setRetry,
        canPrint: Boolean(artifact || printDocument) && !(newSchema && (marking || interleaved) && (workspace.isLocked || renderedEpoch.current !== epoch.current)),
        previewHtml: newSchema && (marking || interleaved) && (workspace.isLocked || renderedEpoch.current !== epoch.current) ? null : previewHtml,
        printPdf,
        loading,
        previewUrl,
        combined,
    };

}


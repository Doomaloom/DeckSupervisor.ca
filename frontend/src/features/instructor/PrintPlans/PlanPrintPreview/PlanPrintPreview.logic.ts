import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { loadRostersFromWorkspace } from "../../../../shared/rosters/privateRoster";
import { openPdfPrintDialog, openPrintWindow } from "../../../../lib/browser/browserPrint";
import { fetchLessonPlan, type InstructorClass, type InstructorSession } from "../../../../lib/serverApi";
import { fetchFreshLessonPlans } from "../../../../lib/api/staffing/lessonPlanBatch";
import type { PdfArtifact } from "../../../../shared/pdf/types";
import type { SavedEntry } from "../PrintPlans.logic";

type WeekSnapshot = Awaited<ReturnType<typeof fetchFreshLessonPlans>>;

function versionOf(snapshot: WeekSnapshot) {
    return JSON.stringify([
        snapshot.plans.map(p => [p.class_id, p.revision]),
        snapshot.rosters.map(r => [r.class_id, r.revision]),
    ]);
}

function readError(cause: unknown) {
    if ((cause as { status?: number } | null)?.status === 403) {
        return "Your class access changed. Refresh the page before printing.";
    }
    return cause instanceof Error ? cause.message : "Unable to load the lesson plan preview.";
}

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
    const version = useRef("");
    const epoch = useRef(0);
    const renderedEpoch = useRef(-1);
    const courseScope = JSON.stringify([courses.map(course => course.id), week, combined, marking, interleaved, newSchema]);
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

    function currentWeek(signal?: AbortSignal) {
        return fetchFreshLessonPlans(session.id, courses.map(c => ({ class_id: c.id, weeks: [week] })),
            { includeRosters: marking || interleaved, signal });
    }

    useEffect(() => {
        const controller = new AbortController();
        let active = true;
        const currentEpoch = ++epoch.current;
        const isCurrent = () => active && currentEpoch === epoch.current;
        let objectUrl: string | null = null;
        const clear = () => {
            controller.abort();
            epoch.current++;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            objectUrl = null;
            setArtifact(null);
            setPrintDocument(null);
            setPreviewHtml(null);
            setPreviewUrl(null);
            setLoading(false);
            setError("");
        };
        const offClear = workspace.onClear(clear);
        setArtifact(null);
        setPrintDocument(null);
        setPreviewHtml(null);
        setPreviewUrl(null);
        setLoading(true);
        setError("");

        async function loadPreview() {
            try {
                if (newSchema && (marking || interleaved) && workspace.isLocked) throw new Error("Marking sheets are unavailable until the roster is ready.");
                let saved: SavedEntry[];
                let confirmed: WeekSnapshot["rosters"] = [];
                if (newSchema) {
                    // Let an immediate StrictMode cleanup cancel before the first network read.
                    await Promise.resolve();
                    if (!isCurrent()) return;
                    const batch = await currentWeek(controller.signal);
                    if (!isCurrent()) return;
                    version.current = versionOf(batch);
                    confirmed = batch.rosters;
                    const byClass = new Map(batch.plans.map(plan => [plan.class_id, plan]));
                    saved = courses.flatMap(course => {
                        const plan = byClass.get(course.id);
                        return plan ? [{ course, plan }] : [];
                    });
                } else {
                    const results = await Promise.all(courses.map(async course => ({
                        course, plan: (await fetchLessonPlan(session.id, course.id, week)).plan,
                    })));
                    if (!isCurrent()) return;
                    saved = results.filter((entry): entry is SavedEntry => entry.plan !== null);
                }
                if (!saved.length) return;

                if (marking || interleaved) {
                    const [buildDocument, roster] = await Promise.all([
                        interleaved
                            ? import("../../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument").then(m => m.buildLessonPlanMarkingDocument)
                            : import("../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument").then(m => m.buildCombinedSkillMarkingDocument),
                        newSchema ? loadRostersFromWorkspace({ sessionId: session.id, workspace }) : null,
                    ]);
                    if (!isCurrent()) return;
                    let studentsByClass: Map<string, {name: string}[]>;
                    if (newSchema) {
                        const allowed = new Map(confirmed.map(r => [r.class_id, new Set(r.enrolmentIds)]));
                        const seen = new Set<string>();
                        studentsByClass = new Map(saved.map(entry => [entry.course.id, []]));
                        for (const student of roster?.students ?? []) {
                            const id = student.enrolment_id;
                            if (!student.class_id || !id || student.waitlist || !allowed.get(student.class_id)?.has(id)) continue;
                            if (seen.has(id)) throw new Error("Resolve duplicate roster identities before printing.");
                            seen.add(id);
                            studentsByClass.get(student.class_id)?.push({ name: student.name });
                        }
                    } else {
                        const { loadMarkingStudents } = await import("../loadMarkingStudents");
                        studentsByClass = new Map(saved.map(entry => [entry.course.id, loadMarkingStudents(session, entry.course)]));
                    }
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
                    setError(readError(e));
                }
            } finally {
                if (isCurrent()) setLoading(false);
            }
        }
        void loadPreview();
        return () => {
            active = false; controller.abort(); epoch.current++; offClear();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [session.id, courses, week, combined, marking, interleaved, retry, newSchema, workspace.isLocked, workspace.accountId, workspace.workspace, workspace.onClear]);

    const displayed = renderedEpoch.current;
    const available = !newSchema || (displayed === epoch.current &&
        !((marking || interleaved) && workspace.isLocked));

    async function printPdf() {
        if (!available || displayed !== epoch.current || (!printDocument && !artifact)) return;
        const started = epoch.current;
        const target = openPrintWindow(printDocument?.title ?? artifact!.title);
        if (!target) {
            setError("Allow popups to print your PDF.");
            return;
        }
        // Open synchronously for popup blockers. Never give a window an old
        // document after a lock, reassignment or a changed plan/roster.
        if (newSchema) {
            try {
                const fresh = await currentWeek();
                if (started !== epoch.current) return target.close();
                if (version.current !== versionOf(fresh)) {
                    throw new Error("The lesson plans or roster changed. Refresh the preview before printing.");
                }
            } catch (cause) {
                target.close();
                if (started === epoch.current) {
                    renderedEpoch.current = -1;
                    setPrintDocument(null);
                    setArtifact(null);
                    setPreviewHtml(null);
                    setPreviewUrl(null);
                    setError(readError(cause));
                }
                return;
            }
        }
        if (printDocument) {
            try {
                const { printPreparedAttendanceDocument } = await import(
                    "../../../../workflows/swimming/print/attendance/printAttendanceHtml"
                );
                if (started !== epoch.current) return target.close();
                await printPreparedAttendanceDocument(printDocument, target);
            } catch (cause) {
                target.close();
                if (started === epoch.current) setError(cause instanceof Error ? cause.message : "Unable to print the prepared sheets.");
            }
            return;
        }
        if (artifact && !openPdfPrintDialog(artifact.blob, target, artifact)) {
            target.close();
            setError("Unable to print the PDF.");
        }
    }

    return {
        view: "ready" as const,
        error,
        setRetry,
        canPrint: available && Boolean(artifact || printDocument),
        previewHtml: available ? previewHtml : null,
        printPdf,
        loading,
        previewUrl: available ? previewUrl : null,
        combined,
    };

}


import { useEffect, useMemo, useRef, useState } from "react";
import { usePageHandoff } from "../../../../app/hooks/usePageHandoff";
import { useAuth } from "../../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { loadRostersFromWorkspace } from "../../../../shared/rosters/privateRoster";
import { openPdfPrintDialog, openPrintWindow } from "../../../../lib/browser/browserPrint";
import { fetchLessonPlan, type InstructorClass, type InstructorSession } from "../../../../lib/serverApi";
import { fetchFreshLessonPlans } from "../../../../lib/api/staffing/lessonPlanBatch";
import { lessonPlanGeneration } from "../../../../lib/cache/lessonPlanCache";
import type { PdfArtifact } from "../../../../shared/pdf/types";
import type { SavedEntry } from "../PrintPlans.logic";

type WeekSnapshot = Awaited<ReturnType<typeof fetchFreshLessonPlans>>;
type PreviewWeek = {
    validUntil: number;
    includesRosters: boolean;
    response: Promise<WeekSnapshot>;
};

function versionOf(snapshot: WeekSnapshot, includeRosters: boolean) {
    return JSON.stringify([
        snapshot.plans.map(p => [p.class_id, p.revision]),
        includeRosters ? snapshot.rosters.map(r => [r.class_id, r.revision]) : [],
    ]);
}

function studentsForPreview(
    saved: SavedEntry[],
    confirmed: WeekSnapshot["rosters"],
    roster: Awaited<ReturnType<typeof loadRostersFromWorkspace>>,
) {
    const allowed = new Map(confirmed.map(r => [r.class_id, new Set(r.enrolmentIds)]));
    const students = new Map<string, { name: string }[]>(saved.map(entry => [entry.course.id, []]));
    const seen = new Set<string>();
    for (const student of roster?.students ?? []) {
        const id = student.enrolment_id;
        if (!student.class_id || !id || student.waitlist || !allowed.get(student.class_id)?.has(id)) continue;
        if (seen.has(id)) throw new Error("Resolve duplicate roster identities before printing.");
        seen.add(id);
        students.get(student.class_id)?.push({ name: student.name });
    }
    return students;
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
    const [artifact, setArtifact] = useState<PdfArtifact | null>(null);
    const [printDocument, setPrintDocument] = useState<Document | null>(null);
    const [previewHtml, setPreviewHtml] = useState<string | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    const includeRosters = marking || interleaved;

    // Switching format changes the document. Changing the week, classes or
    // private workspace also changes which data may be used to build it.
    const generation = lessonPlanGeneration();
    const source = useMemo(() => ({
        sessionId: session.id,
        deadline: session.windowEnd ? Date.parse(session.windowEnd) : Infinity,
        classes: courses.map(c => ({ class_id: c.id, weeks: [week] })),
    }), [
        session.id, session.windowEnd, courses, week, retry, newSchema, generation, capabilities?.accountId,
        workspace.accountId, workspace.isLocked, workspace.workspace, workspace.onClear,
    ]);
    const documentKey = useMemo(() => ({ source, combined, marking, interleaved }),
        [source, combined, marking, interleaved]);
    // Hide the old document during render, before effect cleanup can run.
    const lastDocument = useRef(documentKey);
    if (lastDocument.current !== documentKey) {
        lastDocument.current = documentKey;
        epoch.current++;
    }

    // Only the server response is shared across formats. Each renderer
    // loads names separately from the current private workspace.
    const recent = usePageHandoff<PreviewWeek>();
    const weekRequest = useRef<AbortController | null>(null);
    function forgetWeek() {
        recent.clear();
        weekRequest.current?.abort();
        weekRequest.current = null;
    }
    useEffect(() => forgetWeek, [source]);

    function checkAccess() {
        if (generation !== lessonPlanGeneration() || !(Date.now() < source.deadline) ||
            (capabilities?.accountId && workspace.accountId && capabilities.accountId !== workspace.accountId)) {
            throw new Error("Your class access changed. Refresh the page before printing.");
        }
    }

    function currentWeek(signal?: AbortSignal) {
        return fetchFreshLessonPlans(source.sessionId, source.classes, { includeRosters, signal });
    }

    function previewWeek() {
        const previous = recent.take();
        if (previous && Date.now() < previous.validUntil &&
            (!includeRosters || previous.includesRosters)) {
            // Keep the original deadline even across several quick changes.
            recent.offer(previous);
            return previous.response;
        }
        forgetWeek();
        weekRequest.current = new AbortController();
        const opening: PreviewWeek = {
            includesRosters: includeRosters,
            validUntil: Math.min(Date.now() + 5000, source.deadline),
            response: currentWeek(weekRequest.current.signal),
        };
        // Offer before awaiting so a blur or session write also drops a slow reply.
        recent.offer(opening);
        return opening.response;
    }

    useEffect(() => {
        let active = true;
        const currentEpoch = ++epoch.current;
        const isCurrent = () => active && currentEpoch === epoch.current;
        let objectUrl: string | null = null;
        const clear = () => {
            forgetWeek();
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
                if (newSchema && includeRosters && workspace.isLocked) throw new Error("Marking sheets are unavailable until the roster is ready.");
                let saved: SavedEntry[];
                let confirmed: WeekSnapshot["rosters"] = [];
                if (newSchema) {
                    // Let an immediate StrictMode cleanup cancel before the first network read.
                    await Promise.resolve();
                    if (!isCurrent()) return;
                    checkAccess();
                    const batch = await previewWeek();
                    if (!isCurrent()) return;
                    checkAccess();
                    version.current = versionOf(batch, includeRosters);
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

                if (includeRosters) {
                    const [buildDocument, roster] = await Promise.all([
                        interleaved
                            ? import("../../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument").then(m => m.buildLessonPlanMarkingDocument)
                            : import("../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument").then(m => m.buildCombinedSkillMarkingDocument),
                        newSchema ? loadRostersFromWorkspace({ sessionId: session.id, workspace }) : null,
                    ]);
                    if (!isCurrent()) return;
                    let studentsByClass: Map<string, {name: string}[]>;
                    if (newSchema) {
                        checkAccess();
                        studentsByClass = studentsForPreview(saved, confirmed, roster);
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
                if (newSchema) checkAccess();
                objectUrl = URL.createObjectURL(pdf.blob);
                renderedEpoch.current = currentEpoch;
                setArtifact(pdf);
                setPreviewUrl(objectUrl);
            } catch (e) {
                if (isCurrent()) {
                    forgetWeek();
                    setError(readError(e));
                }
            } finally {
                if (isCurrent()) setLoading(false);
            }
        }
        void loadPreview();
        return () => {
            // A format switch cancels the renderer, but can still use the same read.
            active = false;
            epoch.current++;
            offClear();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [documentKey]);

    const displayed = renderedEpoch.current;
    const available = !newSchema || (displayed === epoch.current &&
        !(includeRosters && workspace.isLocked));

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
                checkAccess();
                const fresh = await currentWeek();
                if (started !== epoch.current) return target.close();
                checkAccess();
                if (version.current !== versionOf(fresh, includeRosters)) {
                    throw new Error("The lesson plans or roster changed. Refresh the preview before printing.");
                }
            } catch (cause) {
                target.close();
                if (started === epoch.current) {
                    forgetWeek();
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


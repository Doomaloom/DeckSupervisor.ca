import { acceptedProgress } from './assessment/progress';
import { errorMessage, OutcomeRefused } from './resultsErrors';
import { resultsByClass } from './assessment/resultsByClass';
import { currentResults } from './assessment/currentResults';
import { UncertainResultWrite, summarizeReceipts } from './assessment/uncertainWrite';
import { usePhone } from './components/usePhone';
import { hasEnrollment, indexCourseInfo, buildClassViews, markedSwimmerKeys } from './classViews';
import type { PrintFor, ClassView } from './resultsTypes';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, PageShell, ActionButton, Notice, Select } from '../../general-components';
import { useCurrentSession, type SessionRecord } from '../../app/hooks/useCurrentSession';
import { useAuth } from '../../app/providers/AuthContext';
import { sessionsApi } from '../../lib/serverApi';
import { verifiedReportCardMap } from '../../workflows/swimming/report-cards/verifiedForms';
import { registerWorkspaceClass, usePrivateWorkspace } from '../../app/providers/PrivateWorkspaceContext';
import type { RecordHandle } from '../../platform/private-workspace';
import * as api from '../../lib/api/results/results';
import { getScopedKey } from '../../lib/storage/storageScope';
import {
    loadExportCourses,
    loadRegistry,
    saveRegistry,
    registryOwnerGuard,
    newRegistry,
    recoverRegistry,
    courseSourceId,
} from './adapters/deviceExport';
import { loadRostersFromWorkspace } from '../../shared/rosters/privateRoster';
import {
    resolveLocalIdentities,
    bindLocalAlias,
    localNamesFromPackage,
    projectPrivateRoster,
    type LocalIdentity,
} from './identity/identity';
import { openAttendancePrintWindow } from '../../workflows/swimming/print/attendance/openAttendancePrintWindow';
import { CURRENT_CURRICULUM_VERSION } from '../../workflows/swimming/curriculum/results/translate';
import type {
    AttendancePrintItem,
    CompletedPrintOptions,
} from '../../workflows/swimming/print/attendance/types';
import { compareStudentNames } from '../../shared/students/compareStudentNames';
import { inputClass, selectClass } from '../../shared/components/formStyles';
import {
    buildBatch,
    buildCompletedBatch,
    buildCompletedClass,
    buildReportCards,
    type CompletedClassInput,
    type PrintBatch,
} from './printing/completedPrint';
import {
    buildReportCardHtml,
    printReportCards,
    reportCardMap,
} from '../../workflows/swimming/report-cards/reportCards';
import { RecordValue, StudentProgressModal } from './modals/StudentProgressModal';
import { ResultsClassCard, type ClassCardSwimmer } from './components/ResultsClassCard';
import {
    findOddities,
    planOddityFix,
    loadIgnoredOddities,
    saveIgnoredOddities,
    type FixContext,
    type FixDirection,
    type FixPlan,
    type Oddity,
} from './assessment/oddities';
import { ReportCardOdditiesModal, type OdditiesInstructorGroup } from './modals/ReportCardOdditiesModal';
import {
    PrintOptionsModal,
    defaultPrintChoices,
    type PrintChoices,
    type PrintTarget,
} from './modals/PrintOptionsModal';
import { loadCardAlign } from './printing/cardAlign';
import { MarkReportCardModal, type MarkNav, type MarkSaveResult } from './modals/MarkReportCardModal';
import {
    formatLessonDate,
    type AttendanceStatus,
    type AttendanceTapResult,
} from './components/AttendanceDays';
import { buildSessionTitle } from '../../shared/session/sessionTitle';
import { WEB_MARKING_ENABLED, type CardMarkPlan } from './assessment/cardMarking';
import { findCurriculumLevel } from '../../workflows/swimming/curriculum/planning/lessonSkills';
import { describeOutcome, hasCurriculumSkills, outcomeOf } from './assessment/outcomes';
import {
    applyAttendanceReceipt,
    attendanceRecordId,
    attendanceRevisions,
    attendanceStatus,
    AttendanceQueue,
    preserveAttendanceReceipts,
} from './assessment/attendance';
import {
    ResultsReadGuard,
    type ClassTicket,
    assignmentKey,
    snapshotWithout,
    withoutClasses,
} from '../../state/api/results/resultsReads';

function correctionOperation(
    record: api.ResultRecord,
    payload: api.ResultPayload,
    action: 'upsert' | 'delete' = 'upsert',
): api.ResultOperation {
    const { revision, deleted: _deleted, success: _success, updatedAt: _updatedAt, ...original } = record;
    return { ...original, operationId: crypto.randomUUID(), baseRevision: revision, action, payload };
}

export function SupervisorResults() {
    const { session, loading, detail } = useCurrentSession({ include: 'results' });
    const { isGuest, user, capabilities } = useAuth();
    return (
        <PageShell>
            {isGuest ? (
                <Notice>Guest packages are import-only. Sign in to review submitted results.</Notice>
            ) : loading ? (
                <p>Loading session…</p>
            ) : session ? (
                <ResultsView
                    key={`${user?.id}:${session.id}`}
                    session={session}
                    supervisor
                    newMode={!!capabilities}
                    takeResults={detail?.takeResults}
                />
            ) : (
                <p>Select a session to view results.</p>
            )}
        </PageShell>
    );
}

/** The instructor view stays limited to the signed-in instructor's own classes
 * even when that account also has supervisor access. */
type ResultsViewProps = {
    session: SessionRecord;
    takeResults?: () => api.ResultsOpening | undefined;
    supervisor?: boolean;
    ownClassIds?: string[];
    newMode?: boolean;
    onUploadCsv?: (done: () => void) => void;
};
export function ResultsView(props: ResultsViewProps) {
    const workspace = usePrivateWorkspace();
    if (workspace.isLocked)
        return (
            <Notice>
                {workspace.state === 'preparing'
                    ? 'Loading attendance and results…'
                    : 'Attendance and results are currently unavailable.'}
            </Notice>
        );
    return <ResultsContent key={getScopedKey(`results:${props.session.id}:${!!props.newMode}`)} {...props} />;
}

type SwimmerSelection = { classId: string; enrollmentId: string };

function ResultsContent({
    session,
    takeResults,
    supervisor = false,
    ownClassIds,
    onUploadCsv,
    newMode = false,
}: ResultsViewProps) {
    const workspace = usePrivateWorkspace();
    const [registry, setRegistry] = useState<api.ResultRegistry | null>(null);
    const [data, setData] = useState<api.Results | null>(null);
    const [identities, setIdentities] = useState<LocalIdentity[]>([]);
    const [grants, setGrants] = useState<api.ResultGrant[]>([]);

    const [instructorFilter, setInstructorFilter] = useState('');
    const [serviceFilter, setServiceFilter] = useState('');
    const [search, setSearch] = useState('');
    const [open, setOpen] = useState<SwimmerSelection | null>(null);
    const [marking, setMarking] = useState<SwimmerSelection | null>(null);
    const [printReport, setPrintReport] = useState<PrintBatch<unknown> | null>(null);
    const [printFor, setPrintFor] = useState<PrintFor | null>(null);
    const [printChoices, setPrintChoices] = useState<PrintChoices>(defaultPrintChoices);

    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(true);
    const [rosterWarning, setRosterWarning] = useState('');
    const [staleFixClasses, setStaleFixClasses] = useState<string[]>([]);
    const [choices, setChoices] = useState<Record<string, string>>({});
    const mounted = useRef(true);
    const working = useRef(false);

    // Async handlers need the latest registry and records even when a tap was queued
    // several renders earlier. A ticket tracks the read's original authority.
    const dataRef = useRef(data);
    const registryRef = useRef(registry);
    dataRef.current = data;
    registryRef.current = registry;
    const guardRef = useRef<ResultsReadGuard | null>(null);
    if (!guardRef.current)
        guardRef.current = new ResultsReadGuard({ supervisor, sessionId: session.id }, ownClassIds);
    const guard = guardRef.current;
    guard.configure({ supervisor, sessionId: session.id }, ownClassIds);
    const classReadSequence = useRef(0);
    const appliedClassReads = useRef(new WeakMap<api.ResultCourse, number>());

    const privateEpoch = useRef(0);
    const uncertainWrite = useRef(new UncertainResultWrite());
    const pendingHandle = useRef<RecordHandle | null>(null);
    const writeTail = useRef(Promise.resolve());
    const workspaceRef = useRef(workspace.workspace);
    workspaceRef.current = workspace.workspace;
    const [review, setReview] = useState<{ handle: RecordHandle; operations: api.ResultOperation[] } | null>(
        null,
    );

    function classAvailable(classId: string) {
        return (
            guard.admits(classId) && !!registryRef.current?.courses.some(course => course.classId === classId)
        );
    }

    function admitsClassRead(ticket: ClassTicket) {
        const current = registryRef.current;
        return guard.admitsClassRead(
            ticket,
            current && {
                datasetId: current.datasetId,
                classIds: current.courses.map(course => course.classId),
            },
        );
    }

    function canReview(operation: api.ResultOperation) {
        return guard.admits(operation.classId) && hasEnrollment(registryRef.current, operation);
    }

    function protectedSend(operations: api.ResultOperation[]) {
        const first = operations[0];
        if (!first) throw new Error('No results to submit.');
        const epoch = privateEpoch.current;
        const ticket = guard.beginClass(first.classId, first.datasetId);

        function checkAccess() {
            const inScope = (operation: api.ResultOperation) =>
                operation.classId === first.classId &&
                operation.sessionId === session.id &&
                operation.datasetId === first.datasetId &&
                hasEnrollment(registryRef.current, operation);
            if (
                !mounted.current ||
                epoch !== privateEpoch.current ||
                workspace.workspace !== workspaceRef.current ||
                !admitsClassRead(ticket) ||
                !operations.every(inScope)
            )
                throw new Error('The class is no longer available.');
        }

        async function send() {
            checkAccess();
            let handle = pendingHandle.current;
            if (!handle) {
                registerWorkspaceClass(session.id, first.classId);
                handle = await workspace.putPendingEdit({
                    workId: first.classId,
                    editId: crypto.randomUUID(),
                    revision: 1,
                    value: { kind: 'results', operations },
                });
                // A lock or reassignment during encryption must prevent submission.
                checkAccess();
                pendingHandle.current = handle;
            }

            let response: { receipts: api.ResultReceipt[] };
            try {
                response = await uncertainWrite.current.send(operations, request =>
                    api.submitResults(session.id, request),
                );
            } catch (error) {
                if (error instanceof api.ResultRequestError && error.status >= 400 && error.status < 500) {
                    pendingHandle.current = null;
                }
                if (denied(error) && mounted.current && epoch === privateEpoch.current) clearPrivateView();
                throw error;
            }

            const summary = summarizeReceipts(response.receipts, operations);
            if (!summary.complete)
                throw new Error('The save response was incomplete. Review the pending edit before retrying.');
            pendingHandle.current = null;
            // The encrypted edit stays available for review after any refusal.
            if (summary.delivered) await workspace.discardRecord(handle);
            return response;
        }

        // All classes share one encrypted edit handle and one uncertain request.
        // Return failures to the caller while letting the next queued check run.
        const result = writeTail.current.then(send);
        writeTail.current = result.then(
            () => {},
            () => {},
        );
        return result;
    }

    async function reviewPending(handle: RecordHandle) {
        if (!classAvailable(handle.workId)) throw new Error('The class is no longer available.');
        registerWorkspaceClass(session.id, handle.workId);
        const saved = await workspace.loadRoster<{ kind?: string; operations?: api.ResultOperation[] }>(
            handle,
        );
        if (
            saved.kind !== 'results' ||
            !Array.isArray(saved.operations) ||
            !saved.operations.length ||
            saved.operations.some(
                operation =>
                    operation.classId !== handle.workId ||
                    operation.sessionId !== session.id ||
                    !canReview(operation),
            )
        )
            throw new Error('This pending edit is no longer available for the current classes.');
        setReview({ handle, operations: saved.operations });
    }

    async function finishReview(handle: RecordHandle, needsSupervisorReview = false) {
        await workspace.discardRecord(handle);
        setReview(null);
        if (needsSupervisorReview)
            setNotice('Submitted reviewed edits. Some changes need supervisor review.');
        if (pendingHandle.current?.id === handle.id) {
            pendingHandle.current = null;
            uncertainWrite.current = new UncertainResultWrite();
        }
    }

    async function saveReviewed() {
        if (!review) return;
        if (!review.operations.every(canReview)) throw new Error('Access to this pending edit has changed.');
        const response = await api.submitResults(session.id, review.operations);
        const summary = summarizeReceipts(response.receipts, review.operations);
        if (!summary.delivered)
            throw new Error('Some edits were not accepted. Review current results before retrying.');
        await finishReview(review.handle, summary.pending);
    }

    const displayKey = getScopedKey(`result-display-package:${session.id}`);
    const imports = useRef<unknown[]>([]);
    const [cleanupCopy, setCleanupCopy] = useState<string | null>(null);
    function legacyPackages(text: string | null): unknown[] {
        if (!text) return [];
        const parsed: unknown = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [parsed];
    }
    function removeReviewedCopy() {
        if (!cleanupCopy || getScopedKey(`result-display-package:${session.id}`) !== displayKey) return;
        if (
            !window.confirm(
                'Remove this session’s matching class packages from browser storage? Keep your original files to reload names after leaving Results.',
            )
        )
            return;
        if (localStorage.getItem(displayKey) !== cleanupCopy)
            throw new Error('Saved packages changed. Reload and review the files again.');
        localStorage.removeItem(displayKey);
        setCleanupCopy(null);
    }

    async function refresh(ticket = guard.begin()) {
        const epoch = privateEpoch.current;
        const live = () => mounted.current && epoch === privateEpoch.current && guard.live(ticket);
        const latest = () => live() && guard.isLatest(ticket);
        const canRead = (classId: string) => latest() && guard.admits(classId);

        // Recheck assignments at each publication. A class may have been revoked
        // after the registry arrived but before its results or roster were ready.
        function stillAssigned(snapshot: api.ResultRegistry | null) {
            const revoked = guard.revoked(ticket);
            return snapshot && revoked.size
                ? { ...snapshot, courses: withoutClasses(snapshot.courses, revoked) }
                : snapshot;
        }

        if (newMode) {
            // Skip the discarded StrictMode mount before consuming the opening page.
            await Promise.resolve();
            if (!latest()) return;
        }

        const opening = newMode && supervisor && !ownClassIds ? takeResults?.() : undefined;
        const [allClasses, grantResponse] = await Promise.all([
            opening?.registry ?? api.fetchResultRegistry(session.id),
            supervisor && !newMode ? api.fetchResultGrants(session.id) : Promise.resolve({ grants: [] }),
        ]);
        if (newMode && !latest()) return;
        if (newMode && allClasses && allClasses.sessionId !== session.id) {
            throw new Error('The session changed. Refresh and try again.');
        }

        const scoped =
            allClasses && ownClassIds
                ? {
                      ...allClasses,
                      courses: allClasses.courses.filter(course => ownClassIds.includes(course.classId)),
                  }
                : allClasses;
        if (live()) {
            setRegistry(stillAssigned(scoped));
            setGrants(grantResponse.grants);
        }

        const classIds = [...new Set((scoped?.courses ?? []).map(course => course.classId))];
        const [results, roster] = await Promise.all([
            scoped && newMode
                ? currentResults(session.id, scoped.datasetId, classIds, canRead, opening?.current)
                : resultsByClass(session.id, classIds),
            scoped && newMode && classIds.some(canRead)
                ? loadRostersFromWorkspace({ sessionId: session.id, workspace })
                : null,
        ]);
        if (!live() || (newMode && !guard.isLatest(ticket))) return;

        let resolved: LocalIdentity[] = [];
        let warning = '';
        let visibleRegistry = scoped;
        if (scoped && newMode) {
            const projection = projectPrivateRoster(
                roster?.students ?? [],
                stillAssigned(scoped)!,
                workspace.isLocked,
            );
            visibleRegistry = projection.registry;
            resolved = projection.identities;
            warning = projection.warning;
        }
        if (scoped && !newMode) {
            try {
                const courses = await loadExportCourses(session, !supervisor);
                if (supervisor) await recoverRegistry(session.id, courses);
                resolved = await resolveLocalIdentities(session.id, courses, scoped);
            } catch (error) {
                warning = `Load this session’s class package below to resolve names. ${errorMessage(error)}`;
            }
            // Imported packages fill remaining gaps, with the newest import first.
            for (const pkg of [...imports.current].reverse()) {
                try {
                    const imported = localNamesFromPackage(pkg, scoped);
                    resolved.push(
                        ...imported.filter(
                            identity => !resolved.some(known => known.enrollmentId === identity.enrollmentId),
                        ),
                    );
                } catch {
                    warning = 'Load a current class package.';
                }
            }
        }

        if (!mounted.current || epoch !== privateEpoch.current || !guard.claim(ticket)) return;
        const admitted = stillAssigned(visibleRegistry);
        setReview(current =>
            current?.operations.some(operation => !hasEnrollment(admitted, operation)) ? null : current,
        );
        setRegistry(admitted);
        setData(snapshotWithout(results, guard.revoked(ticket)));
        setStaleFixClasses([]);
        setGrants(grantResponse.grants);
        setIdentities(resolved);
        setRosterWarning(warning);
    }

    useEffect(() => {
        mounted.current = true;
        const ticket = guard.begin();
        void refresh(ticket)
            .catch(error => {
                if (!mounted.current || !guard.live(ticket) || !guard.isLatest(ticket)) return;
                setError(errorMessage(error));
                if (denied(error)) clearPrivateView();
            })
            .finally(() => {
                if (mounted.current && guard.isLatest(ticket)) setBusy(false);
            });
        return () => {
            mounted.current = false;
        };
    }, [session.id, supervisor, newMode, workspace.isLocked]);

    function clearPrivateView() {
        // Invalidate queued work and reads synchronously, before React renders the reset.
        privateEpoch.current++;
        guard.begin();
        registryRef.current = null;
        dataRef.current = null;
        pendingHandle.current = null;
        uncertainWrite.current = new UncertainResultWrite();

        setRegistry(null);
        setData(null);
        setGrants([]);
        setIdentities([]);
        setReview(null);
        setOpen(null);
        setMarking(null);
        setPrintFor(null);
        setPrintReport(null);
        setOddityOpen(false);
        setRosterWarning('');
        setNotice('');
        setChoices({});
        setSearch('');
        setInstructorFilter('');
        setServiceFilter('');
        setBusy(false);
    }

    function denied(error: unknown) {
        return (
            newMode &&
            error instanceof api.ResultRequestError &&
            (error.status === 401 || error.status === 403)
        );
    }

    function isConflict(error: unknown) {
        return error instanceof api.ResultRequestError && error.status === 409;
    }

    // Printing and actions that reconcile their own class can skip the full refresh.
    async function run(action: () => Promise<void>, reload = true) {
        if (working.current) return;
        working.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        let ticket = guard.begin();
        try {
            await action();
            if (reload) await refresh(ticket);
        } catch (error) {
            const current = guard.live(ticket) && guard.isLatest(ticket);
            if (mounted.current && current) {
                setError(errorMessage(error));
                if (denied(error)) clearPrivateView();
            }
            if (isConflict(error) && current) {
                ticket = guard.begin();
                await refresh(ticket).catch(() => {});
            }
        } finally {
            working.current = false;
            if (mounted.current && guard.isLatest(ticket)) setBusy(false);
        }
    }

    const localFor = (id: string) => {
        const matches = identities.filter(i => i.enrollmentId === id);
        return matches.length === 1 ? matches[0] : undefined;
    };
    const nameFor = (id: string) => localFor(id)?.name ?? `Unresolved student (${id.slice(0, 8)})`;
    // List swimmers in the blank-sheet order so row N is the same swimmer on blank and completed sheets.
    const byName = <T,>(items: T[], enrollmentId: (item: T) => string) =>
        items
            .map(item => ({ item, name: nameFor(enrollmentId(item)) }))
            .sort(compareStudentNames)
            .map(({ item }) => item);

    const infoBySource = useMemo(
        () => indexCourseInfo(identities, session.id, newMode, registry),
        [identities, session.id, newMode, registry],
    );
    const classes = buildClassViews(registry, infoBySource, session.instructors);
    const instructorOptions = [...new Set(classes.map(c => c.instructor))].sort((a, b) => a.localeCompare(b));
    const serviceOptions = [...new Set(classes.map(c => c.serviceName).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
    );

    // The instructor view hides filters on phones. Ignore any wider-screen selections.
    const phone = usePhone();
    const noFilters = phone && !supervisor;
    const instructorChoice = noFilters ? '' : instructorFilter;
    const serviceChoice = noFilters ? '' : serviceFilter;
    const query = noFilters ? '' : search.trim().toLowerCase();
    const visible = classes.filter(view => {
        if (instructorChoice && view.instructor !== instructorChoice) return false;
        if (serviceChoice && view.serviceName !== serviceChoice) return false;
        if (!query || view.code.toLowerCase().includes(query)) return true;
        return view.course.swimmers.some(swimmer =>
            nameFor(swimmer.enrollmentId).toLowerCase().includes(query),
        );
    });

    const records = data?.records ?? [];
    const recordById = useMemo(() => new Map(records.map(r => [r.recordId, r])), [records]);
    const progress = useMemo(() => acceptedProgress(records), [records]);
    const attendanceTotals = useMemo(() => {
        const totals = new Map<string, { present: number; absent: number }>();
        for (const record of records) {
            if (record.kind !== 'attendance' || record.deleted) continue;
            const count = totals.get(record.enrollmentId) ?? { present: 0, absent: 0 };
            if (record.payload.status === 'present') count.present++;
            if (record.payload.status === 'absent') count.absent++;
            totals.set(record.enrollmentId, count);
        }
        return totals;
    }, [records]);

    const historyByRecord = useMemo(() => {
        const byRecord = new Map<string, api.Results['history']>();
        for (const entry of data?.history ?? []) {
            const list = byRecord.get(entry.recordId);
            if (list) list.push(entry);
            else byRecord.set(entry.recordId, [entry]);
        }
        return byRecord;
    }, [data]);

    const attendanceFor = (enrollmentId: string, date: string) =>
        attendanceStatus(recordById.get(attendanceRecordId(enrollmentId, date)));

    const levelFor = (enrollmentId: string) => {
        const local = localFor(enrollmentId);
        return local ? findCurriculumLevel(local.level)?.id : undefined;
    };
    // Marking requires both a resolved name and a level with curriculum skills.
    const canMark = (enrollmentId: string) => {
        const level = levelFor(enrollmentId);
        return !!level && hasCurriculumSkills(level);
    };
    /** Why a swimmer has no report card to print (empty when there is one). */
    const noCardReason = (enrollmentId: string) => {
        const local = localFor(enrollmentId);
        if (!local) return 'Name not resolved yet';
        const level = findCurriculumLevel(local.level);
        if (!level) return `“${local.level}” is not a supported curriculum level`;
        return reportCardMap(level.id) ? '' : `No report card scan for ${level.id} yet`;
    };

    const markedSwimmers = useMemo(
        () => markedSwimmerKeys(registry, records, levelFor),
        [registry, records, identities],
    );

    function swimmersFor({ course }: ClassView): ClassCardSwimmer[] {
        return byName(course.swimmers, swimmer => swimmer.enrollmentId).map(({ enrollmentId, active }) => ({
            enrollmentId,
            name: nameFor(enrollmentId),
            active: active !== false,
            present: attendanceTotals.get(enrollmentId)?.present ?? 0,
            absent: attendanceTotals.get(enrollmentId)?.absent ?? 0,
            mastered: [...(progress.get(enrollmentId)?.values() ?? [])].filter(count => count >= 3).length,
            hasMarks: markedSwimmers.has(`${course.classId}:${enrollmentId}`),
            unmarkable: !canMark(enrollmentId),
            unresolved: newMode && !localFor(enrollmentId),
            noCard: noCardReason(enrollmentId),
            outcome: describeOutcome(outcomeOf(records, enrollmentId)),
            attendance: date => attendanceFor(enrollmentId, date),
        }));
    }

    async function submit(operation: api.ResultOperation, showNotice = true) {
        const { receipts } = await (newMode
            ? protectedSend([operation])
            : api.submitResult(session.id, operation));
        const summary = summarizeReceipts(receipts);
        if (!summary.delivered) throw new Error(receipts[0]?.reason || 'Correction rejected');
        if (showNotice)
            setNotice(
                summary.pending ? 'Correction requires supervisor review.' : 'Saved as a new revision.',
            );
        return receipts[0].status;
    }

    async function correction(
        record: api.ResultRecord,
        payload: api.ResultPayload,
        action: 'upsert' | 'delete' = 'upsert',
    ) {
        await submit(correctionOperation(record, payload, action));
        if (newMode) await refreshClass(record.classId);
    }

    function newAttendance(
        datasetId: string,
        classId: string,
        enrollmentId: string,
        date: string,
        status: AttendanceStatus,
    ): api.ResultOperation {
        return {
            operationId: crypto.randomUUID(),
            sessionId: session.id,
            datasetId,
            classId,
            enrollmentId,
            recordId: attendanceRecordId(enrollmentId, date),
            kind: 'attendance',
            action: 'upsert',
            baseRevision: 0,
            lessonDate: date,
            curriculumVersion: CURRENT_CURRICULUM_VERSION,
            payload: { status },
        };
    }

    async function attendance(view: ClassView, enrollmentId: string, date: string, status: AttendanceStatus) {
        const { classId } = view.course;
        if (newMode) {
            // The popup and the inline control share one queue and one error reporter.
            const epoch = privateEpoch.current;
            const result = await markAttendanceDay(view, enrollmentId, date, status).catch(() => undefined);
            if (
                result === 'saved' &&
                mounted.current &&
                epoch === privateEpoch.current &&
                guard.admits(classId)
            ) {
                setNotice('Saved as a new revision.');
            }
            return;
        }

        if (!registry) throw new Error('Choose a class and lesson date.');
        const existing = recordById.get(attendanceRecordId(enrollmentId, date));
        if (existing) return correction(existing, { status });
        await submit(newAttendance(registry.datasetId, classId, enrollmentId, date, status));
    }

    // The two roles normally have separate routes. A reused view must forget
    // data read for the previous role while the next registry loads.
    const lastSupervisor = useRef(supervisor);
    useEffect(() => {
        if (lastSupervisor.current === supervisor) return;
        lastSupervisor.current = supervisor;
        imports.current = [];
        setCleanupCopy(null);
        dataRef.current = null;
        registryRef.current = null;
        setRegistry(null);
        setData(null);
        setGrants([]);
        setIdentities([]);
        setRosterWarning('');
        setOpen(null);
        setMarking(null);
        setPrintFor(null);
        setBusy(true);
    }, [supervisor]);

    useEffect(
        () =>
            workspace.onClear(() => {
                imports.current = [];
                setCleanupCopy(null);
                setIgnoredOddities(new Set());
                clearPrivateView();
            }),
        [workspace.onClear, workspace.workspace, newMode],
    );

    // Remove revoked classes immediately, including open dialogs and pending print jobs.
    const assignedKey = assignmentKey(ownClassIds);
    const lastAssigned = useRef(assignedKey);
    useEffect(() => {
        if (lastAssigned.current === assignedKey) return;
        lastAssigned.current = assignedKey;
        setReview(current =>
            current?.operations.some(operation => !guard.admits(operation.classId)) ? null : current,
        );

        const currentRegistry = registryRef.current;
        const revokedCourses = (currentRegistry?.courses ?? []).filter(
            course => !guard.admits(course.classId),
        );
        if (!revokedCourses.length) return;
        const revoked = new Set(revokedCourses.map(course => course.classId));
        const removed = new Set(
            revokedCourses.flatMap(course => course.swimmers.map(swimmer => swimmer.enrollmentId)),
        );
        setIdentities(items => items.filter(item => !item.enrollmentId || !removed.has(item.enrollmentId)));
        setPrintReport(null);
        setOddityOpen(false);
        setChoices({});

        if (currentRegistry) {
            registryRef.current = {
                ...currentRegistry,
                courses: withoutClasses(currentRegistry.courses, revoked),
            };
            setRegistry(registryRef.current);
        }
        if (dataRef.current) publishResults(snapshotWithout(dataRef.current, revoked));

        setOpen(current => (current && revoked.has(current.classId) ? null : current));
        setMarking(current => (current && revoked.has(current.classId) ? null : current));
        setPrintFor(target => {
            if (!target) return null;
            if (target.kind !== 'batch') return revoked.has(target.classId) ? null : target;
            const classIds = target.classIds.filter(id => !revoked.has(id));
            return classIds.length ? { ...target, classIds } : null;
        });
    }, [assignedKey]);

    function publishResults(next: api.Results) {
        // A queued tap can start before React rerenders. It needs the latest revision.
        dataRef.current = next;
        setData(next);
    }

    async function refreshClass(classId: string, afterFix = false) {
        const course = registryRef.current?.courses.find(course => course.classId === classId);
        if (!mounted.current || !course || !guard.admits(classId)) return;
        const ticket = guard.beginClass(classId, registryRef.current?.datasetId);
        const sequence = ++classReadSequence.current;
        const atStart = attendanceRevisions(dataRef.current, classId);
        let snapshot: api.Results;
        try {
            snapshot = await api.fetchResults(session.id, classId);
        } catch (error) {
            if (mounted.current && denied(error) && admitsClassRead(ticket)) clearPrivateView();
            throw error;
        }
        const current = dataRef.current;
        if (!mounted.current || !current || !admitsClassRead(ticket)) return;

        // A roster reload can hide a swimmer without changing the class or dataset ID.
        if (!registryRef.current?.courses.includes(course)) return;
        // A newer Progress read may already have replaced a receipt with its full history.
        if ((appliedClassReads.current.get(course) ?? 0) > sequence) return;
        const part = preserveAttendanceReceipts(snapshot, current, atStart, course);
        appliedClassReads.current.set(course, sequence);
        publishResults({
            ...current,
            records: [...current.records.filter(record => record.classId !== classId), ...part.records],
            conflicts: [
                ...current.conflicts.filter(conflict => conflict.operation.classId !== classId),
                ...part.conflicts,
            ],
            history: [...current.history.filter(entry => entry.record.classId !== classId), ...part.history],
        });
        if (afterFix) setStaleFixClasses(ids => ids.filter(id => id !== classId));
    }

    async function sendAttendance(
        classId: string,
        enrollmentId: string,
        date: string,
        status: AttendanceStatus,
    ): Promise<AttendanceTapResult> {
        const currentRegistry = registryRef.current;
        if (!currentRegistry) throw new Error('Choose a class and lesson date.');
        if (newMode && !localFor(enrollmentId))
            throw new Error('Resolve the swimmer’s name before marking attendance.');

        const recordId = attendanceRecordId(enrollmentId, date);
        const existing = dataRef.current?.records.find(record => record.recordId === recordId);
        if (attendanceStatus(existing) === status) return 'saved';
        const operation = existing
            ? correctionOperation(existing, { status })
            : newAttendance(currentRegistry.datasetId, classId, enrollmentId, date, status);
        const ticket = guard.beginClass(classId, currentRegistry.datasetId);

        let receipt: api.ResultReceipt | undefined;
        try {
            const response = await (newMode
                ? protectedSend([operation])
                : api.submitResult(session.id, operation));
            receipt = response.receipts[0];
        } catch (error) {
            if (mounted.current && denied(error) && guard.admits(classId)) clearPrivateView();
            if (isConflict(error)) await refreshClass(classId).catch(() => {});
            throw error;
        }

        // Review and refusal leave the original value in place. Reconcile this
        // class before returning control to the next queued tap.
        if (receipt?.status === 'pending_review') {
            await refreshClass(classId).catch(() => {});
            return 'review';
        }
        if (!receipt || !['accepted', 'already_accepted'].includes(receipt.status)) {
            await refreshClass(classId).catch(() => {});
            if (receipt?.reason === 'temporarily_unavailable') throw new Error(api.RESULTS_UNAVAILABLE);
            if (receipt?.reason === 'unauthorized_or_invalid')
                throw new Error('not allowed or no longer valid');
            throw new Error(receipt?.reason || 'Attendance was not saved');
        }

        const current = dataRef.current;
        if (
            current &&
            mounted.current &&
            admitsClassRead(ticket) &&
            hasEnrollment(registryRef.current, operation)
        ) {
            const next = applyAttendanceReceipt(current, operation, receipt, existing);
            if (next !== current) publishResults(next);
        }
        return 'saved';
    }

    // A class detail response includes every revision, so later swimmers share the same read.
    const needsHistory =
        !!open &&
        records.some(record => {
            if (record.enrollmentId !== open.enrollmentId) return false;
            if (record.kind === 'attendance' && record.updatedAt === '') return true;
            return (
                newMode &&
                !historyByRecord.get(record.recordId)?.some(entry => entry.revision === record.revision)
            );
        });
    useEffect(() => {
        if (!open || !needsHistory) return;
        void run(() => refreshClass(open.classId), false);
    }, [open, needsHistory]);

    const attendanceQueue = useRef(new AttendanceQueue());

    async function reconcile(identity: LocalIdentity) {
        if (!registry || identity.ambiguous)
            throw new Error(
                'Indistinguishable duplicate entries must be corrected in the source roster first.',
            );
        const saved = registry.courses.find(
            c => c.sourceId === courseSourceId(session.id, identity.course.code),
        );
        if (!saved) throw new Error('Share this new class first to register its identity.');
        const checkOwner = registryOwnerGuard();
        const choice = choices[identity.matchKey];
        if (!choice) throw new Error('Choose an existing enrollment or explicitly create a new enrollment.');
        let sourceId: string;
        if (choice === 'new') {
            sourceId = crypto.randomUUID();
            await api.putResultRegistry({
                ...registry,
                courses: registry.courses.map(c =>
                    c === saved
                        ? {
                              ...c,
                              swimmers: [
                                  ...c.swimmers,
                                  {
                                      sourceId,
                                      enrollmentId: crypto.randomUUID(),
                                      matchKey: identity.matchKey,
                                  },
                              ],
                          }
                        : c,
                ),
            });
        } else {
            const prior = saved.swimmers.find(s => s.enrollmentId === choice);
            if (!prior) throw new Error('The selected enrollment changed. Refresh and review again.');
            sourceId = prior.sourceId;
            await api.reconcileResultIdentity(session.id, {
                courseId: saved.sourceId,
                swimmerId: sourceId,
                enrollmentId: prior.enrollmentId,
                matchKey: identity.matchKey,
            });
        }
        checkOwner();
        const local = loadRegistry(session.id) ?? {
            ...newRegistry(session.id),
            datasetId: registry.datasetId,
        };
        saveRegistry(bindLocalAlias(local, identity, sourceId));
    }
    async function importNames(file: File) {
        if (!registry || newMode) return;
        if (file.size > 10 * 1024 * 1024) throw new Error('Package exceeds 10 MB.');
        const epoch = privateEpoch.current;
        const text = await file.text();
        if (
            !mounted.current ||
            epoch !== privateEpoch.current ||
            registryRef.current !== registry ||
            getScopedKey(`result-display-package:${session.id}`) !== displayKey
        )
            return;
        const pkg: unknown = JSON.parse(text),
            names = localNamesFromPackage(pkg, registry);
        if (!names.length) throw new Error('No registered swimmers matched this package.');
        imports.current.push(pkg);
        setIdentities(items => [
            ...names,
            ...items.filter(item => !names.some(name => name.enrollmentId === item.enrollmentId)),
        ]);
        setRosterWarning('');
        setCleanupCopy(null);
        // Offer removal only after every saved package has an exact re-import.
        try {
            const stored = localStorage.getItem(displayKey),
                saved = legacyPackages(stored);
            const uploaded = new Set(imports.current.map(item => JSON.stringify(item)));
            if (saved.length && saved.every(item => uploaded.has(JSON.stringify(item))))
                setCleanupCopy(stored);
        } catch {
            /* An unreadable legacy copy must stay untouched. */
        }
    }

    // Instructor by instructor, each instructor's classes in time order, like the deck schedule.
    const byInstructor = (targets: ClassView[]) =>
        [...targets].sort(
            (a, b) =>
                a.instructor.localeCompare(b.instructor) ||
                (a.info?.startTime ?? '').localeCompare(b.info?.startTime ?? '') ||
                a.code.localeCompare(b.code),
        );
    const completedInput = (c: ClassView, d: api.Results): CompletedClassInput & { label: string } => ({
        course: c.course,
        instructor: c.instructor,
        data: d,
        label: `${c.code} ${c.title} (${c.instructor})`,
        swimmers: byName(
            c.course.swimmers.filter(s => s.active !== false),
            s => s.enrollmentId,
        ).map(s => ({ enrollmentId: s.enrollmentId, local: localFor(s.enrollmentId) })),
    });

    /** Batch jobs print each ready class and explain which classes were skipped. */
    async function printCompleted(
        targets: ClassView[],
        title: string,
        batchJob = true,
        options?: CompletedPrintOptions,
    ) {
        setPrintReport(null);
        if (!registry || !data) throw new Error('Choose a registered class.');
        let rosters: AttendancePrintItem[];
        if (!batchJob) rosters = buildCompletedClass(completedInput(targets[0], data), options);
        else {
            const batch = buildCompletedBatch(
                byInstructor(targets).map(c => completedInput(c, data)),
                options,
            );
            setPrintReport(batch);
            if (!batch.items.length)
                throw new Error('None of these classes can print yet. The reasons are listed below.');
            rosters = batch.items;
        }
        const popup = openAttendancePrintWindow(title);
        if (!popup) throw new Error('Allow popups to print completed sheets.');
        const { printAttendanceHtml } =
            await import('../../workflows/swimming/print/attendance/printAttendanceHtml');
        const result = await printAttendanceHtml(
            { session: buildSessionTitle(session, null), title, rosters },
            popup,
        );
        if (result.status === 'failed') throw result.error;
        if (result.status === 'popup-blocked') throw new Error('Allow popups to print completed sheets.');
    }
    const sessionLabel = [session.session_season, session.session_year].filter(Boolean).join(' ');

    /** Unresolved conflicts block the whole class. The popup can request one swimmer with `only`. */
    async function printCards(
        targets: ClassView[],
        title: string,
        batchJob: boolean,
        only?: string,
        pre?: { popup: Window | null; data: api.Results },
        content = printChoices.report,
    ) {
        setPrintReport(null);
        const printData = pre?.data ?? data;
        if (!registry || !printData) throw new Error('Choose a registered class.');
        const popup = pre ? pre.popup : openAttendancePrintWindow(title);
        if (!popup) throw new Error('Allow popups to print report cards.');
        try {
            const printEpoch = privateEpoch.current;
            let mapForLevel: ((level: string) => ReturnType<typeof reportCardMap>) | undefined;
            if (newMode) {
                const current = await sessionsApi.current(session.id);
                const forms = await api.fetchReportCardForms(current.session.program_id);
                if (
                    !mounted.current ||
                    privateEpoch.current !== printEpoch ||
                    workspace.isLocked ||
                    targets.some(c => !guard.admits(c.course.classId))
                )
                    throw new Error('The workspace or class access changed. Refresh and retry printing.');
                mapForLevel = level =>
                    verifiedReportCardMap(
                        current.session.program_id,
                        CURRENT_CURRICULUM_VERSION,
                        forms.forms,
                        level,
                    );
            }
            const input = (c: ClassView) => {
                const base = completedInput(c, printData);
                return {
                    ...base,
                    session: sessionLabel,
                    curriculumVersion: CURRENT_CURRICULUM_VERSION,
                    mapForLevel,
                    swimmers: only ? base.swimmers.filter(s => s.enrollmentId === only) : base.swimmers,
                };
            };
            let cards;
            if (!batchJob) {
                const one = input(targets[0]),
                    built = buildReportCards(one);
                cards = built.items;
                if (built.skippedSwimmers.length)
                    setPrintReport({
                        items: [],
                        printed: [one.label],
                        skipped: [],
                        swimmers: [{ label: one.label, skipped: built.skippedSwimmers }],
                    });
            } else {
                const batch = buildBatch(byInstructor(targets).map(input), buildReportCards);
                setPrintReport(batch);
                if (!batch.items.length)
                    throw new Error('None of these classes can print yet. The reasons are listed below.');
                cards = batch.items;
            }
            await printReportCards(
                buildReportCardHtml(cards, {
                    paper: content.paper,
                    highlight: content.highlight,
                    frontPage: content.frontPage,
                    checkMarks: content.checkMarks,
                    align: content.paper === 'preprinted' ? loadCardAlign() : undefined,
                    imageBase: `${window.location.origin}/report-cards/`,
                    title,
                }),
                popup,
            );
        } catch (error) {
            if (newMode) popup.close();
            throw error;
        }
    }
    const printTargets = (p: PrintFor) =>
        p.kind === 'batch'
            ? classes.filter(c => p.classIds.includes(c.course.classId))
            : classes.filter(c => c.course.classId === p.classId);

    /** Open the print window before the first await and keep the dialog open on failure. */
    async function printJob(p: PrintFor, choices: PrintChoices) {
        const targets = printTargets(p);
        let ok = false;
        await run(async () => {
            const batch = p.kind === 'batch',
                label = p.kind === 'batch' ? p.label : (targets[0]?.code ?? '');
            if (choices.tab === 'attendance' && p.kind !== 'student')
                await printCompleted(
                    targets,
                    `Completed sheet${batch ? 's' : ''} – ${label}`,
                    batch,
                    choices.attendance,
                );
            else
                await printCards(
                    targets,
                    `Report card${p.kind === 'student' ? '' : 's'} – ${p.kind === 'student' ? nameFor(p.enrollmentId) : label}`,
                    batch,
                    p.kind === 'student' ? p.enrollmentId : undefined,
                    undefined,
                    choices.report,
                );
            ok = true;
        }, false);
        if (ok && mounted.current) setPrintFor(null);
    }

    // Flag matching criteria that were marked differently across a swimmer's skills.
    const oddityKey = getScopedKey(`results-oddities-ignored:${session.id}`);
    const [ignoredOddities, setIgnoredOddities] = useState<Set<string>>(() => loadIgnoredOddities(oddityKey)),
        [oddityOpen, setOddityOpen] = useState(false);
    const planOwners = useRef(new WeakMap<FixPlan, { oddity: Oddity; name: string }>());
    const oddityGroups = useMemo<OdditiesInstructorGroup[]>(() => {
        const out: OdditiesInstructorGroup[] = [];
        for (const c of byInstructor(classes)) {
            const swimmers = byName(
                c.course.swimmers.filter(s => s.active !== false),
                s => s.enrollmentId,
            )
                .map(s => ({
                    enrollmentId: s.enrollmentId,
                    name: nameFor(s.enrollmentId),
                    oddities: findOddities(records, {
                        classId: c.course.classId,
                        enrollmentId: s.enrollmentId,
                        curriculumVersion: CURRENT_CURRICULUM_VERSION,
                    }),
                }))
                .filter(s => s.oddities.length);
            if (!swimmers.length) continue;
            let g = out.find(x => x.instructor === c.instructor);
            if (!g) {
                g = { instructor: c.instructor, classes: [] };
                out.push(g);
            }
            g.classes.push({
                classId: c.course.classId,
                code: c.code,
                title: c.title,
                swimmers,
                needsRefresh: staleFixClasses.includes(c.course.classId),
            });
        }
        return out;
    }, [registry, records, identities, session.id, staleFixClasses]);
    const oddityCount = oddityGroups
        .flatMap(g => g.classes.flatMap(c => c.swimmers.flatMap(s => s.oddities)))
        .filter(o => !ignoredOddities.has(o.id)).length;
    const updateIgnored = (id: string, ignore: boolean) => {
        const next = new Set(ignoredOddities);
        if (ignore) next.add(id);
        else next.delete(id);
        setIgnoredOddities(next);
        saveIgnoredOddities(oddityKey, next);
    };

    const markContext = (course?: api.ResultCourse): FixContext => ({
        sessionId: session.id,
        datasetId: registry?.datasetId ?? '',
        lessonDates: course?.lessonDates ?? [],
        curriculumVersion: CURRENT_CURRICULUM_VERSION,
        now: () => new Date().toISOString(),
        newId: () => crypto.randomUUID(),
    });

    const planFix = (oddity: Oddity, direction: FixDirection): FixPlan => {
        const course = registry?.courses.find(c => c.classId === oddity.classId);
        const plan = planOddityFix(
            oddity,
            records.filter(r => r.classId === oddity.classId && r.enrollmentId === oddity.enrollmentId),
            direction,
            markContext(course),
        );
        planOwners.current.set(plan, { oddity, name: nameFor(oddity.enrollmentId) });
        return plan;
    };
    async function applyFix(plan: FixPlan) {
        const owner = planOwners.current.get(plan);
        if (!owner) throw new Error('Preview the fix again.');
        const { classId } = owner.oddity;
        // A new preview generates fresh attempt IDs. Block it until the class is read again.
        setStaleFixClasses(ids => [...ids, classId]);
        let pending = false;
        try {
            // Submit in plan order and stop on the first failure.
            for (const operation of plan.operations) {
                if ((await submit(operation, false)) === 'pending_review') pending = true;
            }
        } catch (error) {
            // run handles conflicts with a full refresh and clears the view on denial.
            if (mounted.current && !denied(error) && !isConflict(error) && classAvailable(classId)) {
                await refreshClass(classId, true).catch(() => {});
            }
            throw error;
        }
        const count = plan.operations.length;
        const message = pending ? 'Fix submitted for supervisor review' : 'Fixed';
        setNotice(
            `${message}: ${owner.oddity.label} for ${owner.name} (${count} ${count === 1 ? 'change' : 'changes'})`,
        );
    }

    /** Submit the plan as a batch and return whether any changes need review. */
    async function saveMarks(plan: CardMarkPlan, name: string, classId: string) {
        let receipts: api.ResultReceipt[];
        try {
            const response = await (newMode
                ? protectedSend(plan.operations)
                : api.submitResults(session.id, plan.operations));
            receipts = response.receipts;
        } catch (error) {
            // A legacy submission can fail after some changes have landed. Conflicts
            // already trigger a full refresh in run.
            if (!newMode && !isConflict(error)) await refreshClass(classId).catch(() => {});
            throw error;
        }

        // Only the server can determine each attempt's success.
        await refreshClass(classId);
        const { refused, complete, delivered, pending } = summarizeReceipts(receipts, plan.operations);
        const onlyOutcomeRefused =
            complete &&
            refused.length === 1 &&
            refused[0].operationId === plan.outcomeOperationId &&
            refused[0].reason !== 'temporarily_unavailable';
        if (onlyOutcomeRefused) {
            // The popup restores the saved completion choice while retaining any saved ticks.
            const message =
                plan.operations.length > 1
                    ? `Saved the skill ticks for ${name}, but not the pass or next level choice`
                    : `The pass or next level choice for ${name} was not saved`;
            throw new OutcomeRefused(
                `${message}: the server does not accept these choices yet. It needs an update first; ask the site owner.`,
            );
        }
        if (!delivered) {
            const reason = refused[0]?.reason;
            throw new Error(
                reason === 'temporarily_unavailable'
                    ? api.RESULTS_UNAVAILABLE
                    : reason || 'Correction rejected',
            );
        }
        setNotice(
            pending
                ? `Saved marks for ${name}; some changes need supervisor review.`
                : `Saved marks for ${name}.`,
        );
        return pending;
    }

    const openClass = open ? classes.find(c => c.course.classId === open.classId) : undefined;
    const openSwimmer = openClass?.course.swimmers.find(s => s.enrollmentId === open?.enrollmentId);
    const markClass = marking ? classes.find(c => c.course.classId === marking.classId) : undefined;
    const markSwimmer = markClass?.course.swimmers.find(s => s.enrollmentId === marking?.enrollmentId);

    function markingNavigation(): MarkNav | undefined {
        if (!WEB_MARKING_ENABLED || !marking || !markClass) return;
        // Attendance needs no curriculum level. Keep the current swimmer visible
        // until the popup advances, even if they just left the class.
        const list = swimmersFor(markClass).filter(
            swimmer =>
                (swimmer.active && !swimmer.unresolved) || swimmer.enrollmentId === marking.enrollmentId,
        );
        const index = list.findIndex(swimmer => swimmer.enrollmentId === marking.enrollmentId);
        if (index < 0) return;
        const at = (position: number) => {
            const swimmer = list[position];
            return swimmer && { enrollmentId: swimmer.enrollmentId, name: swimmer.name };
        };
        return { position: index + 1, total: list.length, previous: at(index - 1), next: at(index + 1) };
    }
    const markNav = markingNavigation();

    // Keep the named review notice when a submission advances the popup.
    const markGo = (enrollmentId: string, reviewed = false) => {
        if (!marking) return;
        setError('');
        if (!reviewed) setNotice('');
        setMarking({ classId: marking.classId, enrollmentId });
    };
    const markingRef = useRef(marking);
    markingRef.current = marking;

    async function saveMarksFor(plan: CardMarkPlan, name: string, classId: string): Promise<MarkSaveResult> {
        let result: MarkSaveResult = 'failed';
        await run(async () => {
            try {
                result = (await saveMarks(plan, name, classId)) ? 'review' : 'saved';
            } catch (error) {
                if (error instanceof OutcomeRefused) result = 'outcome_refused';
                throw error;
            }
        }, false);
        return result;
    }

    async function markAttendanceDay(
        { course }: ClassView,
        enrollmentId: string,
        date: string,
        status: AttendanceStatus,
    ) {
        const epoch = privateEpoch.current;
        // The row handles its own messages while the popup is on this swimmer.
        // If it moved on, the old roster's name is safe only while that class is still visible.
        const reportOnPage = () =>
            mounted.current &&
            epoch === privateEpoch.current &&
            guard.admits(course.classId) &&
            registryRef.current?.courses.includes(course) &&
            markingRef.current?.enrollmentId !== enrollmentId;
        try {
            const result = await attendanceQueue.current.enqueue(
                attendanceRecordId(enrollmentId, date),
                status,
                latest => sendAttendance(course.classId, enrollmentId, date, latest),
            );
            if (result === 'review' && reportOnPage()) {
                setNotice(
                    `Attendance for ${nameFor(enrollmentId)} on ${formatLessonDate(date)} needs supervisor review.`,
                );
            }
            return result;
        } catch (error) {
            if (reportOnPage()) {
                setError(
                    `Attendance for ${nameFor(enrollmentId)} on ${formatLessonDate(date)} was not saved: ${errorMessage(error)}`,
                );
            }
            throw error;
        }
    }

    const markLocal = marking ? localFor(marking.enrollmentId) : undefined,
        markLevel = marking ? levelFor(marking.enrollmentId) : undefined;
    const behindPopup = !!marking || !!printFor;
    const showPageMessages = !open && !oddityOpen && !behindPopup;
    const unresolvedConflicts = (data?.conflicts ?? []).filter(c => !c.resolved);
    const codeFor = (classId: string) => classes.find(c => c.course.classId === classId)?.code ?? classId;
    return (
        <Card variant="plain" className="flex min-w-0 flex-col gap-6 [overflow-wrap:anywhere]">
            {/* Both popups render beside this wrapper so the background can be made inert. */}
            <div className="contents" {...(behindPopup ? { inert: '' } : {})}>
                <h2 className="text-2xl font-semibold">Attendance and results</h2>
                {newMode &&
                    workspace.pendingEditsSummary.items
                        .filter(item => classAvailable(item.workId))
                        .map(item => (
                            <div key={item.editId}>
                                <p>Pending edit available for review.</p>
                                <ActionButton
                                    disabled={busy}
                                    onClick={() => void run(() => reviewPending(item.handle), false)}
                                >
                                    Review pending edit
                                </ActionButton>
                            </div>
                        ))}
                {review && review.operations.every(operation => classAvailable(operation.classId)) && (
                    <div role="dialog" aria-label="Review pending results">
                        <h3>Review pending results</h3>
                        {review.operations.map((op, i) => (
                            <div key={i}>
                                <p>
                                    {nameFor(op.enrollmentId)} · {codeFor(op.classId)} · {op.kind} ·{' '}
                                    {op.lessonDate} · {op.action}
                                </p>
                                <RecordValue value={op} />
                            </div>
                        ))}
                        <ActionButton disabled={busy} onClick={() => void run(saveReviewed)}>
                            Save reviewed edits
                        </ActionButton>
                        <ActionButton
                            disabled={busy}
                            onClick={() => void run(() => finishReview(review.handle), false)}
                        >
                            Discard pending edit
                        </ActionButton>
                        <ActionButton onClick={() => setReview(null)}>Close review</ActionButton>
                    </div>
                )}
                {showPageMessages && error && (
                    <Notice tone="danger" role="alert">
                        {error}
                    </Notice>
                )}
                {showPageMessages && notice && <Notice role="status">{notice}</Notice>}
                {rosterWarning && <Notice>{rosterWarning}</Notice>}
                <div className="flex flex-wrap items-end gap-3 max-md:flex-col max-md:items-stretch">
                    <ActionButton
                        className="max-lg:min-h-11 max-md:order-2"
                        disabled={busy}
                        onClick={() => void run(async () => {})}
                    >
                        Refresh submissions
                    </ActionButton>
                    {onUploadCsv && (
                        <ActionButton
                            className="max-lg:min-h-11 max-md:order-1 max-md:min-h-12 max-md:text-base"
                            variant="primary"
                            disabled={busy}
                            onClick={() =>
                                onUploadCsv(() => {
                                    void run(async () => {});
                                })
                            }
                        >
                            Upload CSV
                        </ActionButton>
                    )}
                    {!newMode && cleanupCopy && (
                        <Notice>
                            All saved class packages for this session match files you loaded.{' '}
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => void run(async () => removeReviewedCopy(), false)}
                            >
                                Remove matching browser copies
                            </button>
                        </Notice>
                    )}
                    {/* On phones the supervisor package picker sits over a full-width button. */}
                    {!newMode &&
                        (onUploadCsv ? (
                            <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold max-md:hidden">
                                <span>Load local class package to resolve names (this view only)</span>
                                <input
                                    type="file"
                                    accept=".json,application/json"
                                    aria-label="Load local class package to resolve names (this view only)"
                                    disabled={busy || !registry}
                                    onChange={e => {
                                        const file = e.target.files?.[0];
                                        if (file) void run(() => importNames(file));
                                    }}
                                />
                            </label>
                        ) : (
                            <label
                                className={`flex min-w-0 flex-col gap-1 text-sm font-semibold max-md:relative max-md:order-1 max-md:min-h-12 max-md:items-center max-md:justify-center max-md:rounded-2xl max-md:bg-primary max-md:text-base max-md:text-white ${busy || !registry ? 'max-md:opacity-60' : ''}`}
                            >
                                <span className="max-md:hidden">
                                    Load local class package to resolve names (this view only)
                                </span>
                                <span aria-hidden="true" className="md:hidden">
                                    Upload CSV
                                </span>
                                <input
                                    type="file"
                                    accept=".json,application/json"
                                    aria-label="Load local class package to resolve names (this view only)"
                                    className="max-md:absolute max-md:inset-0 max-md:h-full max-md:w-full max-md:cursor-pointer max-md:opacity-0"
                                    disabled={busy || !registry}
                                    onChange={e => {
                                        const file = e.target.files?.[0];
                                        if (file) void run(() => importNames(file));
                                    }}
                                />
                            </label>
                        ))}
                </div>
                {!registry ? (
                    <p>
                        {busy
                            ? 'Loading classes…'
                            : newMode
                              ? 'No classes available for this session.'
                              : 'No registered tablet identities yet. Start authenticated sharing in Device Exports.'}
                    </p>
                ) : (
                    <>
                        <div
                            data-component="results-filters-bar"
                            className={`grid min-w-0 gap-4 rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:grid-cols-3 md:p-6${supervisor ? '' : ' max-md:hidden'}`}
                        >
                            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                                Instructor
                                <select
                                    className={`${selectClass} max-lg:text-base`}
                                    value={instructorFilter}
                                    onChange={e => setInstructorFilter(e.target.value)}
                                >
                                    <option value="">All instructors</option>
                                    {instructorOptions.map(i => (
                                        <option key={i} value={i}>
                                            {i}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                                Service name
                                <select
                                    className={`${selectClass} max-lg:text-base`}
                                    value={serviceFilter}
                                    onChange={e => setServiceFilter(e.target.value)}
                                >
                                    <option value="">All services</option>
                                    {serviceOptions.map(s => (
                                        <option key={s} value={s}>
                                            {s}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                                Search
                                <input
                                    className={`${inputClass} max-lg:text-base`}
                                    type="search"
                                    placeholder="Student or course code"
                                    value={search}
                                    onChange={e => setSearch(e.target.value)}
                                />
                            </label>
                        </div>
                        <div
                            data-component="results-print-bar"
                            className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:items-center"
                        >
                            <ActionButton
                                className="max-lg:min-h-11 max-md:order-2 max-md:min-h-12 max-md:text-base"
                                variant="primary"
                                disabled={busy || !data || !visible.length}
                                onClick={() => {
                                    if (behindPopup) return;
                                    setError('');
                                    setNotice('');
                                    const label =
                                        instructorChoice &&
                                        visible.every(c => c.instructor === instructorChoice) &&
                                        visible.length ===
                                            classes.filter(c => c.instructor === instructorChoice).length
                                            ? instructorChoice
                                            : visible.length === classes.length
                                              ? 'all instructors'
                                              : 'filtered classes';
                                    setPrintFor({
                                        kind: 'batch',
                                        classIds: visible.map(c => c.course.classId),
                                        label,
                                    });
                                }}
                            >
                                Print
                            </ActionButton>
                            <ActionButton
                                className="max-lg:min-h-11 max-md:order-1 max-md:min-h-12 max-md:text-base"
                                variant="outline"
                                aria-label={`Review report card oddities (${oddityCount})`}
                                disabled={busy || !data}
                                onClick={() => {
                                    if (behindPopup) return;
                                    setError('');
                                    setNotice('');
                                    setOddityOpen(true);
                                }}
                            >
                                <span className="max-md:hidden">
                                    Review report card oddities ({oddityCount})
                                </span>
                                <span aria-hidden="true" className="md:hidden">
                                    Oddities
                                    {oddityCount > 0 && (
                                        <span className="ml-2 inline-block min-w-6 rounded-full bg-primary px-2 text-sm text-white">
                                            {oddityCount}
                                        </span>
                                    )}
                                </span>
                            </ActionButton>
                            <span
                                className={`text-sm text-secondary/80 max-md:col-span-2${supervisor ? '' : ' max-md:hidden'}`}
                            >
                                Showing {visible.length} of {classes.length} classes
                            </span>
                        </div>
                        {printReport && (
                            <Notice
                                tone={
                                    printReport.skipped.length
                                        ? 'danger'
                                        : printReport.swimmers?.length
                                          ? 'warning'
                                          : undefined
                                }
                            >
                                <p className="font-semibold">
                                    Printed {printReport.printed.length} of{' '}
                                    {printReport.printed.length + printReport.skipped.length} classes.
                                </p>
                                {printReport.skipped.length > 0 && (
                                    <>
                                        <p>Not printed:</p>
                                        <ul className="list-disc pl-5">
                                            {printReport.skipped.map(s => (
                                                <li key={s.label}>
                                                    {s.label}: {s.reason}
                                                </li>
                                            ))}
                                        </ul>
                                    </>
                                )}
                                {!!printReport.swimmers?.length && (
                                    <>
                                        <p>Swimmers not printed:</p>
                                        <ul className="list-disc pl-5">
                                            {printReport.swimmers.flatMap(g =>
                                                g.skipped.map(s => (
                                                    <li key={`${g.label}:${s.name}`}>
                                                        {g.label}: {s.name} ({s.reason})
                                                    </li>
                                                )),
                                            )}
                                        </ul>
                                    </>
                                )}
                            </Notice>
                        )}
                        {!supervisor && unresolvedConflicts.length > 0 && (
                            <Notice>
                                Some submissions need supervisor review. Accepted results remain displayed
                                until those conflicts are resolved.
                            </Notice>
                        )}
                        <div data-component="results-class-list" className="flex flex-col gap-6">
                            {visible.length === 0 && <p>No classes match these filters.</p>}
                            {visible.map(c => (
                                <ResultsClassCard
                                    key={c.course.classId}
                                    classId={c.course.classId}
                                    code={c.code}
                                    title={c.title}
                                    instructor={c.instructor}
                                    lessonDates={c.course.lessonDates}
                                    swimmers={swimmersFor(c)}
                                    busy={busy || !data}
                                    hideInstructorOnPhone={!supervisor}
                                    onPrint={() => {
                                        if (behindPopup) return;
                                        setError('');
                                        setNotice('');
                                        setPrintFor({ kind: 'class', classId: c.course.classId });
                                    }}
                                    onPrintStudent={enrollmentId => {
                                        if (behindPopup) return;
                                        setError('');
                                        setNotice('');
                                        setPrintFor({
                                            kind: 'student',
                                            classId: c.course.classId,
                                            enrollmentId,
                                        });
                                    }}
                                    onOpen={enrollmentId => {
                                        if (behindPopup) return;
                                        setError('');
                                        setNotice('');
                                        setOpen({ classId: c.course.classId, enrollmentId });
                                    }}
                                    onMark={enrollmentId => {
                                        if (behindPopup) return;
                                        setError('');
                                        setNotice('');
                                        setMarking({ classId: c.course.classId, enrollmentId });
                                    }}
                                    onMarkClass={() => {
                                        const first = swimmersFor(c).find(x => x.active && !x.unresolved);
                                        if (behindPopup || !first) return;
                                        setError('');
                                        setNotice('');
                                        setMarking({
                                            classId: c.course.classId,
                                            enrollmentId: first.enrollmentId,
                                        });
                                    }}
                                    onAttendance={(enrollmentId, date, status) =>
                                        void run(() => attendance(c, enrollmentId, date, status), !newMode)
                                    }
                                />
                            ))}
                        </div>
                        {supervisor && (
                            <>
                                {!newMode && (
                                    <>
                                        <h3 className="text-xl font-semibold">Identity reconciliation</h3>
                                        <p>
                                            Load this session’s roster or original class packages to resolve
                                            names. Confirm spelling or contact changes. A transfer creates a
                                            new enrollment in its destination class. Earlier results stay in
                                            the original class.
                                        </p>
                                        {identities
                                            .filter(i => !i.enrollmentId)
                                            .map((i, index) => (
                                                <div key={`${i.matchKey}:${index}`} className="border p-3">
                                                    <p>
                                                        {i.course.code}: {i.name} — unresolved
                                                    </p>
                                                    {i.ambiguous ? (
                                                        <p>
                                                            Indistinguishable duplicate. Correct the source
                                                            roster before reconciling.
                                                        </p>
                                                    ) : (
                                                        <>
                                                            <Select
                                                                className="max-lg:text-base"
                                                                aria-label={`Identity for ${i.name}`}
                                                                value={choices[i.matchKey] ?? ''}
                                                                onChange={e =>
                                                                    setChoices({
                                                                        ...choices,
                                                                        [i.matchKey]: e.target.value,
                                                                    })
                                                                }
                                                            >
                                                                <option value="">Choose identity</option>
                                                                <option value="new">
                                                                    New student or transfer: new enrollment
                                                                </option>
                                                                {registry.courses
                                                                    .find(
                                                                        c =>
                                                                            c.sourceId ===
                                                                            courseSourceId(
                                                                                session.id,
                                                                                i.course.code,
                                                                            ),
                                                                    )
                                                                    ?.swimmers.map(s => (
                                                                        <option
                                                                            key={s.enrollmentId}
                                                                            value={s.enrollmentId}
                                                                        >
                                                                            Same student:{' '}
                                                                            {nameFor(s.enrollmentId)} [
                                                                            {s.sourceId.slice(0, 8)}]
                                                                        </option>
                                                                    ))}
                                                            </Select>
                                                            <ActionButton
                                                                className="max-lg:min-h-11"
                                                                disabled={busy}
                                                                onClick={() => void run(() => reconcile(i))}
                                                            >
                                                                Confirm reconciliation
                                                            </ActionButton>
                                                        </>
                                                    )}
                                                </div>
                                            ))}
                                    </>
                                )}
                                <h3 className="text-xl font-semibold">Conflicts requiring review</h3>
                                {unresolvedConflicts.length === 0 && <p>No conflicts to review.</p>}
                                {unresolvedConflicts.map(c => (
                                    <article
                                        key={c.id}
                                        className="rounded-2xl border-2 border-secondary/20 p-3"
                                    >
                                        <p>
                                            {codeFor(c.operation.classId)} ·{' '}
                                            {nameFor(c.operation.enrollmentId)} · {c.operation.lessonDate}
                                        </p>
                                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                            <div>
                                                <h4>Current accepted</h4>
                                                <RecordValue value={c.current} />
                                                <ActionButton
                                                    className="max-lg:min-h-11"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        void run(async () => {
                                                            await api.resolveResultConflict(
                                                                session.id,
                                                                c.id,
                                                                'current',
                                                                c.current?.revision ?? 0,
                                                            );
                                                        })
                                                    }
                                                >
                                                    Keep current
                                                </ActionButton>
                                            </div>
                                            <div>
                                                <h4>Incoming submission</h4>
                                                <RecordValue value={c.operation} />
                                                <ActionButton
                                                    className="max-lg:min-h-11"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        void run(async () => {
                                                            await api.resolveResultConflict(
                                                                session.id,
                                                                c.id,
                                                                'incoming',
                                                                c.current?.revision ?? 0,
                                                            );
                                                        })
                                                    }
                                                >
                                                    Accept incoming
                                                </ActionButton>
                                            </div>
                                        </div>
                                    </article>
                                ))}
                                {!newMode && (
                                    <>
                                        <h3 className="text-xl font-semibold">Tablet access grants</h3>
                                        {grants.map(g => (
                                            <div key={g.id}>
                                                <span>
                                                    {session.instructors.find(i => i.id === g.instructorId)
                                                        ?.name ?? g.instructorId}{' '}
                                                    · expires {g.expiresAt} ·{' '}
                                                    {g.revoked ? 'Revoked' : 'Active'}
                                                </span>
                                                <ActionButton
                                                    className="max-lg:min-h-11"
                                                    disabled={busy || g.revoked}
                                                    onClick={() =>
                                                        void run(async () => {
                                                            await api.revokeResultGrant(session.id, g.id);
                                                        })
                                                    }
                                                >
                                                    Revoke access
                                                </ActionButton>
                                            </div>
                                        ))}
                                    </>
                                )}
                            </>
                        )}
                    </>
                )}
            </div>
            {openClass && openSwimmer && open && (
                <StudentProgressModal
                    name={nameFor(open.enrollmentId)}
                    details={`${openClass.title} · ${openClass.code} · Instructor: ${openClass.instructor}`}
                    active={openSwimmer.active !== false}
                    lessonDates={openClass.course.lessonDates}
                    progress={progress.get(open.enrollmentId)}
                    records={records.filter(r => r.enrollmentId === open.enrollmentId)}
                    history={historyByRecord}
                    busy={busy}
                    error={error}
                    notice={notice}
                    onClose={() => setOpen(null)}
                    onPrintReportCard={() => {
                        setError('');
                        setNotice('');
                        setPrintFor({
                            kind: 'student',
                            classId: open.classId,
                            enrollmentId: open.enrollmentId,
                        });
                        setOpen(null);
                    }}
                    onCorrect={(r, payload) => void run(() => correction(r, payload), !newMode)}
                    onDelete={r => void run(() => correction(r, {}, 'delete'), !newMode)}
                />
            )}
            {WEB_MARKING_ENABLED &&
                marking &&
                !open &&
                !oddityOpen &&
                markClass &&
                markSwimmer &&
                markNav && (
                    <MarkReportCardModal
                        name={nameFor(marking.enrollmentId)}
                        details={`${markLevel ?? markLocal?.level ?? 'Level unknown'} · ${markClass.title} · ${markClass.code}`}
                        levelId={markLevel}
                        unavailable={
                            markSwimmer.active === false
                                ? `${nameFor(marking.enrollmentId)} is no longer in this class, so their report card cannot be marked here.`
                                : !markLocal
                                  ? 'This swimmer’s name is not resolved yet, so the level of their report card is unknown. Load the class package or reconcile the swimmer first.'
                                  : !markLevel
                                    ? `“${markLocal.level}” is not a supported curriculum level, so there is no report card to mark.`
                                    : undefined
                        }
                        classId={marking.classId}
                        enrollmentId={marking.enrollmentId}
                        records={records.filter(r => r.enrollmentId === marking.enrollmentId)}
                        context={markContext(markClass.course)}
                        busy={busy || !data}
                        error={error}
                        notice={notice}
                        lessonDates={markClass.course.lessonDates}
                        attendanceOf={date => attendanceFor(marking.enrollmentId, date)}
                        attendanceLocked={markSwimmer.active === false}
                        nav={markNav}
                        onClose={() => setMarking(null)}
                        onNavigate={markGo}
                        onSaveMarks={plan =>
                            saveMarksFor(plan, nameFor(marking.enrollmentId), marking.classId)
                        }
                        onAttendance={(date, status) =>
                            markAttendanceDay(markClass, marking.enrollmentId, date, status)
                        }
                    />
                )}
            {printFor &&
                (() => {
                    const targets = printTargets(printFor),
                        first = targets[0];
                    if (!first) return null;
                    const target: PrintTarget =
                        printFor.kind === 'student'
                            ? {
                                  kind: 'student',
                                  name: nameFor(printFor.enrollmentId),
                                  details: `${first.title} · ${first.code}`,
                              }
                            : printFor.kind === 'class'
                              ? { kind: 'class', name: first.title, details: first.code }
                              : {
                                    kind: 'batch',
                                    name:
                                        printFor.label === 'all instructors'
                                            ? `All classes (${targets.length})`
                                            : `${printFor.label === 'filtered classes' ? 'Filtered classes' : printFor.label} (${targets.length} ${targets.length === 1 ? 'class' : 'classes'})`,
                                };
                    return (
                        <PrintOptionsModal
                            target={target}
                            initial={printChoices}
                            busy={busy || !data}
                            error={error}
                            onChoices={setPrintChoices}
                            onPrint={choices => void printJob(printFor, choices)}
                            onClose={() => {
                                setPrintFor(null);
                                setError('');
                            }}
                        />
                    );
                })()}
            {oddityOpen && !open && (
                <ReportCardOdditiesModal
                    groups={oddityGroups}
                    ignored={ignoredOddities}
                    busy={busy || !data}
                    error={error}
                    notice={notice}
                    planFix={planFix}
                    onApply={plan => void run(() => applyFix(plan))}
                    onIgnore={id => updateIgnored(id, true)}
                    onRestore={id => updateIgnored(id, false)}
                    onOpenProgress={(classId, enrollmentId) => {
                        setError('');
                        setNotice('');
                        setOddityOpen(false);
                        setOpen({ classId, enrollmentId });
                    }}
                    onClose={() => setOddityOpen(false)}
                />
            )}
        </Card>
    );
}

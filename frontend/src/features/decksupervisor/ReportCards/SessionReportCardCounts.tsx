import { useEffect, useRef, useState } from 'react';
import { useCurrentSession } from '../../../app/hooks/useCurrentSession';
import { usePrivateWorkspace } from '../../../app/providers/PrivateWorkspaceContext';
import { rosterEditsApi, schematicsApi, type SchematicAssignment, type ReportCardSnapshot as Snapshot } from '../../../lib/serverApi';
import { resultRequest, ResultRequestError } from '../../../lib/api/results/results';
import { loadRostersFromWorkspace, rosterClassIds } from '../../../shared/rosters/privateRoster';
import { applyLevelEditsToStudents } from '../Rosters/rosterLevels';
import { TermReportCardTotals } from './TermReportCardTotals';
import { getWeekdayLabel } from '../session-management/utils/swimmingSessions';
import { CountGrid } from './CountGrid';
import { actionClass, compareCounts, CountReview } from './CountReview';
import { buildStudentReportCardSummary } from './utils';

/** Only booked students with an unambiguous saved assignment can contribute to a replacement. */
export function deriveCounts(students: { class_id?: string; waitlist: boolean; level?: string; service_name?: string }[], assignments: SchematicAssignment[]) {
    const byClass = new Map<string, string>();
    for (const assignment of assignments) {
        for (const id of assignment.classIds) {
            if (!assignment.instructorId || byClass.has(id)) {
                throw new Error('Assign each booked class to one instructor in the saved Schematic.');
            }
            byClass.set(id, assignment.instructorId);
        }
    }
    const { instructorSummaries } = buildStudentReportCardSummary(students, student => {
        const instructor = student.class_id && byClass.get(student.class_id);
        if (!instructor) throw new Error('Assign each booked class to one instructor in the saved Schematic.');
        return instructor;
    });
    return {
        counts: instructorSummaries.map(({ name, total }) => ({ sessionInstructorId: name, count: total })),
        levels: new Map(instructorSummaries.map(row => [row.name, row.levels])),
    };
}

export function SessionReportCardCounts() {
    const [reload, setReload] = useState(0);
    const { session, detail, loading } = useCurrentSession({ reload, include: 'report-cards' });
    const workspace = usePrivateWorkspace();
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [names, setNames] = useState<Record<string, string>>({});
    const [error, setError] = useState<Error | null>(null);
    const [busy, setBusy] = useState(false);
    const [totalsRevision, refreshTotals] = useState(0);
    const [preview, setPreview] = useState<ReturnType<typeof deriveCounts> | null>(null);
    const [reviewing, setReviewing] = useState(false);
    const [sourceRevision, setSourceRevision] = useState<{ schematic: number; roster: number } | null>(null);
    const usedSnapshots = useRef(new WeakSet<Snapshot>());
    const generation = useRef(0);
    const id = session?.id ?? '';
    const path = `/api/sessions/${encodeURIComponent(id)}/report-card-counts`;

    useEffect(() => {
        const current = generation.current;
        setSnapshot(null);
        setPreview(null);
        setSourceRevision(null);
        setReviewing(false);
        setError(null);
        if (!id || !detail) return;
        // Unlocking the workspace must not restore counts from before a save.
        const opening = detail.report_cards && !usedSnapshots.current.has(detail.report_cards.snapshot)
            ? detail.report_cards : undefined;
        setBusy(true);
        void (async () => {
            try {
                const [saved, schematic, roster] = await Promise.all([
                    opening ? opening.snapshot : resultRequest<Snapshot>(path),
                    opening ? opening.record : schematicsApi.get(id),
                    loadRostersFromWorkspace({ sessionId: id, workspace, requireSessionRecord: true }),
                ]);
                if (current !== generation.current) return;
                if (opening) usedSnapshots.current.add(opening.snapshot);
                setNames(Object.fromEntries(detail.instructors.map(i => [i.id, i.display_name])));
                setSnapshot(saved);
                if (!schematic) throw new Error('Save a Schematic for this session before calculating counts.');
                if (!roster) {
                    throw new Error(workspace.isLocked ? 'Counts are unavailable until the roster is ready.' : 'Load this session’s roster to calculate counts.');
                }
                const edits = opening && detail.edits ? detail.edits : await rosterEditsApi.list(id);
                if (current !== generation.current) return;
                const students = applyLevelEditsToStudents(roster.students, edits.classes ?? [], edits.enrolments ?? []);
                const calculated = deriveCounts(students, schematic.data.assignments);
                const { counts } = calculated;
                const allowed = new Set(detail.instructors.filter(i => i.active).map(i => i.id));
                if (counts.some(c => !allowed.has(c.sessionInstructorId))) throw new Error('The saved Schematic contains an unavailable instructor.');
                // A nonempty replacement needs every active entry. An empty one requires confirmation.
                if (counts.length) {
                    const booked = new Set(counts.map(c => c.sessionInstructorId));
                    for (const sessionInstructorId of allowed) {
                        if (!booked.has(sessionInstructorId)) counts.push({ sessionInstructorId, count: 0 });
                    }
                }
                const represented = rosterClassIds(roster);
                if (detail.classes.some(c => c.active !== false && (!c.id || !represented.has(c.id)))) {
                    throw new Error('The roster does not account for every active class. Import a complete roster before updating counts.');
                }
                setPreview(calculated);
                setSourceRevision({ schematic: schematic.revision, roster: roster.updatedAt });
            } catch (e) {
                if (current === generation.current) setError(e instanceof Error ? e : new Error('Could not update report card counts.'));
            } finally {
                if (current === generation.current) setBusy(false);
            }
        })();
        return () => { generation.current++; };
    }, [id, path, detail, workspace.isLocked]);

    async function save() {
        if (!snapshot || !preview || !sourceRevision || !reviewing) return;
        const current = generation.current;
        setReviewing(false);
        setBusy(true);
        setError(null);
        try {
            const [currentSchematic, currentRoster] = await Promise.all([
                schematicsApi.get(id), loadRostersFromWorkspace({ sessionId: id, workspace, requireSessionRecord: true }),
            ]);
            if (current !== generation.current) return;
            if (!currentRoster || currentSchematic.revision !== sourceRevision.schematic || currentRoster.updatedAt !== sourceRevision.roster) {
                throw new Error('Roster or Schematic changed. Reload and review the preview.');
            }
            const updated = await resultRequest<{ revision: number }>(path, 'PUT', { expectedRevision: snapshot.revision, counts: preview.counts });
            if (current !== generation.current) return;
            setSnapshot({ revision: updated.revision, counts: preview.counts });
            refreshTotals(n => n + 1);
            setSourceRevision(null);
        } catch (error) {
            if (current !== generation.current) return;
            setError(error instanceof Error ? error : new Error('Counts changed or could not be saved. Reload and review the preview.'));
            setPreview(null);
            setSourceRevision(null);
        } finally {
            if (current === generation.current) setBusy(false);
        }
    }

    const rows = preview ? (detail?.instructors ?? []).filter(i => i.active).map(i => {
        const levels = preview.levels.get(i.id) ?? [];
        return { id: i.id, name: i.display_name, levels, total: levels.reduce((sum, level) => sum + level.count, 0) };
    }) : (snapshot?.counts ?? []).map(c => ({
        id: c.sessionInstructorId, name: names[c.sessionInstructorId] ?? 'Instructor', total: c.count,
    }));

    const comparison = compareCounts(snapshot?.counts ?? [], rows, names);
    const changes = sourceRevision && snapshot?.revision
        ? comparison.filter(row => (row.saved ?? 0) !== row.calculated).length
        : undefined;
    const conflict = error instanceof ResultRequestError && error.status === 409;

    return <section className="grid min-w-0 grid-cols-1 gap-[18px]">
        <header>
            <h2 className="text-2xl font-semibold">Report Cards</h2>
            {detail?.session && <p className="text-sm text-muted">{[
                detail.session.centre_name, [detail.session.season, detail.session.year].filter(Boolean).join(' '), getWeekdayLabel(detail.session.weekday),
            ].filter(Boolean).join(' · ')}</p>}
        </header>
        {loading ? <p>Loading session…</p> : !session ? <p>Select a session to view report card counts.</p> : <>
            {error && <p role="alert">Counts were not updated: {error.message} <button className="underline" type="button" onClick={() => setReload(n => n + 1)}>Try again</button></p>}
            {busy ? <p role="status">Calculating counts…</p> : snapshot && !conflict && <>
                {preview || snapshot.revision > 0 ? <CountGrid rows={rows}
                    label={preview ? 'Payroll total' : 'Saved payroll total'} changes={changes}>
                    {sourceRevision ? <button className={actionClass} type="button" onClick={() => setReviewing(true)}>Review and save</button>
                        : preview && <span role="status" className="font-medium text-success">Counts saved</span>}
                </CountGrid> : <p>No saved counts.</p>}
                {!sourceRevision && snapshot.revision > 0 && !snapshot.counts.length && <p>No booked students.</p>}
                {reviewing && preview && <CountReview rows={comparison} empty={!preview.counts.length}
                    firstSave={!snapshot.revision} onCancel={() => setReviewing(false)} onSave={save} />}
            </>}
        </>}
        {detail && !conflict && <TermReportCardTotals session={detail.session} revision={totalsRevision} />}
    </section>;
}

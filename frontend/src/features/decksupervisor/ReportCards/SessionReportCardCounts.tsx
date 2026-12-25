import { useEffect, useRef, useState } from 'react';
import { useCurrentSession } from '../../../app/hooks/useCurrentSession';
import { usePrivateWorkspace } from '../../../app/providers/PrivateWorkspaceContext';
import { rosterEditsApi, schematicsApi, type SchematicAssignment, type ReportCardSnapshot as Snapshot } from '../../../lib/serverApi';
import { resultRequest } from '../../../lib/api/results/results';
import { loadRostersFromWorkspace, rosterClassIds } from '../../../shared/rosters/privateRoster';
import { applyLevelEditsToStudents } from '../Rosters/rosterLevels';
import { TermReportCardTotals } from './TermReportCardTotals';
import { getWeekdayLabel } from '../session-management/utils/swimmingSessions';
import { CountGrid } from './CountGrid';
import { buildStudentReportCardSummary } from './utils';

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
    return new Map(instructorSummaries.map(row => [row.name, row]));
}

export function SessionReportCardCounts() {
    const [reload, setReload] = useState(0);
    const { session, detail, loading } = useCurrentSession({ reload, include: 'report-cards' });
    const workspace = usePrivateWorkspace();
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [names, setNames] = useState<Record<string, string>>({});
    const [error, setError] = useState<Error | null>(null);
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState<ReturnType<typeof deriveCounts> | null>(null);
    const usedSnapshots = useRef(new WeakSet<Snapshot>());
    const generation = useRef(0);
    const id = session?.id ?? '';
    const path = `/api/sessions/${encodeURIComponent(id)}/report-card-counts`;

    useEffect(() => {
        const current = generation.current;
        setSnapshot(null);
        setPreview(null);
        setError(null);
        if (!id || !detail) return;
        // Use fresh reads when the workspace locks or unlocks.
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
                const allowed = new Set(detail.instructors.filter(i => i.active).map(i => i.id));
                for (const instructorId of calculated.keys()) {
                    if (!allowed.has(instructorId)) throw new Error('The saved Schematic contains an unavailable instructor.');
                }
                const represented = rosterClassIds(roster);
                if (detail.classes.some(c => c.active !== false && (!c.id || !represented.has(c.id)))) {
                    throw new Error('The roster does not account for every active class. Import a complete roster before calculating counts.');
                }
                setPreview(calculated);
            } catch (e) {
                if (current === generation.current) setError(e instanceof Error ? e : new Error('Could not calculate report card counts.'));
            } finally {
                if (current === generation.current) setBusy(false);
            }
        })();
        return () => { generation.current++; };
    }, [id, path, detail, workspace.isLocked]);

    const rows = preview ? (detail?.instructors ?? []).filter(i => i.active).map(i => {
        const summary = preview.get(i.id);
        return { id: i.id, name: i.display_name, levels: summary?.levels ?? [], total: summary?.total ?? 0 };
    }) : (snapshot?.counts ?? []).map(c => ({
        id: c.sessionInstructorId, name: names[c.sessionInstructorId] ?? 'Instructor', total: c.count,
    }));

    return <section className="grid min-w-0 grid-cols-1 gap-[18px]">
        <header>
            <h2 className="text-2xl font-semibold">Report Cards</h2>
            {detail?.session && <p className="text-sm text-muted">{[
                detail.session.centre_name, [detail.session.season, detail.session.year].filter(Boolean).join(' '), getWeekdayLabel(detail.session.weekday),
            ].filter(Boolean).join(' · ')}</p>}
        </header>
        {loading ? <p>Loading session…</p> : !session ? <p>Select a session to view report card counts.</p> : <>
            {error && <p role="alert">Could not calculate counts: {error.message} <button className="underline" type="button" onClick={() => setReload(n => n + 1)}>Try again</button></p>}
            {busy ? <p role="status">Calculating counts…</p> : snapshot && <>
                {preview || snapshot.revision > 0
                    ? <CountGrid rows={rows} label={preview ? 'Total' : 'Saved total'} />
                    : <p>No saved counts.</p>}
                {!preview && snapshot.revision > 0 && !snapshot.counts.length && <p>No booked students.</p>}
            </>}
        </>}
        {detail && <TermReportCardTotals session={detail.session} />}
    </section>;
}

import { useEffect, useState } from 'react';
import { useCurrentSession } from '../../../app/hooks/useCurrentSession';
import { usePrivateWorkspace } from '../../../app/providers/PrivateWorkspaceContext';
import { schematicsV2Api, type SchematicAssignmentV2 } from '../../../lib/serverApi';
import { resultRequest } from '../../../lib/api/results/results';
import { loadRostersFromWorkspace } from '../../../shared/rosters/privateRoster';
import { TermReportCardTotals } from './TermReportCardTotals';

type Count = { sessionInstructorId: string; count: number };
type Snapshot = { revision: number; counts: Count[] };

/** Only booked students with an unambiguous saved assignment can contribute to a replacement. */
export function deriveCounts(students: { class_id?: string; waitlist: boolean }[], assignments: SchematicAssignmentV2[]): Count[] {
    const byClass = new Map<string, string>();
    for (const assignment of assignments) {
        for (const id of assignment.classIds) {
            if (!assignment.instructorId || byClass.has(id)) {
                throw new Error('Assign each booked class to one instructor in the saved Schematic.');
            }
            byClass.set(id, assignment.instructorId);
        }
    }
    const counts = new Map<string, number>();
    for (const student of students) {
        if (student.waitlist) continue;
        const instructor = student.class_id && byClass.get(student.class_id);
        if (!instructor) throw new Error('Assign each booked class to one instructor in the saved Schematic.');
        counts.set(instructor, (counts.get(instructor) ?? 0) + 1);
    }
    return [...counts].map(([sessionInstructorId, count]) => ({ sessionInstructorId, count }));
}

export function SessionReportCardCounts() {
    const [reload, setReload] = useState(0);
    const { session, detail, loading } = useCurrentSession({ reload });
    const workspace = usePrivateWorkspace();
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [names, setNames] = useState<Record<string, string>>({});
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [totalsRevision, refreshTotals] = useState(0);
    const [preview, setPreview] = useState<Count[] | null>(null);
    const [confirmEmpty, setConfirmEmpty] = useState(false);
    const [sourceRevision, setSourceRevision] = useState<{ schematic: number; roster: number } | null>(null);
    const id = session?.id ?? '';
    const path = `/api/sessions/${encodeURIComponent(id)}/report-card-counts`;

    useEffect(() => {
        let active = true;
        setSnapshot(null);
        setPreview(null);
        setSourceRevision(null);
        setConfirmEmpty(false);
        setError('');
        if (!id || !detail) return;
        setBusy(true);
        void (async () => {
            try {
                const [saved, schematic, roster, handles] = await Promise.all([
                    resultRequest<Snapshot>(path), schematicsV2Api.get(id),
                    loadRostersFromWorkspace({ sessionId: id, workspace }),
                    workspace.isLocked ? Promise.resolve([]) : workspace.listRosterHandles(),
                ]);
                if (!active) return;
                setNames(Object.fromEntries(detail.instructors.map(i => [i.id, i.display_name])));
                setSnapshot(saved);
                if (!roster || !handles.some(h => h.workId === id)) {
                    throw new Error(workspace.isLocked ? 'Counts are unavailable until the roster is ready.' : 'Load this session’s roster to calculate counts.');
                }
                const counts = deriveCounts(roster.students, schematic.data.assignments);
                const allowed = new Set(detail.instructors.filter(i => i.active).map(i => i.id));
                if (counts.some(c => !allowed.has(c.sessionInstructorId))) throw new Error('The saved Schematic contains an unavailable instructor.');
                // A nonempty replacement needs every active entry. An empty one requires confirmation.
                if (counts.length) {
                    const booked = new Set(counts.map(c => c.sessionInstructorId));
                    for (const sessionInstructorId of allowed) {
                        if (!booked.has(sessionInstructorId)) counts.push({ sessionInstructorId, count: 0 });
                    }
                }
                const represented = new Set([...roster.students.map(s => s.class_id), ...(roster.classes ?? []).map(c => c.class_id)]);
                if (detail.classes.some(c => c.active !== false && !represented.has(c.id))) {
                    throw new Error('The roster does not account for every active class. Import a complete roster before updating counts.');
                }
                if (active) { setPreview(counts); setSourceRevision({ schematic: schematic.revision, roster: roster.updatedAt }); }
            } catch (e) {
                if (active) setError(e instanceof Error ? e.message : 'Could not update report card counts.');
            } finally {
                if (active) setBusy(false);
            }
        })();
        return () => { active = false; };
    }, [id, path, detail, workspace.isLocked]);

    async function save() {
        if (!snapshot || !preview || !sourceRevision || (preview.length === 0 && !confirmEmpty)) return;
        setBusy(true);
        setError('');
        try {
            const [currentSchematic, currentRoster] = await Promise.all([
                schematicsV2Api.get(id), loadRostersFromWorkspace({ sessionId: id, workspace }),
            ]);
            if (!currentRoster || currentSchematic.revision !== sourceRevision.schematic || currentRoster.updatedAt !== sourceRevision.roster) {
                throw new Error('Roster or Schematic changed. Reload and review the preview.');
            }
            const updated = await resultRequest<{ revision: number }>(path, 'PUT', { expectedRevision: snapshot.revision, counts: preview });
            setSnapshot({ revision: updated.revision, counts: preview });
            refreshTotals(n => n + 1);
            setPreview(null);
        } catch (error) {
            setError(error instanceof Error ? error.message : 'Counts changed or could not be saved. Reload and review the preview.');
            setPreview(null);
        } finally {
            setBusy(false);
        }
    }

    return <section>
        <h2 className="text-2xl font-semibold">Report Cards</h2>
        {loading ? <p>Loading session…</p> : !session ? <p>Select a session to view report card counts.</p> : <>
            {error && <p role="alert">Counts were not updated: {error} <button type="button" onClick={() => setReload(n => n + 1)}>Try again</button></p>}
            {busy ? <p>Calculating counts…</p> : snapshot && <>
                {preview && <div>
                    <h3>Review calculated counts</h3>
                    <p>Proposed total: {preview.reduce((n, c) => n + c.count, 0)}</p>
                    {preview.map(c => <p key={c.sessionInstructorId}>{names[c.sessionInstructorId] ?? 'Instructor'}: {c.count}</p>)}
                    {preview.length === 0 && <label><input type="checkbox" checked={confirmEmpty} onChange={e => setConfirmEmpty(e.target.checked)} /> Confirm there are no booked students</label>}
                    <button type="button" disabled={preview.length === 0 && !confirmEmpty} onClick={() => void save()}>Save calculated counts</button>
                </div>}
                {snapshot.revision === 0 ? <p>No saved counts.</p> : <>
                    <p>Session total: {snapshot.counts.reduce((n, c) => n + c.count, 0)}</p>
                    {snapshot.counts.map(c => <p key={c.sessionInstructorId}>{names[c.sessionInstructorId] ?? 'Instructor'}: {c.count}</p>)}
                    {snapshot.counts.length === 0 && <p>No booked students.</p>}
                </>}
            </>}
        </>}
        {detail && <TermReportCardTotals session={detail.session} revision={totalsRevision} />}
    </section>;
}

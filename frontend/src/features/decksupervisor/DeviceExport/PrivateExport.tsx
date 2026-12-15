import { useEffect, useState } from 'react';
import { usePrivateWorkspace } from '../../../app/PrivateWorkspaceContext';
import { sessionsApi } from '../../../lib/serverApi';
import { fetchResultRegistry, type ResultRegistry } from '../../../lib/api/results';
import { loadRostersFromWorkspace, type PrivateStudent } from '../../../shared/rosters/privateRoster';
import { buildPrivatePackage, type PrivateExportClass } from './services/buildPrivatePackage';
import { TabletHandoff } from './TabletHandoff';

export function PrivateExport({ sessionId }: { sessionId: string }) {
    const workspace = usePrivateWorkspace();
    const [classes, setClasses] = useState<PrivateExportClass[]>([]);
    const [students, setStudents] = useState<PrivateStudent[]>([]);
    const [registry, setRegistry] = useState<ResultRegistry | null>(null);
    const [instructor, setInstructor] = useState('');
    const [error, setError] = useState('');
    useEffect(() => {
        let current = true;
        const clear = () => { current = false; setClasses([]); setStudents([]); setRegistry(null); setInstructor(''); setError(''); };
        const off = workspace.onClear(clear);
        if (!workspace.isLocked) void Promise.all([sessionsApi.current(sessionId), fetchResultRegistry(sessionId), loadRostersFromWorkspace({ sessionId, workspace })]).then(([data, result, roster]) => {
            if (!current) return;
            const instructors = new Map(data.instructors.filter(i => i.active).map(i => [i.id, i.display_name]));
            const pools = new Map(data.pools.map(p => [p.id, p.name]));
            setClasses(data.classes.filter(c => c.active !== false && c.id && instructors.has(c.session_instructor_id)).map(c => ({ id: c.id!, code: c.code, name: c.level, level: c.level, startTime: c.start_time, location: pools.get(c.pool_id ?? '') ?? '', instructorId: c.session_instructor_id, instructor: instructors.get(c.session_instructor_id)! })));
            setRegistry(result); setStudents(roster?.students ?? []);
        }).catch(() => { if (current) setError('Could not load the current classes, Results registry and private roster.'); });
        return () => { current = false; off(); };
    }, [sessionId, workspace.isLocked, workspace.accountId, workspace.workspace, workspace.onClear]);
    let preview: ReturnType<typeof buildPrivatePackage> | null = null;
    let previewError = '';
    if (instructor && registry) try { preview = buildPrivatePackage(sessionId, instructor, classes, students, registry); } catch (cause) { previewError = cause instanceof Error ? cause.message : 'Unable to prepare package.'; }
    const instructors = [...new Map(classes.map(c => [c.instructorId, c.instructor])).entries()];
    return <main className="mx-auto max-w-5xl p-6"><h2 className="text-2xl font-semibold">Device Exports</h2>
        {workspace.isLocked ? <p>Unlock your private workspace to review a package.</p> : <>
        {error && <p role="alert">{error}</p>}
        {!registry && <p>Register the current roster in Results before preparing a package.</p>}
        <label>Instructor <select value={instructor} onChange={event => setInstructor(event.target.value)}><option value="">Choose an instructor</option>{instructors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        {previewError && <p role="alert">{previewError}</p>}
        {preview && <section aria-label="Tablet package preview"><h3>Fields in this package</h3><pre className="whitespace-pre-wrap break-all">{JSON.stringify(preview, null, 2)}</pre></section>}
        <TabletHandoff key={`${sessionId}:${instructor}`} sessionId={sessionId} pkg={preview} classIds={classes.filter(c => c.instructorId === instructor).map(c => c.id)} />
        </>}
    </main>;
}

import { useEffect, useMemo, useState } from 'react';
import { usePrivateWorkspace } from '../../../app/providers/PrivateWorkspaceContext';
import type { SwimmingSessionDetail } from '../../../lib/serverApi';
import { fetchResultRegistry, type ResultRegistry } from '../../../lib/api/results/results';
import { loadRostersFromWorkspace, type PrivateStudent } from '../../../shared/rosters/privateRoster';
import { buildPrivatePackage, type PrivateExportClass } from './services/buildPrivatePackage';
import { TabletHandoff } from './TabletHandoff';
import { loadPrivatePlans } from './services/loadPrivatePlans';

function assignedClasses(detail: SwimmingSessionDetail): PrivateExportClass[] {
    const instructors = new Map(detail.instructors.filter(i => i.active).map(i => [i.id, i.display_name]));
    const pools = new Map(detail.pools.map(pool => [pool.id, pool.name]));
    const assigned: PrivateExportClass[] = [];
    for (const cls of detail.classes) {
        const instructor = instructors.get(cls.session_instructor_id);
        if (cls.active === false || !cls.id || instructor === undefined) continue;
        assigned.push({
            id: cls.id,
            code: cls.code,
            name: cls.level,
            level: cls.level,
            startTime: cls.start_time.slice(0, 5),
            location: pools.get(cls.pool_id ?? '') ?? '',
            instructorId: cls.session_instructor_id,
            instructor,
        });
    }
    return assigned;
}

export function PrivateExport({ sessionId, detail }: { sessionId: string; detail: SwimmingSessionDetail }) {
    const workspace = usePrivateWorkspace();
    const [classes, setClasses] = useState<PrivateExportClass[]>([]);
    const [students, setStudents] = useState<PrivateStudent[]>([]);
    const [registry, setRegistry] = useState<ResultRegistry | null>(null);
    const [instructor, setInstructor] = useState('');
    const [error, setError] = useState('');
    const [plans, setPlans] = useState<{
        instructor: string;
        value: Awaited<ReturnType<typeof loadPrivatePlans>>;
    } | null>(null);
    const [planError, setPlanError] = useState('');

    useEffect(() => {
        let current = true;
        // A lock may arrive while either read is in flight. A late response
        // must never put the previous names back into the preview.
        function clear() {
            current = false;
            setClasses([]);
            setStudents([]);
            setRegistry(null);
            setInstructor('');
            setError('');
            setPlans(null);
            setPlanError('');
        }

        async function loadAssignments() {
            try {
                const [result, roster] = await Promise.all([
                    fetchResultRegistry(sessionId),
                    loadRostersFromWorkspace({ sessionId, workspace }),
                ]);
                if (!current) return;
                setClasses(assignedClasses(detail));
                setRegistry(result);
                setStudents(roster?.students ?? []);
            } catch {
                if (current)
                    setError('Could not load the current classes, Results registry and private roster.');
            }
        }

        const unsubscribe = workspace.onClear(clear);
        if (!workspace.isLocked) void loadAssignments();
        return () => {
            current = false;
            unsubscribe();
        };
    }, [sessionId, detail, workspace.isLocked, workspace.accountId, workspace.workspace, workspace.onClear]);

    const built = useMemo(() => {
        if (!instructor || !registry || workspace.isLocked) return { pkg: null, error: '' };
        try {
            return { pkg: buildPrivatePackage(sessionId, instructor, classes, students, registry), error: '' };
        } catch (cause) {
            return { pkg: null, error: cause instanceof Error ? cause.message : 'Unable to prepare package.' };
        }
    }, [sessionId, instructor, registry, classes, students, workspace.isLocked]);

    useEffect(() => {
        setPlans(null);
        setPlanError('');
        if (!built.pkg || !registry || workspace.isLocked) return;
        let current = true;
        void loadPrivatePlans(sessionId, instructor, classes, registry)
            .then(value => {
                if (current) setPlans({ instructor, value });
            })
            .catch(() => {
                if (current) setPlanError('Could not load current lesson plans. Try again before sharing.');
            });
        return () => {
            current = false;
        };
    }, [sessionId, instructor, classes, registry, built.pkg, workspace.isLocked]);

    // The preview is the package sent to the tablet. Only combine the
    // selected instructor's roster with plans fetched for that instructor.
    const preview =
        built.pkg && plans?.instructor === instructor && !workspace.isLocked
            ? {
                  ...built.pkg,
                  courses: built.pkg.courses.map(course => ({
                      ...course,
                      lessonPlans: plans.value.get(course.sourceId) ?? [],
                  })),
              }
            : null;
    const previewError = built.error || planError;
    const instructors = [...new Map(classes.map(c => [c.instructorId, c.instructor])).entries()];
    return (
        <main className="mx-auto min-w-0 max-w-5xl space-y-4 p-3 sm:p-6 [overflow-wrap:anywhere]">
            <h2 className="text-2xl font-semibold">Device Exports</h2>
            {workspace.isLocked ? (
                <p>
                    {workspace.state === 'preparing'
                        ? 'Loading roster…'
                        : 'The roster is currently unavailable.'}
                </p>
            ) : (
                <>
                    {error && <p role="alert">{error}</p>}
                    {!registry && <p>Register the current roster in Results before preparing a package.</p>}
                    <label>
                        Instructor{' '}
                        <select
                            className="block min-h-11 w-full rounded-lg border border-control bg-accent px-3 sm:max-w-md"
                            value={instructor}
                            onChange={event => setInstructor(event.target.value)}
                        >
                            <option value="">Choose an instructor</option>
                            {instructors.map(([id, name]) => (
                                <option key={id} value={id}>
                                    {name}
                                </option>
                            ))}
                        </select>
                    </label>
                    {previewError && <p role="alert">{previewError}</p>}
                    {built.pkg && !preview && !previewError && (
                        <p role="status">Loading current lesson plans…</p>
                    )}
                    {preview && (
                        <section aria-label="Tablet package preview">
                            <h3>Fields in this package</h3>
                            <pre
                                tabIndex={0}
                                aria-label="Package contents"
                                className="max-h-[50dvh] overflow-auto whitespace-pre-wrap break-all rounded-card bg-accent p-3 text-sm"
                            >
                                {JSON.stringify(preview, null, 2)}
                            </pre>
                        </section>
                    )}
                    <TabletHandoff
                        key={`${sessionId}:${instructor}`}
                        sessionId={sessionId}
                        pkg={preview}
                        classIds={classes.filter(c => c.instructorId === instructor).map(c => c.id)}
                    />
                </>
            )}
        </main>
    );
}

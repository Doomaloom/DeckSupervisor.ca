import { fetchResultRegistry } from "../../../../lib/api/results/results";
import type { SwimmingSessionDetail } from "../../../../lib/serverApi";
import { loadRostersFromWorkspace } from "../../../../shared/rosters/privateRoster";
import { assignedClasses, buildPrivatePackage } from "./buildPrivatePackage";
import { loadPrivatePlans } from "./loadPrivatePlans";

export const maxExportInstructors = 100;
const concurrentPlanReads = 4;

export async function prepareSupervisorPackages(
    detail: SwimmingSessionDetail,
    workspace: Parameters<typeof loadRostersFromWorkspace>[0]["workspace"],
    signal: AbortSignal,
) {
    const sessionId = detail.session.id;
    const classes = assignedClasses(detail).filter(row => row.instructor.trim());
    const names = new Map(classes.map(row => [row.instructorId, row.instructor.trim()]));
    if (!names.size) return { issue: "unfinished" } as const;
    if (names.size > maxExportInstructors) return { issue: "capacity" } as const;
    const profiles = new Set<string>();
    for (const name of names.values()) {
        if (profiles.has(name)) return { issue: { duplicate: name } } as const;
        profiles.add(name);
    }

    const [registry, roster] = await Promise.all([
        fetchResultRegistry(sessionId),
        loadRostersFromWorkspace({ sessionId, workspace, requireSessionRecord: true }),
    ]);
    signal.throwIfAborted();
    if (!registry || !roster) throw new Error();

    // Keep a stable order for reload comparisons. Each instructor read may
    // itself need several requests for large classes or long sessions.
    const instructors = [...names.keys()].sort();
    const packages = [];
    for (let i = 0; i < instructors.length; i += concurrentPlanReads) {
        signal.throwIfAborted();
        const batch = instructors.slice(i, i + concurrentPlanReads);
        packages.push(...await Promise.all(batch.map(async instructorId => {
            const pkg = buildPrivatePackage(sessionId, instructorId, classes, roster.students, registry);
            const plans = await loadPrivatePlans(sessionId, instructorId, classes, registry, signal);
            const courses = pkg.courses.map(course => ({
                ...course, lessonPlans: plans.get(course.sourceId) ?? [],
            }));
            return { instructorId, package: { ...pkg, courses } };
        })));
    }
    return { packages } as const;
}

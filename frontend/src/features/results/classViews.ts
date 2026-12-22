import type { SessionRecord } from '../../app/hooks/useCurrentSession';
import type * as api from '../../lib/api/results/results';
import { CURRENT_CURRICULUM_VERSION } from '../../workflows/swimming/curriculum/results/translate';
import { courseSourceId, type ExportCourse } from './adapters/deviceExport';
import { WEB_MARKING_ENABLED, currentCardTicks } from './assessment/cardMarking';
import { hasOutcome, outcomeOf } from './assessment/outcomes';
import type { LocalIdentity } from './identity/identity';
import type { ClassView } from './resultsTypes';

export function hasEnrollment(registry: api.ResultRegistry | null, operation: api.ResultOperation) {
    return !!registry?.courses.some(
        course =>
            course.classId === operation.classId &&
            course.swimmers.some(swimmer => swimmer.enrollmentId === operation.enrollmentId),
    );
}

// Private rosters match an enrollment in the authorized registry. Legacy packages
// identify a course by its session and code. Keep the first match in either case.
export function indexCourseInfo(
    identities: LocalIdentity[],
    sessionId: string,
    newMode: boolean,
    registry: api.ResultRegistry | null,
) {
    const bySource = new Map<string, ExportCourse>();
    for (const identity of identities) {
        const sourceId = newMode
            ? registry?.courses.find(course =>
                  course.swimmers.some(swimmer => swimmer.enrollmentId === identity.enrollmentId),
              )?.sourceId
            : courseSourceId(sessionId, identity.course.code);
        if (sourceId && !bySource.has(sourceId)) bySource.set(sourceId, identity.course);
    }
    return bySource;
}

export function buildClassViews(
    registry: api.ResultRegistry | null,
    infoBySource: ReadonlyMap<string, ExportCourse>,
    instructors: SessionRecord['instructors'],
): ClassView[] {
    return (registry?.courses ?? [])
        .map(course => {
            const info = infoBySource.get(course.sourceId),
                code = info?.code ?? course.sourceId.split(':course:').pop() ?? course.sourceId;
            return {
                course,
                info,
                code,
                serviceName: info?.name ?? '',
                title: info ? `${info.name} : ${info.startTime}` : `Class ${code}`,
                instructor:
                    info?.instructor ||
                    instructors.find(instructor => instructor.id === course.instructorId)?.name ||
                    'Unassigned',
            };
        })
        .sort(
            (a, b) =>
                (a.info?.startTime ?? '').localeCompare(b.info?.startTime ?? '') ||
                a.code.localeCompare(b.code),
        );
}

export function markedSwimmerKeys(
    registry: api.ResultRegistry | null,
    records: api.ResultRecord[],
    levelFor: (id: string) => string | undefined,
) {
    const marked = new Set<string>();
    if (!WEB_MARKING_ENABLED || !registry) return marked;
    const byEnrollment = new Map<string, api.ResultRecord[]>();
    for (const record of records) {
        const list = byEnrollment.get(record.enrollmentId);
        if (list) list.push(record);
        else byEnrollment.set(record.enrollmentId, [record]);
    }

    // A completion override counts as a mark because it changes the printed card.
    for (const { classId, swimmers } of registry.courses) {
        for (const { enrollmentId, active } of swimmers) {
            if (active === false) continue;
            const level = levelFor(enrollmentId);
            const swimmerRecords = byEnrollment.get(enrollmentId);
            if (!level || !swimmerRecords) continue;
            const ticks = currentCardTicks(swimmerRecords, level, CURRENT_CURRICULUM_VERSION, {
                classId,
                enrollmentId,
            });
            if (ticks.size > 0 || hasOutcome(outcomeOf(swimmerRecords, enrollmentId))) {
                marked.add(`${classId}:${enrollmentId}`);
            }
        }
    }
    return marked;
}

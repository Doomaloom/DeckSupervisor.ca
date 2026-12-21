import { fetchFreshLessonPlans } from "../../../lib/api/staffing/lessonPlanBatch";
import type { InstructorSession, LessonPlan } from "../../../lib/api/staffing/instructor";
import { lessonPlanGeneration, readLessonPlan } from "../../../lib/cache/lessonPlanCache";

const maxCourses = 16;
const maxWeeks = 16;
const maxSelections = 64;

// Keep a bounded block of the schedule ready for class/week switches. The
// opaque reader token carries no names and changes on any assignment refresh.
export function createEditorReader(session: InstructorSession, classIds: string[]) {
    let reader = Symbol();
    const generation = lessonPlanGeneration();
    const deadline = session.windowEnd ? Date.parse(session.windowEnd) : Infinity;
    return async (sessionId: string, classId: string, week: string) => {
        const courseIndex = classIds.indexOf(classId);
        const weekIndex = session.weeks.indexOf(week);
        const current = reader;
        const check = () => {
            if (sessionId !== session.id || courseIndex < 0 || weekIndex < 0 || current !== reader ||
                generation !== lessonPlanGeneration() || !(Date.now() < deadline)) {
                throw new Error("Your class access changed. Refresh the page before editing.");
            }
        };
        check();
        const start = Math.floor(courseIndex / maxCourses) * maxCourses;
        const ids = classIds.slice(start, start + maxCourses);
        const size = Math.min(maxWeeks, Math.floor(maxSelections / ids.length));
        const first = Math.floor(weekIndex / size) * size;
        const weeks = session.weeks.slice(first, first + size);
        let pending: Promise<Map<string, LessonPlan>> | undefined;
        const load = async (id: string, date: string) => {
            check();
            pending ??= fetchFreshLessonPlans(sessionId, ids.map(class_id => ({ class_id, weeks })))
                .then(({ plans }) => new Map(plans.map(p => [`${p.class_id}:${p.week}`, p])))
                .catch(cause => {
                    // A denial also invalidates previously opened blocks.
                    if (current === reader && (cause?.status === 401 || cause?.status === 403)) reader = Symbol();
                    throw cause;
                });
            const plans = await pending;
            check();
            const plan = plans.get(`${id}:${date}`) ?? null;
            return { plan, revision: plan?.revision ?? 0 };
        };
        return readLessonPlan(sessionId, classId, week, () => load(classId, week), current, () => {
            for (const id of ids) for (const date of weeks) {
                if (id === classId && date === week) continue;
                // The selected entry surfaces a shared failure. Failed neighbours
                // are evicted, and a concurrent save retains its own cache entry.
                void readLessonPlan(sessionId, id, date, () => load(id, date), current).catch(() => {});
            }
        });
    };
}

import { fetchFreshLessonPlans } from "../../../lib/api/staffing/lessonPlanBatch";
import type { InstructorSession, LessonPlan } from "../../../lib/serverApi";
import { lessonPlanGeneration, readLessonPlan } from "../../../lib/cache/lessonPlanCache";

const maxCourses = 16;
const maxWeeks = 16;
const maxFullSeason = 128;
const maxPartialBlock = 64;

function selectionBlock(classIds: string[], weeks: string[], courseIndex: number, weekIndex: number) {
    // Six classes over thirteen weeks need 78 selections. Avoid another request
    // late in the season when a modest increase covers the entire schedule.
    if (classIds.length <= maxCourses && weeks.length <= maxWeeks && classIds.length * weeks.length <= maxFullSeason) {
        return { ids: classIds, dates: weeks };
    }

    // For larger schedules, keep the smaller fixed blocks. Align them to the
    // same boundaries whichever class or week the instructor opens first.
    const firstClass = Math.floor(courseIndex / maxCourses) * maxCourses;
    const ids = classIds.slice(firstClass, firstClass + maxCourses);
    const weekCount = Math.min(maxWeeks, Math.floor(maxPartialBlock / ids.length));
    const firstWeek = Math.floor(weekIndex / weekCount) * weekCount;
    return { ids, dates: weeks.slice(firstWeek, firstWeek + weekCount) };
}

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
        const { ids, dates } = selectionBlock(classIds, session.weeks, courseIndex, weekIndex);
        async function fetchBlock() {
            try {
                const selection = ids.map(class_id => ({ class_id, weeks: dates }));
                const { plans } = await fetchFreshLessonPlans(sessionId, selection);
                return new Map(plans.map(plan => [`${plan.class_id}:${plan.week}`, plan]));
            } catch (cause) {
                // A denial also invalidates previously opened blocks.
                const status = (cause as { status?: number } | null)?.status;
                if (current === reader && (status === 401 || status === 403)) reader = Symbol();
                throw cause;
            }
        }

        let pending: Promise<Map<string, LessonPlan>> | undefined;
        const loadSlot = async (id: string, date: string) => {
            check();
            pending ??= fetchBlock();
            const plans = await pending;
            check();
            const plan = plans.get(`${id}:${date}`) ?? null;
            return { plan, revision: plan?.revision ?? 0 };
        };
        function registerNeighbours() {
            for (const id of ids) for (const date of dates) {
                if (id === classId && date === week) continue;
                // The selected entry surfaces a shared failure. Failed neighbours
                // are evicted, and a concurrent save retains its own cache entry.
                void readLessonPlan(sessionId, id, date, () => loadSlot(id, date), current).catch(() => {});
            }
        }
        return readLessonPlan(sessionId, classId, week, () => loadSlot(classId, week), current, registerNeighbours);
    };
}

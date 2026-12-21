import { request } from "../../http/request";
import { lessonPlanGeneration } from "../../cache/lessonPlanCache";
import type { LessonPlan } from "./instructor";

export type PlanSelection = { class_id: string; weeks: string[] };
type ConfirmedRoster = { class_id: string; revision: number; enrolmentIds: string[] };
type Batch = { plans: LessonPlan[]; rosters: ConfirmedRoster[] };
type Options = { includeRosters?: boolean; instructorId?: string; signal?: AbortSignal };

// Keep both the request and the number of concurrent requests bounded. A
// normal week (or an instructor's whole tablet package) fits in one read.
const maxClasses = 64;
const maxDates = 256;
function* chunks(classes: PlanSelection[]) {
    let group: PlanSelection[] = [];
    let count = 0;
    for (const { class_id, weeks } of classes) {
        for (let i = 0; i < weeks.length;) {
            if (count === maxDates || group.length === maxClasses) {
                yield group;
                group = [];
                count = 0;
            }
            const dates = weeks.slice(i, i + maxDates - count);
            group.push({ class_id, weeks: dates });
            i += dates.length;
            count += dates.length;
        }
    }
    if (group.length) yield group;
}

function validate(result: Batch, session: string, classes: PlanSelection[], includeRosters: boolean) {
    const invalid = () => new Error("Could not verify current lesson plans. Refresh and try again.");
    if (!Array.isArray(result?.plans) || !Array.isArray(result?.rosters)) throw invalid();
    const requested = new Map(classes.map(c => [c.class_id, new Set(c.weeks)]));
    const expectedRosters = new Set<string>();
    for (const plan of result.plans) {
        if (plan?.session_id !== session || !requested.get(plan.class_id)?.delete(plan.week) ||
            !Array.isArray(plan.rows) || !Number.isSafeInteger(plan.revision) || plan.revision! < 1) throw invalid();
        if (includeRosters) expectedRosters.add(plan.class_id);
    }
    for (const roster of result.rosters) {
        if (!expectedRosters.delete(roster?.class_id) || !Number.isSafeInteger(roster.revision) || roster.revision < 0 ||
            !Array.isArray(roster.enrolmentIds) || roster.enrolmentIds.some(id => typeof id !== "string" || !id)) throw invalid();
    }
    if (expectedRosters.size) throw invalid();
}

/** Always re-check authorization and read saved rows from the server. No
 * results or enrolment IDs survive in a shared cache. A split is an explicit
 * server response for a large payload. A failed request is never retried. */
export async function fetchFreshLessonPlans(session: string, classes: PlanSelection[], options: Options = {}): Promise<Batch> {
    const { includeRosters = false, instructorId, signal } = options;
    const owner = lessonPlanGeneration();
    const result: Batch = { plans: [], rosters: [] };
    const check = () => {
        signal?.throwIfAborted();
        if (lessonPlanGeneration() !== owner) throw new Error("The signed-in account changed.");
    };
    async function read(group: PlanSelection[]): Promise<void> {
        check();
        const page = await request<Batch | { split: true }>(
            `/api/instructor/sessions/${encodeURIComponent(session)}/plans/read`,
            {
                method: "POST",
                body: { classes: group, include_rosters: includeRosters, instructor_id: instructorId },
                signal,
            },
        );
        check();
        if (page && "split" in page) {
            if (page.split !== true) throw new Error("Invalid lesson plan response.");
            if (group.length > 1) {
                const middle = Math.floor(group.length / 2);
                await read(group.slice(0, middle));
                await read(group.slice(middle));
            } else {
                const { class_id, weeks } = group[0];
                const middle = Math.floor(weeks.length / 2);
                if (!middle) throw new Error("The lesson plan is too large to load.");
                await read([{ class_id, weeks: weeks.slice(0, middle) }]);
                await read([{ class_id, weeks: weeks.slice(middle) }]);
            }
            return;
        }
        validate(page, session, group, includeRosters);
        result.plans.push(...page.plans);
        result.rosters.push(...page.rosters);
    }
    for (const group of chunks(classes)) await read(group);
    return result;
}

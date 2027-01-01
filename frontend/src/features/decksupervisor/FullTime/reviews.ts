import type { ManagedClass, ManagedSession } from "../../../lib/api/sessions/managedReviews";
import { formatSessionTimeRange } from "../../../shared/session/sessionLabels";
import { getWeekdayLabel } from "../session-management/utils/swimmingSessions";

export type ReviewClass = ManagedClass & {
    count: number | null;
    teacher: string;
    instructorId: string | null;
    time: string;
};

export type ReviewSession = Omit<ManagedSession, "classes"> & {
    pool: string;
    name: string;
    day: string;
    period: string;
    time: string;
    term: string;
    classes: ReviewClass[];
};

export function reviewSession(session: ManagedSession): ReviewSession {
    const staff = new Map(session.instructors.map(person => [person.id, person]));
    // Unassigned and conflicting placements must never count towards a teacher.
    const placements = new Map<string, string | undefined>();
    for (const placement of session.assignments ?? []) {
        for (const id of placement.classIds) {
            placements.set(id, placements.has(id) ? undefined : placement.instructorId);
        }
    }
    return {
        ...session,
        pool: session.centre_name,
        day: getWeekdayLabel(session.weekday),
        name: session.supervisor?.trim() || "Supervisor unavailable",
        period: Number(session.start_time.split(":")[0]) < 12 ? "AM" : "PM",
        time: formatSessionTimeRange(session.start_time.slice(0, 5), session.end_time.slice(0, 5)),
        term: [session.season, session.year].filter(Boolean).join(" ") || "No term",
        classes: session.classes.map(course => {
            const placement = session.assignments ? placements.get(course.id) : course.session_instructor_id;
            const instructor = placement ? staff.get(placement) : undefined;
            return {
                ...course,
                time: formatSessionTimeRange(course.start_time.slice(0, 5), course.end_time.slice(0, 5)),
                teacher: instructor?.display_name.trim() || "Unassigned",
                instructorId: instructor?.id ?? null,
                count: course.levels === null ? null : Object.values(course.levels).reduce((n, v) => n + v, 0),
            };
        }),
    };
}

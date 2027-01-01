import { canonicalName } from "../../../shared/csv/importSelection";
import { normalizeEventId } from "../../../shared/csv/localRosterCsv";
import type { SchematicAssignment } from "../../../lib/serverApi";
import type { ManagedClass, ManagedSession } from "../../../lib/api/sessions/managedReviews";
import { formatSessionTimeRange } from "../../../shared/session/sessionLabels";
import { getWeekdayLabel } from "../session-management/utils/swimmingSessions";

export type ReviewClass = ManagedClass & {
    csvAmbiguous?: boolean;
    count: number | null;
    teacher: string;
    instructorId: string | null;
    time: string;
};

export type ReviewSession = Omit<ManagedSession, "classes" | "assignments"> & {
    assignments: SchematicAssignment[] | null;
    changed?: boolean;
    pool: string;
    name: string;
    day: string;
    period: string;
    time: string;
    term: string;
    classes: ReviewClass[];
};

export function instructorLabel(instructor?: ManagedSession["instructors"][number]) {
    return instructor?.display_name.trim() || (instructor?.account_id ? "Linked instructor" : "Unassigned");
}

export function reviewSession(session: ManagedSession): ReviewSession {
    const staff = new Map(session.instructors.map(person => [person.id, person]));
    const assignments = session.assignments?.map(({ instructorId, classIds = [], lane = 0, order = 0 }) =>
        ({ instructorId, classIds, lane, order })) ?? null;
    // Unassigned and conflicting placements must never count towards a teacher.
    const placements = new Map<string, string | undefined>();
    for (const placement of assignments ?? []) {
        for (const id of placement.classIds) {
            placements.set(id, placements.has(id) ? undefined : placement.instructorId);
        }
    }
    return {
        ...session,
        assignments,
        pool: session.centre_name,
        day: getWeekdayLabel(session.weekday),
        name: session.supervisor?.trim() || "Supervisor unavailable",
        period: Number(session.start_time.split(":")[0]) < 12 ? "AM" : "PM",
        time: formatSessionTimeRange(session.start_time.slice(0, 5), session.end_time.slice(0, 5)),
        term: [session.season, session.year].filter(Boolean).join(" ") || "No term",
        classes: session.classes.map(course => {
            const placement = assignments ? placements.get(course.id) : course.session_instructor_id;
            const instructor = placement ? staff.get(placement) : undefined;
            return {
                ...course,
                time: formatSessionTimeRange(course.start_time.slice(0, 5), course.end_time.slice(0, 5)),
                teacher: instructorLabel(instructor),
                instructorId: instructor?.id ?? null,
                count: course.levels === null ? null : Object.values(course.levels).reduce((n, v) => n + v, 0),
            };
        }),
    };
}

// Detect ambiguous CSV identities before filters can hide a competing session.
export function reviewSessions(sessions: ManagedSession[], previous?: ReviewSession[]) {
    const rows = sessions.map(reviewSession);
    const byId = new Map(previous?.map(row => [row.id, row]));
    const supervisors = new Map<string, Set<string>>();
    for (const row of rows) {
        const key = canonicalName(row.name);
        const ids = supervisors.get(key) ?? new Set<string>();
        ids.add(row.supervisor_key ?? row.id);
        supervisors.set(key, ids);
    }
    const matches = new Map<string, { course: ReviewClass; row: ReviewSession }[]>();
    for (const row of rows) {
        const labels = supervisors.get(canonicalName(row.name))!;
        if (labels.size > 1) {
            const index = [...labels].sort().indexOf(row.supervisor_key ?? row.id);
            row.name += " (" + (index + 1) + ")";
        }
        const last = byId.get(row.id);
        if (last) row.changed = bookingSummary(row) !== bookingSummary(last);
        for (const course of row.classes) {
            const key = JSON.stringify([canonicalName(row.pool), row.weekday, course.time, normalizeEventId(course.code)]);
            const group = matches.get(key) ?? [];
            for (const other of group) {
                if (other.row.start_date <= row.end_date && row.start_date <= other.row.end_date) {
                    course.csvAmbiguous = other.course.csvAmbiguous = true;
                }
            }
            group.push({ course, row });
            matches.set(key, group);
        }
    }
    return rows;
}

// The snapshot orders classes by time, event code and id. JSONB also orders level keys.
function bookingSummary(row: ReviewSession) {
    return JSON.stringify(row.classes.map(c => [c.id, c.instructorId, c.levels]));
}

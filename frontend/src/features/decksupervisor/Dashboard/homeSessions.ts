import type { InstructorSession, SwimmingCentre, SwimmingSession } from "../../../lib/serverApi";
import { getSessionRole } from "../../../shared/session/sessionAccess";
import { SESSION_DAY_ORDER } from "../../../shared/session/sessionDays";
import { formatSessionTermLabel, formatSessionTimeRange, getDayLabel } from "../../../shared/session/sessionLabels";
import { formatAccessBadge, normalizeTimeInput } from "../session-management/utils/swimmingSessions";

export type Library = { sessions: SwimmingSession[]; centres: SwimmingCentre[] };
export type HomeSession = {
    id: string;
    role: "Supervisor" | "Instructor" | "Oversight";
    archived: boolean;
    day: string;
    title: string;
    pool: string;
    hours: string;
    dates: string;
    access: string;
    end: number;
};

const toronto = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
});

// Database dates and times are local to the pool. Resolve Toronto's UTC
// offset on the lesson date, including sessions spanning a DST change.
function lessonEnd(row: SwimmingSession | InstructorSession, day: string, time: string | null | undefined): number {
    const final = Date.parse(row.finalLessonEnd ?? "");
    if (Number.isFinite(final)) return final;
    const date = row.end_date;
    if (!date) return Infinity;
    const seconds = time?.split(":")[2]?.slice(0, 2) || "00";
    const clock = time ? normalizeTimeInput(time) + ":" + seconds : "24:00:00";
    const local = Date.parse(date + "T" + clock + "Z");
    if (!Number.isFinite(local)) return Infinity;
    // A term can end on a different weekday than its final lesson.
    const weekday = SESSION_DAY_ORDER.findIndex(code => code === day);
    const termDay = new Date(date + "T00:00:00Z").getUTCDay();
    const daysBack = weekday >= 0 && weekday < 7 ? (termDay + 6 - weekday) % 7 : 0;
    const lesson = local - daysBack * 86_400_000;
    let utc = lesson;
    for (let i = 0; i < 2; i++) {
        const parts = Object.fromEntries(toronto.formatToParts(utc).map(({ type, value }) => [type, Number(value)]));
        utc += lesson - Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    }
    return utc;
}

function sessionCard(row: SwimmingSession | InstructorSession, pool: string, role: HomeSession["role"], access: string) {
    const day = "weekday" in row ? SESSION_DAY_ORDER[row.weekday - 1] :
        SESSION_DAY_ORDER.find(code => row.session_day === code || row.session_day === getDayLabel(code));
    const term = "weekday" in row ? formatSessionTermLabel(row.season, row.year, row.start_date)
        : formatSessionTermLabel(row.session_season, row.session_year, row.start_date);
    const start = "weekday" in row ? row.start_time : row.session_start_time24;
    const end = "weekday" in row ? row.end_time : row.session_end_time24;
    return {
        id: row.id, role, pool, access, day: day ?? "",
        title: [getDayLabel(day), term].filter(Boolean).join(" · ") || "Session",
        hours: formatSessionTimeRange(normalizeTimeInput(start), normalizeTimeInput(end)),
        dates: [row.start_date, row.end_date].filter(Boolean).join(" – "),
        archived: "archived_at" in row && Boolean(row.archived_at),
        end: lessonEnd(row, day ?? "", end),
    };
}

export function homeSessions(library: Library | undefined, assignments: InstructorSession[] | undefined, now: number) {
    const cards = new Map<string, HomeSession>();
    const centres = new Map(library?.centres.map(row => [row.id, row.name]));
    for (const row of assignments ?? []) {
        if (row.windowEnd && !(Date.parse(row.windowEnd) > now)) continue;
        cards.set(row.id, sessionCard(row, row.location || "No location set", "Instructor", row.windowEnd ? "Covering" : "Linked"));
    }
    for (const row of library?.sessions ?? []) {
        const role = getSessionRole(row, now);
        // The assignment feed is the authority for the instructor's actual classes.
        if (!role || role === "Instructor" || (role === "Oversight" && cards.has(row.id))) continue;
        const pool = row.centre_name || centres.get(row.centre_id) || row.centre_id;
        const badge = role === "Oversight" ? "Management access"
            : formatAccessBadge(row.access === "responsible" ? "responsible" : "covering");
        cards.set(row.id, sessionCard(row, [pool, row.team_name].filter(Boolean).join(" · "), role, badge));
    }
    return [...cards.values()];
}

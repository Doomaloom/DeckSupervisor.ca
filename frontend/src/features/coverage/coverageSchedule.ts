import type { InstructorSession, MyCoverageResponse, SwimmingSession } from "../../lib/serverApi";
import { sessionLabel } from "../../shared/session/instructorSessionLabels";
import { formatSessionTermLabel } from "../../shared/session/sessionLabels";

export type SessionOption = {
    id: string;
    label: string;
    canManage: boolean;
    windowEnd?: string | null;
};

export type DutyOfferDraft = {
    substituteAccountId: string;
    meetingIds: string[];
    replacesId: string;
};

export function isConflictError(error: unknown): boolean {
    if (typeof error === "object" && error !== null) {
        const status = (error as { status?: unknown }).status;
        if (status === 409) return true;
    }
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /\b409\b|stale|version|conflict/i.test(message);
}

export function formatErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof Error && error.message.trim()) {
        return error.message;
    }
    return fallback;
}

export function formatRoleLabel(role?: string | null): string {
    if (role === "supervisor") return "Supervisor";
    if (role === "instructor") return "Instructor";
    return "Duty";
}

export function parseShiftDates(raw: string): string[] {
    return raw
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean);
}

function formatSessionOptionLabel(session: SwimmingSession): string {
    const term = formatSessionTermLabel(
        session.season,
        session.year,
        session.start_date,
    );
    const centre = session.centre_name || session.centre_id;
    return [centre, term, `${session.start_time}–${session.end_time}`]
        .filter(Boolean)
        .join(" · ");
}

// Someone may teach and supervise the same session. Show it once with the
// supervisor controls and recheck access as soon as either role expires.
export function coverageSessionOptions(
    supervised: SwimmingSession[],
    taught: InstructorSession[],
    now = Date.now(),
) {
    const options = new Map<string, SessionOption>();
    for (const session of supervised) {
        const { id, windowEnd } = session;
        if (session.archived_at || (windowEnd && now >= Date.parse(windowEnd))) continue;
        options.set(id, {
            id,
            label: formatSessionOptionLabel(session),
            canManage: session.access === "responsible" || session.access === "oversight",
            windowEnd,
        });
    }
    for (const session of taught) {
        const { id, windowEnd } = session;
        if (windowEnd && now >= Date.parse(windowEnd)) continue;
        const existing = options.get(id);
        if (existing) {
            if (windowEnd && (!existing.windowEnd || Date.parse(windowEnd) < Date.parse(existing.windowEnd))) {
                existing.windowEnd = windowEnd;
            }
            continue;
        }
        options.set(id, {
            id,
            label: [session.location, sessionLabel(session)].filter(Boolean).join(" · "),
            canManage: false,
            windowEnd,
        });
    }
    return options;
}

export function nextCoverageChange(sessions: SessionOption[], mine: MyCoverageResponse | undefined, now: number) {
    // Math.min returns Infinity when nothing is pending, so no timer is needed.
    function earliest(dates: (string | null | undefined)[]) {
        return Math.min(...dates.map(value => Date.parse(value ?? "")).filter(time => time > now));
    }

    const accessChangesAt = earliest([
        ...sessions.map(session => session.windowEnd),
        ...(mine?.active.flatMap(item => [item.access_start, item.access_end]) ?? []),
    ]);
    const requestsChangeAt = earliest([
        ...(mine?.offers.map(offer => offer.expires_at) ?? []),
        ...(mine?.active.map(item => item.shift_starts_at) ?? []),
        ...(mine?.arranged.map(item => item.shift_starts_at) ?? []),
    ]);
    return { accessChangesAt, next: Math.min(accessChangesAt, requestsChangeAt) };
}

import type { AccountCapabilities } from "../../../../lib/serverApi";

// Account and profile updates can arrive on different renders. Wait for the same
// identity before mounting a page that reads the account's sessions.
export function hasSessionCapabilities(
    userId: string,
    profileId: string | undefined,
    capabilities?: AccountCapabilities,
): capabilities is AccountCapabilities {
    return !!userId && profileId === userId && capabilities?.accountId === userId &&
        Array.isArray(capabilities.roles) && Array.isArray(capabilities.designations);
}

export const WEEKDAY_OPTIONS = [
    { value: 1, label: "Monday" },
    { value: 2, label: "Tuesday" },
    { value: 3, label: "Wednesday" },
    { value: 4, label: "Thursday" },
    { value: 5, label: "Friday" },
    { value: 6, label: "Saturday" },
    { value: 7, label: "Sunday" },
] as const;

/** Maps ISO weekday 1..7 (Monday..Sunday) to its display label. */
export function getWeekdayLabel(weekday: number | null | undefined): string {
    if (!weekday) return "";
    return WEEKDAY_OPTIONS.find((item) => item.value === weekday)?.label ??
        `Day ${weekday}`;
}

/** Normalizes HH:MM:SS database time strings to HH:MM for time inputs and display. */
export function normalizeTimeInput(value: string | null | undefined): string {
    const trimmed = (value ?? "").trim();
    if (!trimmed) return "";
    const parts = trimmed.split(":");
    if (parts.length >= 2) {
        return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}`;
    }
    return trimmed;
}

const ACCESS_MODE_LABELS: Record<string, string> = {
    responsible: "Responsible",
    oversight: "Oversight",
    linked: "Linked",
    covering: "Covering",
};

/** Maps a session access mode to its user-facing badge label. */
export function formatAccessBadge(mode: string | null | undefined): string {
    const normalized = (mode ?? "").trim().toLowerCase();
    if (!normalized) return "Accessible";
    return ACCESS_MODE_LABELS[normalized] ??
        normalized.slice(0, 1).toUpperCase() + normalized.slice(1);
}

/** Detects 409 conflict / stale-revision failures from request errors. */
export function isConflictError(error: unknown): boolean {
    if (typeof error === "object" && error !== null) {
        const status = (error as { status?: unknown }).status;
        if (status === 409) return true;
    }
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /\b409\b|stale|revision/i.test(message);
}

import type { StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import { formatSessionDisplayName, formatSessionTermLabel, getYearFromDate } from "../../../../shared/session/sessionLabels";
import { getEffectiveSourceLocations } from "../../../../shared/session/sourceLocations";
import { SESSION_SEASON_OPTIONS } from "../types";

type SessionListGroup = {
    key: string;
    label: string;
    year: number | null;
    seasonRank: number;
    items: StoredSessionEntry[];
};

function getSessionTermParts(session: StoredSessionEntry) {
    const season = session.sessionSeason?.trim().toLowerCase() ?? "";
    const year = session.sessionYear ?? getYearFromDate(session.startDate);
    if (!season || !year) {
        return { key: "other-sessions", label: "Other Sessions", year: null, seasonRank: -1 };
    }
    return {
        key: `${season}-${year}`,
        label: formatSessionTermLabel(season, year, session.startDate),
        year,
        seasonRank: SESSION_SEASON_OPTIONS.findIndex((s) => s.toLowerCase() === season),
    };
}

export function groupSessionsByTerm(sessions: StoredSessionEntry[]) {
    const groups = new Map<string, SessionListGroup>();
    for (const session of sessions) {
        const term = getSessionTermParts(session);
        const group = groups.get(term.key);
        if (group) group.items.push(session);
        else groups.set(term.key, { ...term, items: [session] });
    }

    for (const group of groups.values()) {
        group.items.sort((a, b) => (Date.parse(b.startDate) || 0) - (Date.parse(a.startDate) || 0));
    }
    return [...groups.values()].sort((a, b) =>
        (b.year ?? -1) - (a.year ?? -1) ||
        b.seasonRank - a.seasonRank ||
        a.label.localeCompare(b.label)
    );
}

export function getSessionListDisplayMeta(session: StoredSessionEntry) {
    return {
        title: formatSessionDisplayName(session),
        startDate: session.startDate || "Start date",
        endDate: session.endDate || "End date",
        instructorCount: session.instructors.length,
        location: session.location ?? "",
        sourceLocations: getEffectiveSourceLocations({
            location: session.location,
            source_locations: session.sourceLocations,
        }),
        rosterFileName: session.rosterFileName ?? "",
    };
}

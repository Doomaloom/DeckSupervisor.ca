import { loadSessions, saveSessions, type StoredSessionEntry } from "../../lib/storage/sessionStorage";
import { normalizeSessionLocations } from "../../shared/session/sourceLocations";
import type { CsvMatchedSession, CsvSessionCandidate } from "../../types/app";

type CsvSessionRecord = NonNullable<CsvMatchedSession["session"]>;

export function createLocalId() {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
        return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export const createGuestSessionFromCandidate = (
    candidate: CsvSessionCandidate,
    fileName: string,
): CsvSessionRecord => {
    const id = createLocalId();
    const nextSession: StoredSessionEntry = {
        id,
        sessionDay: candidate.dayOfWeek,
        sessionSeason: candidate.sessionSeason,
        sessionYear: candidate.sessionYear || null,
        startDate: candidate.startDate || "",
        endDate: candidate.endDate || "",
        sessionStartTime24: candidate.sessionStartTime24 || null,
        sessionEndTime24: candidate.sessionEndTime24 || null,
        location: candidate.location || null,
        sourceLocations: normalizeSessionLocations(candidate.rawLocations),
        instructors: [],
        rosterFileName: fileName,
    };
    const sessions = loadSessions();
    sessions.push(nextSession);
    saveSessions(sessions);
    return {
        id,
        team_id: null,
        created_by: "",
        session_day: nextSession.sessionDay,
        session_season: nextSession.sessionSeason,
        session_year: nextSession.sessionYear ?? null,
        start_date: nextSession.startDate || null,
        end_date: nextSession.endDate || null,
        location: nextSession.location ?? null,
        source_locations: nextSession.sourceLocations ?? [],
        session_start_time24: nextSession.sessionStartTime24 ?? null,
        session_end_time24: nextSession.sessionEndTime24 ?? null,
        instructors: [],
    };
};

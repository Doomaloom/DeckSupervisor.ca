import { sessionsApi, type MatchedSessionSummary, type SwimmingCentre } from "../../lib/serverApi";
import type { CsvSessionCandidate } from "../../types/app";
import { matchLocalCsvToSessions, normalizeEventId } from "./csvUtils";

export const canonicalName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export function resolveCentre(candidate: CsvSessionCandidate, centres: SwimmingCentre[]) {
    const location = canonicalName(candidate.location);
    const exact = centres.filter(c => location && canonicalName(c.name) === location);
    if (exact.length > 1) throw new Error("Multiple centres have the same name. Check the export before importing.");
    return exact[0]?.id ?? "";
}

export function weekday(day: string) {
    const index = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].indexOf(day);
    if (index === -1) throw new Error("Use a CSV for a single weekday to create a session.");
    return index + 1;
}

export function validateCalendar(start: string, end: string, day: number) {
    const first = Date.parse(start + "T00:00:00Z");
    const last = Date.parse(end + "T00:00:00Z");
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first ||
        new Date(first).toISOString().slice(0, 10) !== start || new Date(last).toISOString().slice(0, 10) !== end) {
        throw new Error("Export a CSV with valid session start and end dates.");
    }
    const offset = (day - new Date(first).getUTCDay() + 7) % 7;
    const count = Math.floor(((last - first) / 86400000 - offset) / 7) + 1;
    if (count < 1 || count > 120) throw new Error("The session must contain between 1 and 120 lesson dates.");
}

export function knownCentres(centres: SwimmingCentre[], sessions: MatchedSessionSummary[]) {
    const directory = new Map(centres.map(c => [c.id, c]));
    for (const row of sessions) {
        if (row.centre_name && !directory.has(row.centre_id)) {
            directory.set(row.centre_id, { id: row.centre_id, name: row.centre_name });
        }
    }
    return [...directory.values()];
}

// /mine includes sessions that /match does not, notably instructor links.
// A centre alias is only safe to offer after comparing the class codes of
// every otherwise compatible session.
export async function loadMissingSchedules(
    candidates: CsvSessionCandidate[], rows: MatchedSessionSummary[], isCurrent: () => boolean,
) {
    const sessions: MatchedSessionSummary[] = [];
    for (const row of rows) {
        if (row.archived_at) continue;
        const schedule = { ...row, centre_name: "", start_time: "", end_time: "" };
        if (row.classes || !matchLocalCsvToSessions(candidates, [schedule]).some(c => c.matchedSession)) {
            sessions.push(row);
            continue;
        }
        if (!isCurrent()) throw new Error("Import cancelled.");
        const detail = await sessionsApi.current(row.id);
        const classes = detail.classes.flatMap(cls => cls.id ? [{ ...cls, id: cls.id }] : []);
        sessions.push({ ...row, classes });
    }
    return sessions;
}

// Match the centre by ID before comparing the schedule. A facility alias
// needs both exact dates and a continuing class, then human confirmation.
export function matchImportBlocks(
    candidates: CsvSessionCandidate[], sessions: MatchedSessionSummary[], centres: SwimmingCentre[],
    { allowAliases = true } = {},
) {
    const directory = knownCentres(centres, sessions);
    return candidates.map(candidate => {
        const centreId = resolveCentre(candidate, directory);
        const codes = new Set(candidate.courseCodes.map(normalizeEventId));
        const eligible = sessions.filter(row => centreId ? row.centre_id === centreId :
            (allowAliases || !candidate.location.trim()) && candidate.startDate && candidate.endDate && candidate.startDate === row.start_date &&
            candidate.endDate === row.end_date && row.classes?.some(cls =>
                cls.active !== false && codes.has(normalizeEventId(cls.code))));
        const [match] = matchLocalCsvToSessions([{ ...candidate, location: "" }], eligible);
        return { ...candidate, matchedSession: match.matchedSession };
    });
}

export function validateSelection(
    candidate: CsvSessionCandidate, session: MatchedSessionSummary, centres: SwimmingCentre[],
) {
    if (candidate.startDate !== session.start_date || candidate.endDate !== session.end_date ||
        weekday(candidate.dayOfWeek) !== session.weekday) {
        throw new Error("The CSV dates or weekday differ from the selected session. Export this session again.");
    }
    if (candidate.sessionStartTime24 < session.start_time.slice(0, 5) ||
        candidate.sessionEndTime24 > session.end_time.slice(0, 5)) {
        throw new Error("The CSV extends outside the session hours. Check the schedule before importing.");
    }
    const name = centres.find(c => c.id === session.centre_id)?.name || session.centre_name;
    if (!name || !session.centre_id) throw new Error("The session centre could not be verified. Reload the schedule.");
    // A newly created schedule or an interrupted first import has no class
    // codes yet. Require the exact canonical centre and complete time range.
    if (!session.classes?.length &&
        canonicalName(candidate.location) === canonicalName(name) &&
        candidate.sessionStartTime24 === session.start_time.slice(0, 5) &&
        candidate.sessionEndTime24 === session.end_time.slice(0, 5)) return;
    const matched = matchImportBlocks([candidate], [session], centres)[0];
    if (matched.matchedSession?.id !== session.id) throw new Error("This CSV does not match the selected session’s centre or classes.");
    if (canonicalName(candidate.location) !== canonicalName(name) && !window.confirm(
        `The CSV lists ${candidate.location || "no facility"}. The dates and class codes match ${name}. Import this block into ${name}?`,
    )) throw new Error("Centre not confirmed. Check the export and try again.");
}

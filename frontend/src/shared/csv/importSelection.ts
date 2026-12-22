import { sessionMatchApi, type CsvSchedule, type ImportBlock, type SwimmingCentre } from "../../lib/serverApi";
import type { CsvSessionCandidate } from "../../types/app";
import { matchLocalCsvToSessions, normalizeEventId } from "./csvUtils";

export const canonicalName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export function resolveCentre(candidate: CsvSessionCandidate, centres: SwimmingCentre[]) {
    const location = canonicalName(candidate.location);
    const exact = centres.filter(c => location && canonicalName(c.name) === location);
    if (exact.length > 1) throw new Error("Multiple centres have the same name. Check the export before importing.");
    return exact[0]?.id ?? "";
}

const days = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MAX_IMPORT_BLOCKS = 200;

export function weekday(day: string) {
    const index = days.indexOf(day);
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

export function knownCentres(centres: SwimmingCentre[], sessions: CsvSchedule[]) {
    const directory = new Map(centres.map(c => [c.id, c]));
    for (const row of sessions) {
        if (row.centre_name && !directory.has(row.centre_id)) {
            directory.set(row.centre_id, { id: row.centre_id, name: row.centre_name });
        }
    }
    return [...directory.values()];
}

function scheduleQuery(candidates: CsvSessionCandidate[]): ImportBlock[] {
    const ranges = new Map<string, ImportBlock>();
    for (const candidate of candidates) {
        const block = {
            // Non-weekly labels can occur alongside weekly sessions in one export.
            // Leave them to the local matcher. Creation still requires one weekday.
            weekday: days.indexOf(candidate.dayOfWeek.trim()) + 1 || undefined,
            start_date: candidate.startDate || undefined,
            end_date: candidate.endDate || undefined,
        };
        ranges.set(JSON.stringify(block), block);
    }
    const blocks = [...ranges.values()];
    if (blocks.length <= MAX_IMPORT_BLOCKS) return blocks;
    // Widen the search for a large file so the server limit never drops a possible match.
    const weekdays = new Set(blocks.map(block => block.weekday));
    return [...weekdays].map(weekday => ({ weekday }));
}

// Only date ranges and weekdays from the CSV leave the browser. An upload
// for a selected session can also request that session's detail by ID.
// Facility aliases and competing class codes are always resolved locally.
export async function importSchedules(
    candidates: CsvSessionCandidate[], isCurrent: () => boolean, signal?: AbortSignal, targetId?: string,
) {
    if (!isCurrent()) throw new Error("Import cancelled.");
    if (!candidates.length) throw new Error("No session candidates were found in this CSV.");
    const query = scheduleQuery(candidates);
    const result = targetId
        ? await sessionMatchApi.options(query, signal, targetId)
        : await sessionMatchApi.options(query, signal);
    if (!isCurrent()) throw new Error("Import cancelled.");
    if (result.sessions.some(row => !Array.isArray(row.classes))) {
        throw new Error("Session information is incomplete. Reopen the CSV and try again.");
    }
    // Ignore unsolicited detail on general uploads. Older servers omit it,
    // in which case prepareSessionImport will read the selected session.
    const target = targetId ? result.target : undefined;
    if (target !== undefined && (target?.session?.id !== targetId || !target.access?.mode ||
        !Array.isArray(target.classes) || !Array.isArray(target.instructors) ||
        target.classes.some(row => row.session_id && row.session_id !== targetId) ||
        target.instructors.some(row => row.session_id && row.session_id !== targetId))) {
        throw new Error("The selected session changed. Reopen the CSV and try again.");
    }
    const directory = new Map((result.known_centres ?? []).map(c => [c.id, c]));
    for (const centre of result.centres) directory.set(centre.id, centre);
    return {
        ...(target && { target }),
        sessions: result.sessions,
        centres: knownCentres([...directory.values()], result.sessions),
        managedCentres: result.centres,
        supportsInitialSchedule: result.initial_schedule === true,
    };
}

function sessionsAtFacility(
    candidate: CsvSessionCandidate, sessions: CsvSchedule[], directory: SwimmingCentre[], allowAliases: boolean,
) {
    const centreId = resolveCentre(candidate, directory);
    if (centreId) return sessions.filter(session => session.centre_id === centreId);
    if (candidate.location.trim() && !allowAliases) return [];

    // A missing name or facility alias needs both exact dates and a continuing
    // class. The uploader must still confirm the centre before importing.
    const { startDate, endDate } = candidate;
    if (!startDate || !endDate) return [];
    const codes = new Set(candidate.courseCodes.map(normalizeEventId));
    return sessions.filter(session =>
        session.start_date === startDate && session.end_date === endDate &&
        session.classes?.some(cls => cls.active !== false && codes.has(normalizeEventId(cls.code))),
    );
}

export function matchImportBlocks(
    candidates: CsvSessionCandidate[], sessions: CsvSchedule[], centres: SwimmingCentre[],
    { allowAliases = true } = {},
) {
    const directory = knownCentres(centres, sessions);
    return candidates.map(candidate => {
        const eligible = sessionsAtFacility(candidate, sessions, directory, allowAliases);
        // Facility identity is settled. Comparing raw names again would reject aliases.
        const [match] = matchLocalCsvToSessions([{ ...candidate, location: "" }], eligible);
        return { ...candidate, matchedSession: match.matchedSession };
    });
}

export function validateSelection(
    candidate: CsvSessionCandidate, session: CsvSchedule, centres: SwimmingCentre[],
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
    const sameFacility = canonicalName(candidate.location) === canonicalName(name);
    // A newly created schedule or an interrupted first import has no class
    // codes yet. Require the exact canonical centre and complete time range.
    if (!session.classes?.length && sameFacility &&
        candidate.sessionStartTime24 === session.start_time.slice(0, 5) &&
        candidate.sessionEndTime24 === session.end_time.slice(0, 5)) return;
    const matched = matchImportBlocks([candidate], [session], centres)[0];
    if (matched.matchedSession?.id !== session.id) throw new Error("This CSV does not match the selected session’s centre or classes.");
    if (!sameFacility && !window.confirm(
        `The CSV lists ${candidate.location || "no facility"}. The dates and class codes match ${name}. Import this block into ${name}?`,
    )) throw new Error("Centre not confirmed. Check the export and try again.");
}

import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import { sessionsApi, type SwimmingCentre } from "../../lib/serverApi";
import { getSessionRole } from "../../shared/session/sessionAccess";
import { normalizeEventId } from "../../shared/csv/csvUtils";
import { canonicalName, importSchedules, matchImportBlocks, resolveCentre, validateCalendar, weekday } from "../../shared/csv/importSelection";
import type { CsvSessionCandidate } from "../../types/app";
import { isTransportFailure } from "../../lib/http/request";

// A phone may briefly lose its connection while the file picker is open.
// Only retry read-only checks, including the final check before creation.
export async function inspectSwimmingSessions(candidates: CsvSessionCandidate[], isCurrent: () => boolean, signal?: AbortSignal) {
    try {
        return await readSwimmingSessions(candidates, isCurrent, signal);
    } catch (error) {
        if (!isTransportFailure(error) || signal?.aborted || !isCurrent()) throw error;
        await new Promise(resolve => setTimeout(resolve, 350));
        if (signal?.aborted || !isCurrent()) throw error;
        return readSwimmingSessions(candidates, isCurrent, signal);
    }
}

async function readSwimmingSessions(candidates: CsvSessionCandidate[], isCurrent: () => boolean, signal?: AbortSignal) {
    const result = await importSchedules(candidates, isCurrent, signal);
    const teaching = new Set(result.sessions.filter(row => getSessionRole(row) === "Instructor").map(row => row.id));
    return { ...result, teaching };
}

export async function openSwimmingSession(
    candidate: CsvSessionCandidate, centres: SwimmingCentre[],
    isCurrent: () => boolean, signal?: AbortSignal,
) {
    const facility = candidate.location.trim();
    if (!facility) throw new Error("Export the roster with a Facility or Location value for this session.");
    const previewId = resolveCentre(candidate, centres);
    const day = weekday(candidate.dayOfWeek);
    validateCalendar(candidate.startDate, candidate.endDate, day);
    // Re-check access and possible retries after a lost creation response.
    const latest = await inspectSwimmingSessions([candidate], isCurrent, signal);
    const centreId = resolveCentre(candidate, latest.managedCentres);
    const directory = latest.centres;
    const knownId = resolveCentre(candidate, directory);
    if (previewId && previewId !== knownId) {
        throw new Error("Centre access changed. Reopen the CSV and try again.");
    }
    const sessions = latest.sessions;
    const sameCentre = sessions.filter(s => s.centre_id === knownId);
    const [resolved] = matchImportBlocks([candidate], sessions, directory, { allowAliases: false });
    if (resolved.matchedSession) return { session: sessions.find(s => s.id === resolved.matchedSession!.id)!, created: false };
    const codes = new Set(candidate.courseCodes.map(normalizeEventId));
    if (sameCentre.some(s => s.weekday === day && s.start_date <= candidate.endDate &&
        s.end_date >= candidate.startDate && (s.classes?.some(c => codes.has(normalizeEventId(c.code))) ||
            (s.start_time.slice(0, 5) < candidate.sessionEndTime24 && s.end_time.slice(0, 5) > candidate.sessionStartTime24)))) {
        throw new Error("This schedule overlaps another session. Check its dates, times and class codes before importing.");
    }
    if (!isCurrent()) throw new Error("Import cancelled.");
    const result = await sessionsApi.create({
        csv: true,
        program_id: SWIMMING,
        ...(centreId ? { centre_id: centreId } : { csv_facility: facility }),
        season: candidate.sessionSeason || null, year: candidate.sessionYear || null,
        weekday: day, start_date: candidate.startDate, end_date: candidate.endDate,
        start_time: candidate.sessionStartTime24, end_time: candidate.sessionEndTime24,
    });
    const { session } = result;
    if (!isCurrent()) throw new Error("Import cancelled.");
    const name = session.centre_name;
    if (!session.centre_id || !name) throw new Error("The session centre could not be verified. Reload the schedule.");
    if ((knownId && session.centre_id !== knownId) || canonicalName(name) !== canonicalName(facility)) {
        throw new Error("The created session has a different facility. Reopen the CSV and try again.");
    }
    return { session, created: true, createdDetail: "access" in result ? result : undefined };
}

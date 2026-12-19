import { sessionMatchApi, sessionsApi, type MatchedSessionSummary, type SwimmingCentre } from "../../lib/serverApi";
import { getSessionRole } from "../../shared/session/sessionAccess";
import { normalizeEventId } from "../../shared/csv/csvUtils";
import { canonicalName, knownCentres, loadMissingSchedules, matchImportBlocks, resolveCentre, validateCalendar, weekday } from "../../shared/csv/importSelection";
import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import type { CsvSessionCandidate } from "../../types/app";
import { isTransportFailure } from "../../lib/http/request";

// A phone may briefly lose its connection while the file picker is open.
// Only retry read-only checks, including the final check before creation.
export async function inspectSwimmingSessions(candidates: CsvSessionCandidate[], isCurrent: () => boolean) {
    try {
        return await readSwimmingSessions(candidates, isCurrent);
    } catch (error) {
        if (!isTransportFailure(error) || !isCurrent()) throw error;
        await new Promise(resolve => setTimeout(resolve, 350));
        if (!isCurrent()) throw error;
        return readSwimmingSessions(candidates, isCurrent);
    }
}

// /match is limited to supervised sessions. /mine also includes teaching and
// coverage, plus the directory of known centres.
async function readSwimmingSessions(candidates: CsvSessionCandidate[], isCurrent: () => boolean) {
    const [matched, mine] = await Promise.all([
        sessionMatchApi.match({ programId: SWIMMING }),
        sessionsApi.mine(),
    ]);
    const sessions = new Map<string, MatchedSessionSummary>(matched.sessions.map(s => [s.id, s]));
    for (const row of mine.sessions) {
        if (row.archived_at || row.program_id !== SWIMMING) continue;
        const known = sessions.get(row.id);
        if (known) {
            sessions.set(row.id, { ...known, ...row });
        } else {
            sessions.set(row.id, row);
        }
    }
    const teaching = new Set(mine.sessions.filter(row => getSessionRole(row) === "Instructor").map(row => row.id));
    return { sessions: await loadMissingSchedules(candidates, [...sessions.values()], isCurrent), centres: mine.centres, teaching };
}

export async function openSwimmingSession(
    candidate: CsvSessionCandidate, centres: SwimmingCentre[],
    isCurrent: () => boolean,
) {
    const facility = candidate.location.trim();
    if (!facility) throw new Error("Export the roster with a Facility or Location value for this session.");
    const previewId = resolveCentre(candidate, centres);
    const day = weekday(candidate.dayOfWeek);
    validateCalendar(candidate.startDate, candidate.endDate, day);
    // Re-check access and possible retries after a lost creation response.
    const latest = await inspectSwimmingSessions([candidate], isCurrent);
    const centreId = resolveCentre(candidate, latest.centres);
    const directory = knownCentres(latest.centres, latest.sessions);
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
    let name = session.centre_name || directory.find(c => c.id === session.centre_id)?.name;
    if (!name && session.centre_id) {
        // Creation returns an ID. Verify its saved name before writing any roster data.
        const mine = await sessionsApi.mine();
        if (!isCurrent()) throw new Error("Import cancelled.");
        name = mine.centres.find(c => c.id === session.centre_id)?.name ||
            mine.sessions.find(s => s.id === session.id && s.centre_id === session.centre_id)?.centre_name || undefined;
    }
    if (!session.centre_id || !name) throw new Error("The session centre could not be verified. Reload the schedule.");
    if ((knownId && session.centre_id !== knownId) || canonicalName(name) !== canonicalName(facility)) {
        throw new Error("The created session has a different facility. Reopen the CSV and try again.");
    }
    return { session: { ...session, centre_name: name }, created: true };
}

import { sessionMatchApi, sessionsApi, type MatchedSessionSummary, type SwimmingCentre } from "../../lib/serverApi";
import { normalizeEventId } from "../../shared/csv/csvUtils";
import { planClasses } from "../../shared/csv/sessionImport";
import { loadMissingSchedules, matchImportBlocks, resolveCentre, validateCalendar, weekday } from "../../shared/csv/importSelection";
import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";

// /match is limited to supervised sessions. /mine also includes teaching and
// coverage, and is the source of the centres where this user may create.
export async function inspectSwimmingSessions(candidates: CsvSessionCandidate[], isCurrent: () => boolean) {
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
    return { sessions: await loadMissingSchedules(candidates, [...sessions.values()], isCurrent), centres: mine.centres };
}

export async function openSwimmingSession(
    candidate: CsvSessionCandidate, rosters: ClassRoster[], centres: SwimmingCentre[],
    isCurrent: () => boolean,
) {
    const centreId = resolveCentre(candidate, centres);
    const centre = centres.find(c => c.id === centreId);
    if (!centre) throw new Error("Check the CSV facility name and your centre access.");
    const day = weekday(candidate.dayOfWeek);
    validateCalendar(candidate.startDate, candidate.endDate, day);
    planClasses(rosters, [], []);
    // Re-check access and possible retries after a lost creation response.
    const latest = await inspectSwimmingSessions([candidate], isCurrent);
    if (resolveCentre(candidate, latest.centres) !== centreId) {
        throw new Error("Centre access changed. Reopen the CSV and try again.");
    }
    const sessions = latest.sessions;
    const sameCentre = sessions.filter(s => s.centre_id === centreId);
    const [resolved] = matchImportBlocks([candidate], sessions, latest.centres);
    if (resolved.matchedSession) return sessions.find(s => s.id === resolved.matchedSession!.id)!;
    const codes = new Set(candidate.courseCodes.map(normalizeEventId));
    if (sameCentre.some(s => s.weekday === day && s.start_date <= candidate.endDate &&
        s.end_date >= candidate.startDate && (s.classes?.some(c => codes.has(normalizeEventId(c.code))) ||
            (s.start_time.slice(0, 5) < candidate.sessionEndTime24 && s.end_time.slice(0, 5) > candidate.sessionStartTime24)))) {
        throw new Error("This schedule overlaps another session. Check its dates, times and class codes before importing.");
    }
    if (!isCurrent()) throw new Error("Import cancelled.");
    const result = await sessionsApi.create({
        csv: true,
        program_id: SWIMMING, centre_id: centreId,
        season: candidate.sessionSeason || null, year: candidate.sessionYear || null,
        weekday: day, start_date: candidate.startDate, end_date: candidate.endDate,
        start_time: candidate.sessionStartTime24, end_time: candidate.sessionEndTime24,
    });
    return { ...result.session, centre_name: centre.name };
}

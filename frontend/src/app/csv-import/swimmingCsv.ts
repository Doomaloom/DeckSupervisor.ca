import { sessionMatchApi, sessionsApi, type MatchedSessionSummary, type SwimmingCentre } from "../../lib/serverApi";
import { matchLocalCsvToSessions, normalizeEventId } from "../../shared/csv/csvUtils";
import { planClasses, resolveCentre, weekday } from "../../shared/csv/sessionImport";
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
        } else if (matchLocalCsvToSessions(candidates, [{ ...row, start_time: "", end_time: "" }]).some(c => c.matchedSession)) {
            if (!isCurrent()) throw new Error("Import cancelled.");
            const detail = await sessionsApi.current(row.id);
            const classes = detail.classes.flatMap(cls => cls.id ? [{ ...cls, id: cls.id }] : []);
            sessions.set(row.id, { ...row, classes });
        } else {
            sessions.set(row.id, row);
        }
    }
    return { sessions: [...sessions.values()], centres: mine.centres };
}

export async function openSwimmingSession(
    candidate: CsvSessionCandidate, rosters: ClassRoster[], centres: SwimmingCentre[],
    selectedCentre: string, isCurrent: () => boolean,
) {
    const centreId = selectedCentre || resolveCentre(candidate, centres);
    const centre = centres.find(c => c.id === centreId);
    if (!centre) throw new Error("Choose a centre to continue.");
    const day = weekday(candidate.dayOfWeek);
    if (!candidate.startDate || !candidate.endDate || candidate.endDate < candidate.startDate) {
        throw new Error("Export a CSV with the session start and end dates.");
    }
    planClasses(rosters, [], []);
    // Re-check before creating, including retries after a lost response or a
    // centre selection for an unfamiliar facility name.
    const fresh = { ...candidate, location: centre.name };
    const { sessions } = await inspectSwimmingSessions([fresh], isCurrent);
    const sameCentre = sessions.filter(s => s.centre_id === centreId);
    const [resolved] = matchLocalCsvToSessions([fresh], sameCentre);
    if (resolved.matchedSession) return sessions.find(s => s.id === resolved.matchedSession!.id)!;
    const codes = new Set(candidate.courseCodes.map(normalizeEventId));
    if (sameCentre.some(s => s.weekday === day && s.start_date <= candidate.endDate &&
        s.end_date >= candidate.startDate && (s.classes?.some(c => codes.has(normalizeEventId(c.code))) ||
            (s.start_time.slice(0, 5) < candidate.sessionEndTime24 && s.end_time.slice(0, 5) > candidate.sessionStartTime24)))) {
        throw new Error("This schedule overlaps another session. Check its dates, times and class codes before importing.");
    }
    if (!isCurrent()) throw new Error("Import cancelled.");
    const result = await sessionsApi.create({
        program_id: SWIMMING, centre_id: centreId,
        season: candidate.sessionSeason || null, year: candidate.sessionYear || null,
        weekday: day, start_date: candidate.startDate, end_date: candidate.endDate,
        start_time: candidate.sessionStartTime24, end_time: candidate.sessionEndTime24,
    });
    return result.session;
}

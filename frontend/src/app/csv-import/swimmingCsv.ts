import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import { sessionsApi, type CsvSchedule, type SwimmingCentre } from "../../lib/serverApi";
import { getSessionRole } from "../../shared/session/sessionAccess";
import { normalizeEventId } from "../../shared/csv/csvUtils";
import { canonicalName, importSchedules, matchImportBlocks, resolveCentre, validateCalendar, weekday } from "../../shared/csv/importSelection";
import type { ClassPlan } from "../../shared/csv/sessionImport";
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

export function swimmingSessionChoices(
    candidates: CsvSessionCandidate[],
    { sessions, centres, teaching }: Awaited<ReturnType<typeof inspectSwimmingSessions>>,
    { canCreate, targeted }: { canCreate: boolean; targeted: boolean },
) {
    // From Home a creator may be adding a different pool that reuses class
    // codes. An upload for a specific session can consider aliases directly.
    const offerCreation = canCreate && !targeted;
    const matches = matchImportBlocks(candidates, sessions, centres, { allowAliases: !offerCreation });
    if (!canCreate) return matches.filter(block => block.matchedSession);
    if (!offerCreation || !teaching.size) return matches;

    // A creator who also teaches may know the facility by another name.
    // Keep both choices available until they decide which pool this is.
    const taughtSessions = sessions.filter(session => teaching.has(session.id));
    return matches.map(block => {
        if (block.matchedSession || !block.location.trim()) return block;
        const [alias] = matchImportBlocks([block], taughtSessions, centres);
        return alias.matchedSession ? { ...alias, offerNewFacility: true } : block;
    });
}

function conflictsWithSchedule(
    candidate: CsvSessionCandidate, sessions: CsvSchedule[], centreId: string, day: number,
) {
    const codes = new Set(candidate.courseCodes.map(normalizeEventId));
    return sessions.some(session => {
        if (session.centre_id !== centreId || session.weekday !== day) return false;
        const overlapsDates = session.start_date <= candidate.endDate && session.end_date >= candidate.startDate;
        if (!overlapsDates) return false;

        // A class code can identify an existing class even outside the CSV hours.
        if (session.classes?.some(cls => codes.has(normalizeEventId(cls.code)))) return true;
        return session.start_time.slice(0, 5) < candidate.sessionEndTime24 &&
            session.end_time.slice(0, 5) > candidate.sessionStartTime24;
    });
}

export async function openSwimmingSession(
    candidate: CsvSessionCandidate, centres: SwimmingCentre[],
    isCurrent: () => boolean, signal?: AbortSignal, initialPlan?: ClassPlan,
) {
    const facility = candidate.location.trim();
    if (!facility) throw new Error("Export the roster with a Facility or Location value for this session.");
    const previewId = resolveCentre(candidate, centres);
    const day = weekday(candidate.dayOfWeek);
    validateCalendar(candidate.startDate, candidate.endDate, day);
    // A lost creation response can leave a real session behind. Check again
    // before creating, even when the preview showed no match.
    const latest = await inspectSwimmingSessions([candidate], isCurrent, signal);
    // The directory also includes centres where the uploader only teaches.
    // Only managed centres can be passed directly by ID when creating.
    const managedCentreId = resolveCentre(candidate, latest.managedCentres);
    const knownCentreId = resolveCentre(candidate, latest.centres);
    if (previewId && previewId !== knownCentreId) {
        throw new Error("Centre access changed. Reopen the CSV and try again.");
    }
    const [{ matchedSession }] = matchImportBlocks([candidate], latest.sessions, latest.centres, { allowAliases: false });
    if (matchedSession) {
        const session = latest.sessions.find(session => session.id === matchedSession.id);
        if (!session) throw new Error("The selected session changed. Reopen the CSV and try again.");
        return { session, created: false };
    }
    if (conflictsWithSchedule(candidate, latest.sessions, knownCentreId, day)) {
        throw new Error("This schedule overlaps another session. Check its dates, times and class codes before importing.");
    }
    if (!isCurrent()) throw new Error("Import cancelled.");
    // Decide before the write. Retrying with a different body after a lost
    // response could create a second session.
    const initialSchedule = latest.supportsInitialSchedule && initialPlan
        ? { classes: initialPlan.rows, new_slots: initialPlan.extra.length, centre_name: facility }
        : undefined;
    const result = await sessionsApi.create({
        csv: true,
        ...(initialSchedule && { initial_schedule: initialSchedule }),
        program_id: SWIMMING,
        ...(managedCentreId ? { centre_id: managedCentreId } : { csv_facility: facility }),
        season: candidate.sessionSeason || null, year: candidate.sessionYear || null,
        weekday: day, start_date: candidate.startDate, end_date: candidate.endDate,
        start_time: candidate.sessionStartTime24, end_time: candidate.sessionEndTime24,
    });
    const { session } = result;
    if (!isCurrent()) throw new Error("Import cancelled.");
    if (initialSchedule && (!("access" in result) || result.access?.mode !== "responsible" ||
        !Array.isArray(result.initial_slots) || !Array.isArray(result.classes) || !Array.isArray(result.instructors))) {
        throw new Error("The new schedule could not be verified. Check the session on Home before importing again.");
    }
    const name = session.centre_name;
    if (!session.centre_id || !name) throw new Error("The session centre could not be verified. Reload the schedule.");
    if ((knownCentreId && session.centre_id !== knownCentreId) || canonicalName(name) !== canonicalName(facility)) {
        throw new Error("The created session has a different facility. Reopen the CSV and try again.");
    }
    return { session, created: true, createdDetail: "access" in result ? result : undefined };
}

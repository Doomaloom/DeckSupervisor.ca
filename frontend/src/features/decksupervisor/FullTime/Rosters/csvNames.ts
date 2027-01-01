import { canonicalName } from "../../../../shared/csv/importSelection";
import { normalizeEventId, parseRosterCsvLocal, validateRosterReplacement } from "../../../../shared/csv/localRosterCsv";
import type { ReviewClass, ReviewSession } from "../reviews";

export function csvNames(text: string, row: ReviewSession, course: ReviewClass) {
    if (course.csvAmbiguous || !row.season || !row.pool || !row.year) return null;
    const { candidates, rostersByCandidateKey } = parseRosterCsvLocal(text);
    const matches = candidates.filter(c =>
        c.startDate === row.start_date && c.endDate === row.end_date &&
        c.dayOfWeek === row.day.slice(0, 2) && canonicalName(c.location) === canonicalName(row.pool) &&
        c.sessionYear === row.year && canonicalName(c.sessionSeason) === canonicalName(row.season!)
    ).flatMap(c => rostersByCandidateKey[c.sessionKey]).filter(r =>
        r.code === normalizeEventId(course.code) &&
        r.time === course.start_time.slice(0, 5) + "-" + course.end_time.slice(0, 5)
    );
    if (matches.length !== 1) return null;
    const [match] = matches;
    const level = canonicalName(course.level);
    // The CSV parser groups by schedule and code, so also check each attendee's service.
    if (canonicalName(match.serviceName) !== level || match.students.some(s => canonicalName(s.level) !== level)) return null;
    validateRosterReplacement(matches);
    return match.students.filter(s => !s.waitlist).map(({ name, level }) => ({ name, level }));
}

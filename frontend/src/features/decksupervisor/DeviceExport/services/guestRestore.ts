import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import { fingerprint, type ExportCourse, type ExportRegistry } from "./exportPackage";

// CSV imports mint fresh guest session IDs. The encrypted backup preserves the
// original identity namespace and binds it to this offering, independently of
// instructor assignments, skill changes and the order of the roster.
export function guestSchedule(session: SessionRecord, courses: ExportCourse[]) {
    return fingerprint([
        session.session_day, session.session_season ?? "", String(session.session_year ?? ""),
        session.start_date ?? "", session.end_date ?? "",
        session.session_start_time24 ?? "", session.session_end_time24 ?? "",
        session.location ?? "", JSON.stringify([...session.source_locations].sort()),
        ...courses.map(course => JSON.stringify([course.code, course.startTime, course.location])).sort(),
    ]);
}

export async function validateGuestRestore(registry: ExportRegistry, session: SessionRecord, courses: ExportCourse[]) {
    const mismatch = new Error("The backup does not match this guest session. Import the original roster and check the session dates.");
    const schedule = registry.guestSchedule;
    if (registry.accountBackup || (schedule && schedule !== await guestSchedule(session, courses))) throw mismatch;
    const prefix = `session:${registry.sessionId}:course:`;
    const byCode = new Map(courses.map(course => [course.code, course]));
    const dates = Object.entries(registry.dates ?? {});
    if (!dates.length || !registry.sessionId || dates.some(([code]) => !byCode.has(code))) throw mismatch;
    // Before encrypted backups, the registry only had course IDs, reviewed
    // dates and the original roster signatures. Require all three as evidence.
    if (!schedule && (!session.start_date || !session.end_date || dates.some(([, days]) =>
        days.some(day => day < session.start_date! || day > session.end_date!)))) throw mismatch;

    const signatures = new Map<string, string>();
    for (const course of courses) {
        const courseId = prefix + course.code;
        for (const student of course.students) {
            if (student.waitlist) continue;
            const name = student.name.trim();
            const key = await fingerprint([courseId, name, student.phone.trim()]);
            if (signatures.has(key)) throw mismatch;
            signatures.set(key, courseId);
        }
    }
    const expected = new Set<string>();
    const matched = new Set<string>();
    for (const [key, person] of Object.entries(registry.people)) {
        if (!person.courseId.startsWith(prefix) || !byCode.has(person.courseId.slice(prefix.length))) throw mismatch;
        expected.add(person.courseId);
        if (signatures.get(key) === person.courseId) matched.add(person.courseId);
        else if (!schedule) throw mismatch;
    }
    if (!expected.size || matched.size !== expected.size) throw mismatch;
}

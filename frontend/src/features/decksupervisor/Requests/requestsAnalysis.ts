import type { ClassRoster } from "../../../types/app";
import { requestKey } from "../../../shared/session/confirmedLocks";
import { dayOrder, normalizeDayToken, normalizePersonName, } from "./requestsCsv";
import type { RequestCsvRow, RequestMatch, RequestsAnalysisResult, UnmatchedRequest, } from "./requestsAnalysisTypes";

export { normalizeDayToken, normalizePersonName, parseRequestsCsv, } from "./requestsCsv";

function buildStudentDayIndex(classRosters: ClassRoster[]) {
    const index = new Map<string, ClassRoster[]>();
    const waitlisted = new Set<string>();

    classRosters.forEach((classRoster) => {
        const normalizedDay = normalizeDayToken(classRoster.day);
        if (!normalizedDay) {
            return;
        }
        const days = normalizedDay === "Mo,Tu,We,Th,Fr"
            ? ["Mo", "Tu", "We", "Th", "Fr"]
            : normalizedDay.split(",").map((day) => normalizeDayToken(day))
                .filter(
                    Boolean,
                );

        classRoster.students.forEach((student) => {
            const normalizedName = normalizePersonName(student.name);
            if (!normalizedName) {
                return;
            }
            days.forEach((day) => {
                const key = `${day}::${normalizedName}`;
                if (student.waitlist) {
                    waitlisted.add(key);
                    return;
                }
                const existing = index.get(key) ?? [];
                existing.push(classRoster);
                index.set(key, existing);
            });
        });
    });

    return { index, waitlisted };
}

function buildDaySortKey(day: string) {
    const index = dayOrder.indexOf(day as (typeof dayOrder)[number]);
    return index === -1 ? 99 : index;
}

export function analyzeInstructorRequests(
    requestRows: RequestCsvRow[],
    classRosters: ClassRoster[],
): RequestsAnalysisResult {
    const { index, waitlisted } = buildStudentDayIndex(classRosters);
    const daySummaries = new Map<
        string,
        Map<string, { roster: ClassRoster; matches: RequestMatch[] }>
    >();
    const unmatched: UnmatchedRequest[] = [];
    const matchedStudentKeys = new Set<string>();
    let totalDayEntries = 0;

    requestRows.forEach((request) => {
        if (!request.normalizedName) {
            unmatched.push({
                request,
                requestedDay: "",
                reason: "Missing student name",
            });
            return;
        }
        if (!request.requestedInstructor) {
            unmatched.push({
                request,
                requestedDay: "",
                reason: "Missing requested instructor",
            });
            return;
        }
        if (request.requestedDays.length === 0) {
            unmatched.push({
                request,
                requestedDay: "",
                reason: "Missing or invalid requested day",
            });
            return;
        }

        request.requestedDays.forEach((requestedDay) => {
            totalDayEntries += 1;
            const key = `${requestedDay}::${request.normalizedName}`;
            const matches = index.get(key) ?? [];
            if (matches.length === 0) {
                unmatched.push({
                    request,
                    requestedDay,
                    reason: waitlisted.has(key)
                        ? "Waitlist only on the requested day"
                        : "No registered class found for this student on the requested day",
                });
                return;
            }

            if (matches.length > 1) {
                unmatched.push({
                    request,
                    requestedDay,
                    reason: "Ambiguous swimmer match: " + matches.map(c => c.code + " at " + c.location + " " + c.time).join(", "),
                });
                return;
            }

            const dayClasses = daySummaries.get(requestedDay) ?? new Map();
            matches.forEach((classRoster) => {
                const classKey = JSON.stringify([classRoster.sessionKey, classRoster.location, classRoster.code, classRoster.time]);
                const summary = dayClasses.get(classKey) ??
                    { roster: classRoster, matches: [] };
                summary.matches.push({
                    request,
                    requestedDay,
                    classRoster,
                });
                dayClasses.set(classKey, summary);
                matchedStudentKeys.add(
                    `${requestedDay}::${request.normalizedName}`,
                );
            });
            daySummaries.set(requestedDay, dayClasses);
        });
    });

    const days = Array.from(daySummaries.entries())
        .sort(([left], [right]) =>
            buildDaySortKey(left) - buildDaySortKey(right) ||
            left.localeCompare(right)
        )
        .map(([day, classes]) => ({
            day,
            classes: Array.from(classes.values())
                .map(({ roster, matches }) => {
                    const instructorCounts = new Map<string, { instructor: string; count: number }>();
                    const uniqueStudents = new Set<string>();

                    matches.forEach((match) => {
                        const instructor = match.request.requestedInstructor;
                        const key = requestKey(instructor);
                        const tally = instructorCounts.get(key) ?? { instructor, count: 0 };
                        tally.count++;
                        instructorCounts.set(key, tally);
                        uniqueStudents.add(match.request.normalizedName);
                    });

                    return {
                        eventId: roster.code,
                        serviceName: roster.serviceName,
                        time: roster.time,
                        location: roster.location,
                        schedule: roster.schedule,
                        matchedRequestCount: matches.length,
                        uniqueStudentCount: uniqueStudents.size,
                        instructorCounts: Array.from(instructorCounts.values())
                            .sort((left, right) =>
                                right.count - left.count ||
                                left.instructor.localeCompare(right.instructor)
                            ),
                    };
                })
                .sort((left, right) => {
                    if (left.time !== right.time) {
                        return left.time.localeCompare(right.time);
                    }
                    return left.eventId.localeCompare(right.eventId);
                }),
        }));

    return {
        matches: [...daySummaries.values()].flatMap(classes => [...classes.values()].flatMap(entry => entry.matches)),
        totalRequests: requestRows.length,
        totalDayEntries,
        matchedDayEntries: totalDayEntries -
            unmatched.filter((entry) => entry.requestedDay).length,
        unmatchedDayEntries:
            unmatched.filter((entry) => entry.requestedDay).length,
        matchedStudentCount: matchedStudentKeys.size,
        days,
        unmatched: unmatched.sort((left, right) =>
            left.request.rowNumber - right.request.rowNumber
        ),
    };
}

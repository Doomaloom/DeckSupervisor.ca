import type { ClassRoster, RequestAssignment } from "../../../types/app";
import { timeToMinutes } from "../../../shared/schedule/time";
import { requestKey } from "../../../shared/session/confirmedLocks";
import { isPrivateLesson } from "../../../shared/rosters/privateStudents";
import { normalizeDayToken, dayOrder } from "./requestsCsv";
import type { RequestMatch } from "./requestsAnalysisTypes";
import type { LoadedRosterFile } from "./requestsTypes";
import { buildAssignmentKey, buildRosterClassKey } from "./utils/assignmentKeys";

export type ReviewClass = {
    roster: ClassRoster;
    key: string;
    term: string;
    day: string;
    start: number;
    end: number;
    votes: Map<string, number>;
    matches: RequestMatch[];
    saved?: RequestAssignment;
};

export function overlap(a: ReviewClass, b: ReviewClass) {
    return requestKey(a.term) === requestKey(b.term) && a.day === b.day && a.start < b.end && b.start < a.end;
}

export function reviewClasses(
    file: LoadedRosterFile,
    matches: RequestMatch[],
    assignments: RequestAssignment[],
) {
    const saved = new Map(assignments.map((a) => [buildAssignmentKey(a.eventId, a.term, a.location), a]));
    const byRoster = new Map<ClassRoster, RequestMatch[]>();
    for (const match of matches) {
        const entries = byRoster.get(match.classRoster) ?? [];
        entries.push(match);
        byRoster.set(match.classRoster, entries);
    }
    const names = new Map<string, string>();
    function canonical(name: string) {
        const key = requestKey(name);
        if (!names.has(key)) names.set(key, name.trim());
        return names.get(key)!;
    }
    return file.classes
        .flatMap((roster) => {
            const term =
                file.classTerms[
                    buildRosterClassKey(roster.day, roster.code, roster.location).toLowerCase()
                ] ?? file.defaultTerm;
            const key = buildAssignmentKey(roster.code, term, roster.location);
            const [start, end] = roster.time.split("-").map(timeToMinutes);
            const registered = { ...roster, students: roster.students.filter(student => !student.waitlist) };
            return normalizeDayToken(roster.day)
                .split(",")
                .map((day) => {
                    const entries = (byRoster.get(roster) ?? []).filter((m) => m.requestedDay === day);
                    const votes = new Map<string, number>();
                    for (const m of entries) {
                        const name = canonical(m.request.requestedInstructor);
                        votes.set(name, (votes.get(name) ?? 0) + 1);
                    }
                    const existing = saved.get(key);
                    return {
                        roster: registered,
                        key,
                        term,
                        day,
                        start,
                        end,
                        votes,
                        matches: entries,
                        saved: existing && { ...existing, instructor: canonical(existing.instructor) },
                    };
                });
        })
        .sort(
            (a, b) =>
                dayOrder.indexOf(a.day as (typeof dayOrder)[number]) -
                    dayOrder.indexOf(b.day as (typeof dayOrder)[number]) ||
                a.start - b.start ||
                a.roster.code.localeCompare(b.roster.code),
        );
}

function names(c: ReviewClass) {
    return new Set([...c.votes.keys(), ...(c.saved ? [c.saved.instructor] : [])]);
}

export function comparisons(classes: ReviewClass[]) {
    const byName = new Map<string, ReviewClass[]>();
    for (const c of classes)
        for (const name of names(c)) {
            const group = byName.get(name) ?? [];
            group.push(c);
            byName.set(name, group);
        }
    const seen = new Set<ReviewClass>();
    const groups = [];
    for (const first of classes) {
        if (seen.has(first) || !names(first).size) continue;
        const group = [first];
        seen.add(first);
        for (const c of group)
            for (const name of names(c)) {
                for (const other of byName.get(name)!) {
                    if (!seen.has(other) && overlap(c, other)) {
                        seen.add(other);
                        group.push(other);
                    }
                }
            }
        groups.push(recommend(group));
    }
    return groups;
}

function recommend(classes: ReviewClass[]) {
    const choices = new Map<ReviewClass, string>();
    const ties = new Set<ReviewClass>();
    const conflicts = new Set<string>();
    const bids = classes.flatMap((c) =>
        [...c.votes].map(([name, count]) => ({
            c,
            name,
            count,
            privateLesson: Number(isPrivateLesson(c.roster.serviceName)),
        })),
    );
    for (const c of classes) if (c.saved) choices.set(c, c.saved.instructor);
    const priority = (a: (typeof bids)[number], b: (typeof bids)[number]) =>
        b.privateLesson - a.privateLesson || b.count - a.count;
    bids.sort(priority);
    for (const bid of bids) {
        const { c, name } = bid;
        if (classes.some((other) => other !== c && overlap(c, other) && names(other).has(name)))
            conflicts.add(name);
        if (
            choices.has(c) ||
            ties.has(c) ||
            [...choices].some(([other, who]) => who === name && overlap(c, other))
        )
            continue;
        const equals = bids.filter(
            (b) =>
                b !== bid &&
                priority(b, bid) === 0 &&
                !choices.has(b.c) &&
                (b.c === c || (b.name === name && overlap(b.c, c))) &&
                ![...choices].some(([other, who]) => who === b.name && overlap(b.c, other)),
        );
        if (equals.length) {
            ties.add(c);
            for (const other of equals) ties.add(other.c);
        } else choices.set(c, name);
    }
    return { classes, choices, ties, conflicts };
}

export type Comparison = ReturnType<typeof recommend>;

export function candidate(c: ReviewClass, instructor: string) {
    const [start_time, end_time] = c.roster.time.split("-");
    const weekday = dayOrder.findIndex((d) => d === c.day) + 1;
    return {
        eventId: c.roster.code,
        location: c.roster.location,
        term: c.term,
        instructor,
        schedule: weekday && c.end > c.start ? { weekday, start_time, end_time } : undefined,
    };
}

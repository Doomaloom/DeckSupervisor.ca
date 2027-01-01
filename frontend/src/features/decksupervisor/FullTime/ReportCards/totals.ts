import { normalizeLevel } from "../../ReportCards/utils";
import type { ReviewClass, ReviewSession } from "../reviews";

export type Source = { row: ReviewSession; courses: ReviewClass[] };
export type Instructor = { id: string; name: string; sources: Map<string, Source> };

function nameKey(name: string) {
    return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function instructors(rows: ReviewSession[]) {
    const teachers = new Map<string, Instructor>();
    const seen = new Set<string>();
    // A linked slot can be blank even when another session names that account.
    const linkedNames = new Map<string, string>();
    for (const row of rows) {
        for (const person of row.instructors) {
            const name = person.display_name.trim();
            if (person.account_id && name && !linkedNames.has(person.account_id)) {
                linkedNames.set(person.account_id, name);
            }
        }
    }
    for (const row of rows) {
        const staff = new Map(row.instructors.map(person => [person.id, person]));
        const names = new Set<string>();
        const ambiguous = new Set<string>();
        for (const person of row.instructors) {
            const key = nameKey(person.display_name);
            if (names.has(key)) ambiguous.add(key);
            names.add(key);
        }
        for (const course of row.classes) {
            const key = JSON.stringify([row.id, course.id]);
            if (seen.has(key)) continue;
            seen.add(key);
            const person = course.instructorId && staff.get(course.instructorId);
            const name = nameKey(course.teacher);
            let id = "unassigned";
            let label = course.teacher;
            if (person && person.account_id) {
                id = "account:" + person.account_id;
                label = linkedNames.get(person.account_id) ?? "Linked instructor";
            } else if (person && name !== "unassigned") {
                // A shared name within this session cannot establish identity across sessions.
                if (ambiguous.has(name)) id = JSON.stringify([row.id, person.id]);
                else id = "name:" + name;
            }
            const teacher = teachers.get(id) ?? { id, name: label, sources: new Map<string, Source>() };
            const source = teacher.sources.get(row.id) ?? { row, courses: [] };
            source.courses.push(course);
            teacher.sources.set(row.id, source);
            teachers.set(id, teacher);
        }
    }
    const labels = new Map<string, number>();
    const sorted = [...teachers.values()].sort((a, b) =>
        Number(a.id === "unassigned") - Number(b.id === "unassigned") || a.name.localeCompare(b.name));
    for (const teacher of sorted) {
        const name = nameKey(teacher.name);
        const occurrence = (labels.get(name) ?? 0) + 1;
        labels.set(name, occurrence);
        if (occurrence > 1) teacher.name += ` (${occurrence})`;
    }
    return sorted;
}

export function summarize(courses: ReviewClass[]) {
    const counts = new Map<string, number>();
    let total: number | null = null;
    let missing = false;
    for (const course of courses) {
        if (course.count === null) {
            missing = true;
            continue;
        }
        total = (total ?? 0) + course.count;
        for (const [raw, count] of Object.entries(course.levels ?? {})) {
            const level = normalizeLevel({ level: raw });
            counts.set(level, (counts.get(level) ?? 0) + count);
        }
    }
    const levels = [...counts].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
        .map(([level, count]) => ({ level, count }));
    return { total, missing, levels };
}

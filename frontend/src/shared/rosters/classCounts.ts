import { createContext } from "react";
import type { PrivateStudent } from "./privateRoster";

// The session boundary owns the lifetime of these counts. No swimmer records
// or contact details are retained in the context.
export const ClassCountsContext = createContext<ReadonlyMap<string, number>>(new Map());

export function countEnrolled(students: readonly Pick<PrivateStudent, "class_id" | "waitlist">[]) {
    const counts = new Map<string, number>();
    for (const student of students) {
        const id = student.class_id?.trim().toLowerCase();
        if (id && !student.waitlist) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
}

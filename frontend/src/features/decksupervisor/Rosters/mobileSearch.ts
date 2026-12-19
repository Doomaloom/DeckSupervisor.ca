import { formatLevelName } from "../../../shared/levels/formatLevelName";
import type { Student } from "../../../types/app";
import type { RosterListItem } from "./types";

export const initialFilters = { instructor: "", time: "", level: "", sort: "Surname" };
export const start = (time: string) => time.split(/[-–—]/)[0].trim();
export const instructor = (name: string) => name || "Unassigned";
const normalize = (text: string) =>
    text
        .normalize("NFD")
        .replace(/\p{M}|["#]/gu, "")
        .toLowerCase()
        .trim();

function sortKey(student: Student, sort: string) {
    const name = normalize(student.name);
    const [surname, given] = name.split(/,\s*/);
    if (given) return sort === "Surname" ? name : given + " " + surname;
    const parts = name.split(/\s+/);
    return sort === "Surname" ? parts.pop() + " " + parts.join(" ") : name;
}

// Always carry the original roster through to printing and class-wide edits.
export function searchClasses(
    items: RosterListItem[],
    query: string,
    filters: typeof initialFilters,
    contacts: boolean,
    full: string | null,
) {
    const terms = normalize(query)
        .replace(/(swimmer|splash|preschool)\s+(\d+)/g, "$1$2")
        .split(/\s+/);
    return items.flatMap(({ roster, isCustom }) => {
        const teacher = instructor(roster.instructor);
        if (
            full !== null
                ? full !== roster.code
                : (filters.instructor && filters.instructor !== teacher) ||
                  (filters.time && filters.time !== start(roster.time))
        )
            return [];

        const common = [
            teacher,
            roster.code,
            roster.serviceName,
            roster.registeredLevel,
            roster.level,
            roster.location,
            roster.time,
            roster.time.replace(/:/g, ""),
        ];
        const matches = roster.students
            .filter((student) => {
                if (full !== null) return true;
                if (filters.level && filters.level !== formatLevelName(student.level)) return false;
                const digits = contacts ? student.phone?.replace(/\D/g, "") : "";
                const fields = normalize(
                    [
                        ...common,
                        student.name,
                        student.level,
                        student.registered_level,
                        student.service_name,
                        digits?.length >= 4 ? digits.slice(-4) : "",
                    ].join(" "),
                );
                const searchable =
                    fields + " " + fields.replace(/(swimmer|splash|preschool)\s+(\d+)/g, "$1$2");
                return terms.every((term) => searchable.includes(term));
            })
            .sort((a, b) => sortKey(a, filters.sort).localeCompare(sortKey(b, filters.sort), "en"));
        if (!matches.length && (roster.students.length || (full === null && (query || filters.level))))
            return [];
        return [{ roster, isCustom, matches }];
    });
}

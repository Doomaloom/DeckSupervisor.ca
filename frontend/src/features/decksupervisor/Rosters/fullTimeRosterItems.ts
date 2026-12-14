import type { ClassRoster, Student } from "../../../types/app";
import type { FullTimeRequestEntry } from "./types";

export type FullTimeRosterItem = {
    day: string;
    roster: {
        code: string;
        serviceName: string;
        level: string;
        time: string;
        instructor: string;
        location: string;
        schedule: string;
        students: Student[];
    };
};

export type FullTimeRequestDraft = Pick<
    FullTimeRequestEntry,
    "firstName" | "lastName" | "phone" | "instructor"
>;

export const emptyFullTimeRequestDraft: FullTimeRequestDraft = {
    firstName: "",
    lastName: "",
    phone: "",
    instructor: "",
};

export function convertClassRosterToItem(roster: ClassRoster): FullTimeRosterItem {
    return {
        day: roster.day,
        roster: {
            code: roster.code,
            serviceName: roster.serviceName,
            level: roster.serviceName,
            time: roster.time,
            instructor: roster.instructor ?? "",
            location: roster.location,
            schedule: roster.schedule,
            students: roster.students.map((student, index) => ({
                id: `${roster.code}-${roster.day}-${index}-${student.name}`
                    .replace(
                        /\s+/g,
                        "-",
                    ),
                service_name: roster.serviceName,
                code: roster.code,
                day: roster.day,
                time: roster.time,
                location: roster.location,
                schedule: roster.schedule,
                name: student.name,
                phone: student.phone,
                instructor: student.instructor || roster.instructor,
                level: student.level || roster.serviceName,
                waitlist: Boolean(student.waitlist),
            })),
        },
    };
}

import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import type { CurrentTerm } from "../../../../app/hooks/useCurrentTerm";
import { buildSessionTitle } from "../../../../shared/session/sessionTitle";
import type { CustomRoster, FormatOptions, Student, } from "../../../../types/app";
import { buildMasterlistProgressLabel, formatGeneratedDate, getSessionWeek, } from "./printSessionLabels";
import { buildRosterGroupsForPrint } from "./printRosterGroups";

type MasterlistStudentPayload = {
    name: string;
    phone: string;
    age?: string;
    instructor: string;
    level: string;
    waitlist?: boolean;
};

type MasterlistRosterPayload = {
    courseCode: string;
    serviceName: string;
    day: string;
    time: string;
    location: string;
    schedule: string;
    instructor: string;
    students: MasterlistStudentPayload[];
};

type MasterlistPdfPayload = {
    rosters: MasterlistRosterPayload[];
    options: FormatOptions;
    sessionName: string;
    generatedDate: string;
    sessionWeek: number;
    sessionProgressLabel?: string;
};

function buildMasterlistRosterPayloads(
    day: string,
    sessionId?: string,
    customRostersOverride?: CustomRoster[],
    studentsOverride?: Student[],
) {
    const rosterGroups = buildRosterGroupsForPrint(
        day,
        sessionId,
        customRostersOverride,
        studentsOverride,
    );
    if (rosterGroups.length === 0) {
        return [];
    }

    return rosterGroups.flatMap<MasterlistRosterPayload>((roster) => {
        const mappedStudents = roster.students.map((student) => ({
            name: student.name,
            phone: student.phone,
            age: student.age,
            instructor: student.instructor,
            level: student.level,
            // Only set when true, so payloads for booked swimmers are unchanged.
            ...(student.waitlist ? { waitlist: true } : {}),
            code: student.code,
        }));

        if (!roster.code.startsWith("custom-")) {
            return [
                {
                    courseCode: roster.code,
                    serviceName: roster.serviceName,
                    day,
                    time: roster.time,
                    location: roster.location,
                    schedule: roster.schedule,
                    instructor: roster.instructor,
                    students: mappedStudents.map((
                        { code: _code, ...student },
                    ) => student),
                },
            ];
        }

        const studentsByOriginalCode = new Map<
            string,
            MasterlistStudentPayload[]
        >();
        mappedStudents.forEach((student) => {
            const originalCode = student.code?.trim();
            if (!originalCode) {
                return;
            }
            const bucket = studentsByOriginalCode.get(originalCode);
            const studentPayload = {
                name: student.name,
                phone: student.phone,
                age: student.age,
                instructor: student.instructor,
                level: student.level,
                ...(student.waitlist ? { waitlist: true } : {}),
            };
            if (bucket) {
                bucket.push(studentPayload);
            } else {
                studentsByOriginalCode.set(originalCode, [studentPayload]);
            }
        });

        return Array.from(studentsByOriginalCode.entries()).map((
            [code, students],
        ) => ({
            courseCode: code,
            serviceName: roster.serviceName,
            day,
            time: roster.time,
            location: roster.location,
            schedule: roster.schedule,
            instructor: roster.instructor,
            students,
        }));
    });
}

export function buildMasterlistRequestBody(args: {
    day: string;
    sessionId?: string;
    session: SessionRecord | null;
    term?: CurrentTerm | null;
    options: FormatOptions;
    customRostersOverride?: CustomRoster[];
    studentsOverride?: Student[];
}): MasterlistPdfPayload | null {
    const rosters = buildMasterlistRosterPayloads(
        args.day,
        args.sessionId,
        args.customRostersOverride,
        args.studentsOverride,
    );
    if (rosters.length === 0) {
        return null;
    }

    return {
        rosters,
        options: args.options,
        sessionName: buildSessionTitle(args.session, args.day, args.term),
        generatedDate: formatGeneratedDate(new Date()),
        sessionWeek: getSessionWeek(args.session?.start_date ?? "") ?? 1,
        sessionProgressLabel: buildMasterlistProgressLabel(
            args.session,
            args.day,
        ),
    };
}

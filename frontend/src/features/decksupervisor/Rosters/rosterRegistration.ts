import {
    type RosterImportCommit,
    type SessionEnrolments,
    sanitizePrintClassDetails,
} from "../../../lib/serverApi";
import { computeClassRosterHash, computeEmptyRosterHash, deriveStudentMatchKey } from "../../../shared/csv/csvUtils";
import type { ClassRoster } from "../../../types/app";
import type { EnrolmentReviewBannerItem, V2RosterStudent, V2ServerClassMeta } from "./types";

const IDENTITY_REVIEW = "Some booked swimmers need identity review before their results roster can be updated.";
const INCOMPLETE_RESPONSE = "Incomplete registration response.";

// The CSV stays on this device. Only match keys, booked positions and print
// metadata cross the network. Keep all three in the original swimmer order.
type PreparedClass = {
    roster: ClassRoster;
    serverClass: V2ServerClassMeta;
    matchKeys: string[];
    duplicateKeys: Set<string>;
    bookedIndices: number[];
    rosterHash?: string;
};

export async function prepareClassRegistration(
    roster: ClassRoster,
    serverClass: V2ServerClassMeta,
    matchOnly: boolean,
): Promise<PreparedClass> {
    const [matchKeys, rosterHash] = await Promise.all([
        Promise.all(roster.students.map(({ name, phone }) => deriveStudentMatchKey({ name, phone }))),
        matchOnly ? undefined : computeClassRosterHash(roster.students),
    ]);

    const seen = new Set<string>();
    const duplicateKeys = new Set<string>();
    const bookedIndices: number[] = [];
    matchKeys.forEach((key, index) => {
        if (seen.has(key)) duplicateKeys.add(key);
        seen.add(key);
        if (!roster.students[index].waitlist) bookedIndices.push(index);
    });

    // A booked swimmer must be unambiguous even if the other occurrence is
    // on the waitlist. A match-only import can keep both names for review.
    if (!matchOnly && bookedIndices.some(index => duplicateKeys.has(matchKeys[index]))) {
        throw new Error(IDENTITY_REVIEW);
    }
    return { roster, serverClass, matchKeys, duplicateKeys, bookedIndices, rosterHash };
}

function printTime(value?: string) {
    return value?.trim().match(/^([01][0-9]|2[0-3]):[0-5][0-9]/)?.[0];
}

// The server already has the latest revision when it assigns enrolment IDs.
// Sending positions now lets it save the roster and print baseline together.
export async function buildRosterCommit(classes: PreparedClass[], repairLessons: boolean): Promise<RosterImportCommit> {
    return {
        booked_indices: classes.map(input => input.bookedIndices),
        repair_lessons: repairLessons,
        empty_hash: await computeEmptyRosterHash(),
        baselines: classes.map(({ serverClass, rosterHash, matchKeys, bookedIndices }) => {
            if (!rosterHash) throw new Error("Missing class roster hash.");
            return {
                class_id: serverClass.id,
                hash_version: 1,
                roster_hash: rosterHash,
                class_details: sanitizePrintClassDetails({
                    code: serverClass.code,
                    level: serverClass.level,
                    start_time: printTime(serverClass.start_time),
                    end_time: printTime(serverClass.end_time),
                    registered: bookedIndices.length,
                    waitlist: matchKeys.length - bookedIndices.length,
                }),
            };
        }),
    };
}

export type RegisteredClass = {
    id: string;
    students: V2RosterStudent[];
    reviewItems: EnrolmentReviewBannerItem[];
};

export function reconcileRegistrations(
    inputs: PreparedClass[],
    registrations: SessionEnrolments[],
    matchOnly: boolean,
): RegisteredClass[] {
    // Classes can come back in any order. Within each class, a null ID
    // reserves the original CSV position so later swimmers stay aligned.
    const byClass = new Map(registrations.map(row => [row.class_id, row]));
    if (byClass.size !== inputs.length || registrations.length !== inputs.length) {
        throw new Error(INCOMPLETE_RESPONSE);
    }
    return inputs.map(input => {
        const row = byClass.get(input.serverClass.id);
        if (!row || !Array.isArray(row.enrolment_ids) || row.enrolment_ids.length !== input.matchKeys.length) {
            throw new Error(INCOMPLETE_RESPONSE);
        }
        return reconcileClass(input, row, matchOnly);
    });
}

function reconcileClass(input: PreparedClass, row: SessionEnrolments, matchOnly: boolean): RegisteredClass {
    const { roster, serverClass, matchKeys, duplicateKeys } = input;
    const review = new Map<string, EnrolmentReviewBannerItem>();
    const bookedIds = new Set<string>();

    const students = roster.students.map((student, index) => {
        const matchKey = matchKeys[index];
        const duplicate = duplicateKeys.has(matchKey);
        const enrolmentId = duplicate ? undefined : row.enrolment_ids[index] ?? undefined;
        if (!enrolmentId) {
            if (!matchOnly && !student.waitlist) throw new Error(IDENTITY_REVIEW);
            const item: EnrolmentReviewBannerItem = review.get(matchKey) ?? {
                classId: serverClass.id,
                code: roster.code,
                matchKey,
                reason: duplicate ? "duplicate_key" : "unmatched",
                candidateNames: [],
            };
            item.candidateNames.push(student.name);
            review.set(matchKey, item);
        } else if (!student.waitlist) {
            bookedIds.add(enrolmentId);
        }

        const level = student.level || roster.serviceName;
        return {
            id: enrolmentId ?? `${roster.code}-${index}-${matchKey.slice(0, 12)}`,
            service_name: roster.serviceName,
            code: roster.code,
            day: roster.day,
            time: roster.time,
            location: roster.location,
            schedule: roster.schedule,
            name: student.name,
            phone: student.phone,
            age: student.age,
            instructor: student.instructor || roster.instructor,
            level,
            registered_level: level,
            waitlist: Boolean(student.waitlist),
            class_id: serverClass.id,
            enrolment_id: enrolmentId,
            match_key: matchKey,
        };
    });

    if (!matchOnly) {
        const validRevision = row.revision !== null && Number.isInteger(row.revision) && row.revision >= 0;
        if (!validRevision || bookedIds.size !== input.bookedIndices.length) throw new Error("Invalid class registration.");
    }
    return { id: serverClass.id, students, reviewItems: [...review.values()] };
}

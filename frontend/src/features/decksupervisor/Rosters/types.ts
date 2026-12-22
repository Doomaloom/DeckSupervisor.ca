import type { CustomRoster, Student } from "../../../types/app";

export type RosterGroup = {
    code: string;
    customRosterId?: string;
    serviceName: string;
    // The class level: the saved class edit, else the registered level.
    level: string;
    // The class's service name from the uploaded file, as the level list shows it.
    registeredLevel?: string;
    hasClassEdit?: boolean;
    // Some booked swimmer is on a level other than the class level.
    hasOwnLevels?: boolean;
    // Swimmers arrived from the file on different levels than the class.
    mixedInFile?: boolean;
    time: string;
    instructor: string;
    location: string;
    schedule: string;
    students: Student[];
};

export type RosterListItem = {
    roster: RosterGroup;
    isCustom?: boolean;
};

export type V2ServerClassMeta = {
    id: string;
    code: string;
    level?: string;
    start_time?: string;
    end_time?: string;
    pool_id?: string | null;
    session_instructor_id?: string;
};

export type V2RosterStudent = Student & {
    class_id?: string;
    enrolment_id?: string;
    match_key?: string;
};

export type V2CustomRoster = CustomRoster & {
    weekday?: number | null;
    revision?: number;
    class_ids?: string[];
    enrolment_ids?: string[];
    session_instructor_id?: string | null;
};

export type EnrolmentReviewBannerItem = {
    classId: string;
    code: string;
    matchKey: string;
    reason: string;
    candidateNames: string[];
};

export type FullTimeInstructorPeriod = "allDay" | "am" | "pm";

export type FullTimeInstructorDayAssignments = {
    allDay: string[];
    am: string[];
    pm: string[];
};

export type FullTimeInstructorAssignments = Record<
    string,
    FullTimeInstructorDayAssignments
>;

export type FullTimeRequestReason =
    | ""
    | "conflicting_request"
    | "other"
    | "staff_schedule"
    | "student_not_registered";

export type FullTimeRequestMatchSource = "" | "phone" | "name";

export type FullTimeRequestEntry = {
    id: string;
    firstName: string;
    lastName: string;
    phone: string;
    instructor: string;
    accommodated: boolean;
    reason: FullTimeRequestReason;
    reasonNote: string;
    matchedDay: string;
    matchedCode: string;
    matchedServiceName: string;
    matchedTime: string;
    matchedBy: FullTimeRequestMatchSource;
    matchedRequestCount: number;
    requiresManualReview: boolean;
    manualReviewNote: string;
};

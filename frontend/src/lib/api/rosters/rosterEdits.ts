import { request } from "../../http/request";

export type RosterClassLevelEdit = {
    class_id: string;
    level: string;
};

export type RosterEnrolmentLevelEdit = {
    class_id: string;
    enrolment_id: string;
    level: string;
};

export type RosterEdits = {
    classes: RosterClassLevelEdit[];
    enrolments: RosterEnrolmentLevelEdit[];
};

export const rosterEditsApi = {
    list: (sessionId: string) =>
        request<RosterEdits>(`/api/roster-edits?sessionId=${encodeURIComponent(sessionId)}`),

    setClassLevel: (class_id: string, level: string) =>
        request<void>("/api/roster-edits/level", {
            method: "POST",
            body: { class_id, level },
        }),

    setStudentLevel: (class_id: string, enrolment_id: string, level: string) =>
        request<void>("/api/roster-edits/student", {
            method: "POST",
            body: { class_id, enrolment_id, level },
        }),

    clearClass: (class_id: string) =>
        request<void>("/api/roster-edits/class", {
            method: "DELETE",
            body: { class_id },
        }),

    clearStudent: (class_id: string, enrolment_id: string) =>
        request<void>("/api/roster-edits/student", {
            method: "DELETE",
            body: { class_id, enrolment_id },
        }),
};

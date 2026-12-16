import { request } from "../../http/request";
import { notifyNotesDataWritten } from "../../notesDataEvents";

export function fetchRosterEdits(sessionId: string) {
    return request<{
        rosterEdits: Array<{ code: string; level: string }>;
        studentEdits: Array<
            { code: string; student_name_hash: string; level: string }
        >;
    }>(`/api/roster-edits?sessionId=${encodeURIComponent(sessionId)}`);
}
export function upsertRosterLevelEdit(body: Record<string, unknown>) {
    return request<void>("/api/roster-edits/level", { method: "POST", body }).then((response) => {
        notifyNotesDataWritten("roster-edits");
        return response;
    });
}
export function upsertRosterStudentLevelEdit(body: Record<string, unknown>) {
    return request<void>("/api/roster-edits/student", { method: "POST", body }).then((response) => {
        notifyNotesDataWritten("roster-edits");
        return response;
    });
}
export function deleteRosterStudentLevelEdit(
    sessionId: string,
    code: string,
    studentNameHash: string,
) {
    const params = new URLSearchParams({ sessionId, code, studentNameHash });
    return request<void>(`/api/roster-edits/student?${params.toString()}`, {
        method: "DELETE",
    }).then((response) => {
        notifyNotesDataWritten("roster-edits");
        return response;
    });
}
// Saves the class level (an empty level clears the class edit) and removes
// every swimmer edit for the class in one request.
export function setRosterClassLevel(body: {
    session_id: string;
    code: string;
    level: string;
}) {
    return request<void>("/api/roster-edits/class", { method: "POST", body }).then((response) => {
        notifyNotesDataWritten("roster-edits");
        return response;
    });
}

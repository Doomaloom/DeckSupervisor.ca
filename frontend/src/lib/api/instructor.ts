import { request } from "../http/request";
import { readLessonPlan, writeLessonPlan } from "../cache/lessonPlanCache";
import type { Workout } from "../../shared/workouts/workout";

export type InstructorSession = {
    id: string;
    session_day: string;
    session_season: string | null;
    session_year: number | null;
    location: string | null;
    start_date: string | null;
    end_date: string | null;
    weeks: string[];
    session_start_time24?: string | null;
    session_end_time24?: string | null;
};
export type InstructorClass = {
    id: string;
    session_id: string;
    assignment_id: string;
    instructor: string;
    code: string;
    level: string;
    start_time: string;
    end_time: string;
};
// `signal` is optional: a call without it sends exactly the request it always did.
export function fetchInstructorSessions(signal?: AbortSignal) {
    return request<{ sessions: InstructorSession[] }>(
        "/api/instructor/sessions",
        signal ? { signal } : undefined,
    );
}
export function fetchInstructorClasses(sessionId: string) {
    return request<{ classes: InstructorClass[] }>(
        `/api/instructor/sessions/${encodeURIComponent(sessionId)}/classes`,
    );
}
export type LessonRow = {
    equipment?: string[];
    skill: string;
    activity: string;
    activities?: { kind: "library" | "custom"; text: string }[];
    location: string;
    duration: number;
    workout?: Workout;
};
export type LessonPlan = {
    session_id: string;
    class_id: string;
    week: string;
    rows: LessonRow[];
    curriculum_level?: string | null;
    updated_at: string;
};
export function fetchLessonPlan(
    session: string,
    classId: string,
    week: string,
) {
    return readLessonPlan(session, classId, week, () => request<{ plan: LessonPlan | null }>(
        `/api/instructor/sessions/${encodeURIComponent(session)}/classes/${
            encodeURIComponent(classId)
        }/plans/${encodeURIComponent(week)}`,
    ));
}
export function saveLessonPlan(
    session: string,
    classId: string,
    week: string,
    rows: LessonRow[],
    curriculumLevel?: string | null,
) {
    return writeLessonPlan(session, classId, week, () => request<{ plan: LessonPlan }>(
        `/api/instructor/sessions/${encodeURIComponent(session)}/classes/${
            encodeURIComponent(classId)
        }/plans/${encodeURIComponent(week)}`,
        {
            method: "PUT",
            body: {
                rows,
                ...(curriculumLevel !== undefined
                    ? { curriculum_level: curriculumLevel }
                    : {}),
            },
        },
    ));
}
export type DeviceLessonPlan = LessonPlan & { code: string; instructor: string; level: string };
export function fetchDeviceLessonPlans(sessionId: string) {
    return request<{ plans: DeviceLessonPlan[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/device-lesson-plans`);
}

import { request } from "../../http/request";
import { readLessonPlan, writeLessonPlan } from "../../cache/lessonPlanCache";
import type { Workout } from "../../../shared/workouts/workout";

export type InstructorSession = {
    finalLessonEnd?: string;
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
    windowEnd?: string;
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
export type InstructorSchedule = { sessions: InstructorSession[]; classes?: InstructorClass[] };

export function fetchInstructorSessions(classesFor?: string) {
    // A bad or obsolete deep link still opens the session chooser.
    const query = classesFor && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(classesFor)
        ? `?classesFor=${encodeURIComponent(classesFor)}` : "";
    return request<InstructorSchedule>(`/api/instructor/sessions${query}`);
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
    revision?: number;
};
export function fetchFreshLessonPlan(session: string, classId: string, week: string) {
    return request<{ plan: LessonPlan | null; revision?: number }>(
        `/api/instructor/sessions/${encodeURIComponent(session)}/classes/${encodeURIComponent(classId)}/plans/${encodeURIComponent(week)}`,
    );
}
export function fetchLessonPlan(
    session: string,
    classId: string,
    week: string,
) {
    return readLessonPlan(session, classId, week, () => request<{ plan: LessonPlan | null; revision?: number }>(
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
    revision?: number,
) {
    return writeLessonPlan(session, classId, week, () => request<{ plan: LessonPlan }>(
        `/api/instructor/sessions/${encodeURIComponent(session)}/classes/${
            encodeURIComponent(classId)
        }/plans/${encodeURIComponent(week)}`,
        {
            method: "PUT",
            ...(revision === undefined ? {} : { headers: { "X-Lesson-Plan-Revision": String(revision) } }),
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
export function fetchDeviceLessonPlans(sessionId: string, signal?: AbortSignal) {
    return request<{ plans: DeviceLessonPlan[] }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/device-lesson-plans`,
        signal ? { signal } : undefined,
    );
}

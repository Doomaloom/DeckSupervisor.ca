import { lazy, Suspense, type ReactElement } from "react";

const lessons = () => import("./lessonPlanning");
const results = () => import("./results");
const exportsPage = () => import("../../features/decksupervisor/DeviceExport/DeviceExport.component");
const staffNotes = () => import("../../features/decksupervisor/StaffNotes/StaffNotes.component");
const reviews = () => import("../../features/decksupervisor/FullTime/ReviewPage");
const planner = () => import("../../features/decksupervisor/SessionPlanning/SessionPlanning.component");

// Start the chosen page's code while its account, session and private roster
// checks are still running. Importing the module never starts a data request.
const loaders = new Map<string, () => Promise<unknown>>([
    ["/instructor/activity-library", lessons],
    ["/instructor/lesson-plans", lessons],
    ["/instructor/print", lessons],
    ["/instructor/attendance", results],
    ["/results", results],
    ["/device-exports", exportsPage],
    ["/staff-notes", staffNotes],
    ["/session-planning", planner],
    ["/full-time/schematics", reviews],
    ["/full-time/rosters", reviews],
    ["/full-time/report-cards", reviews],
]);

export function preloadSelectedPage(pathname: string) {
    const load = loaders.get(pathname.toLowerCase().replace(/\/+$/, ""));
    // The actual route handles a failed import if it is still selected.
    if (load) void load().catch(() => {});
}

export const ActivityLibrary = lazy(async () => ({ default: (await lessons()).ActivityLibrary }));
export const LessonPlans = lazy(async () => ({ default: (await lessons()).LessonPlans }));
export const PrintPlans = lazy(async () => ({ default: (await lessons()).PrintPlans }));
export const InstructorPlaceholder = lazy(async () => ({ default: (await results()).Attendance }));
export const SupervisorResults = lazy(async () => ({ default: (await results()).SupervisorResults }));
export const DeviceExportPage = lazy(exportsPage);
export const StaffNotesPage = lazy(staffNotes);
export const ReviewPage = lazy(reviews);
export const SessionPlanningPage = lazy(planner);

export function deferred(element: ReactElement) {
    return <Suspense fallback={<p role="status">Loading page…</p>}>{element}</Suspense>;
}

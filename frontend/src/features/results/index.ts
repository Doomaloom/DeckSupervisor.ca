/**
 * Stable entry points of the Results module.
 *  - SupervisorResults: the /results page (supervisor workspace).
 *  - ResultsView: the shared view; the instructor workspace renders it with ownClassIds and onUploadCsv.
 * InstructorResults lives with the instructor workspace (features/instructor/Attendance/InstructorResults.component.tsx),
 * so the Results module imports nothing from features/instructor.
 */
export {SupervisorResults,ResultsView} from './Results.component';

# F2 area: Instructor

## Module map (lines, before -> after)

| File | Before | After | Owns |
|---|---|---|---|
| `LessonPlans/LessonEditor/LessonEditor.component.tsx` | 513 | 331 | table shell, header, drag/row wiring, modals |
| `LessonPlans/LessonEditor/LessonRowActivities.component.tsx` | new | 159 | activity cell of one row (workout summary, custom/library activities) |
| `LessonPlans/LessonEditor/LessonRowLocation.component.tsx` | new | 31 | pool location tiles of one row |
| `LessonPlans/LessonEditor/LessonRowDragHandle.component.tsx` | new | 53 | reorder handle button of one row |
| `LessonPlans/LessonEditor/LessonEditor.logic.ts` | 434 | 400 | `useLessonEditorLogic` (state, effects, drag, autosave); re-exports `rowsForSave`, `rowActivities` |
| `LessonPlans/LessonEditor/lessonRows.ts` | new | 39 | pure row serialization: `rowsForSave`, `planContent`, `withDefaultWorkout`, `rowActivities` |
| `WorkoutBuilderModal/WorkoutBuilderModal.component.tsx` | 452 | 216 | dialog shell, title/age, section headers, preview |
| `WorkoutBuilderModal/WorkoutSetEditors.component.tsx` | new | 255 | the set editors of one workout section |

Extracted bodies are byte-identical (whitespace aside); only prop wiring was added (`rows.length` became the prop `rowCount`).

## Pinning tests

- Autosave timing (100 ms debounce, in-flight, failure, unmount, class switch), plan cache and storage: `LessonEditor.autosave.characterization.test.tsx`; draft event: `LessonEditor.characterization.test.tsx`.
- Changed week, dropped activities, reorder, navigation through an unsaved draft, dialog behaviour of library and workout builder: `LessonPlans.test.tsx` (drag, cancelled drag, multiple activities, library insert, workout builder, discard guard).
- Instructor session context: `InstructorSessionContext.characterization.test.tsx`, `InstructorSession.test.tsx`, `isolation.test.tsx`.
- Workout presets: `WorkoutBuilderModal/workout.test.ts`.

## Not split, and why

- `useLessonEditorLogic` pointer/drag handlers and effects: closures over state and refs, hook order and callback identity must not change.
- `dragTarget` stays inside the hook because it is part of the returned shape (identity per render).
- `PlanSelection`, `InstructorWorkspace`, `ActivityLibraryBrowser` (under 250 lines each) left alone.

## Inputs for F3-F5 (data ownership)

- Server data: lesson plan rows and curriculum level (`fetchLessonPlan`/`saveLessonPlan`, plus `lessonPlanCache`), instructor sessions and classes (`InstructorSessionContext`).
- Browser-held: selected session id (`instructor-session:<userId>`, unscoped key).
- Local draft: `rows`, `curriculumLevel`, `savedContent`, `dirty` and the `instructor-draft` event; workout builder `draft`.
- Selection/UI: `workoutRow`, `libraryRow`, `drag`, `reorderNotice`, `age`.

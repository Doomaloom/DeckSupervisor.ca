import { useMemo } from "react";
import useInstructorClasses from "../session/useInstructorClasses";
import { createEditorReader } from "./editorReader";

export function useLessonPlansLogic() {
    const { session, classes } = useInstructorClasses();
    // Keep the batch reader across class and week switches. A new schedule
    // or a refreshed assignment list must start a new reader.
    const loadPlan = useMemo(
        () => session && createEditorReader(session, classes.map(course => course.id)),
        [session, classes],
    );
    return { title: "Lesson Plans", loadPlan };
}

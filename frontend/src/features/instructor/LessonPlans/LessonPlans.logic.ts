import { useMemo } from "react";
import useInstructorClasses from "../session/useInstructorClasses";
import { createEditorReader } from "./editorReader";

export function useLessonPlansLogic() {
    const { session, classes, supportsSnapshot } = useInstructorClasses();
    const loadPlan = useMemo(() => session && supportsSnapshot
        ? createEditorReader(session, classes.map(c => c.id)) : undefined,
    [session, classes, supportsSnapshot]);
    return { title: "Lesson Plans", loadPlan };
}

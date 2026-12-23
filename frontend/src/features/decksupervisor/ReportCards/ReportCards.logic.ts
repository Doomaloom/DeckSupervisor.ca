import { useEffect, useMemo, useState } from "react";
import { useCurrentSession } from "../../../app/hooks/useCurrentSession";
import { useDay } from "../../../app/providers/DayContext";
import { getStudentsForDay, onStudentsUpdated } from "../../../lib/storage/storage";
import { buildStudentReportCardSummary } from "./utils";

export function useGuestReportCards() {
    const { selectedDay } = useDay();
    const { sessionId } = useCurrentSession();
    const [revision, refresh] = useState(0);

    useEffect(() => onStudentsUpdated((day, id) => {
        if (day === selectedDay && id === sessionId) refresh(n => n + 1);
    }), [selectedDay, sessionId]);

    // Guest schematic edits are already reflected in this local roster.
    // Keep only the summary in the view and refresh it on a roster change.
    return useMemo(() => {
        const students = getStudentsForDay(selectedDay, sessionId);
        return {
            selectedDay,
            hasStudents: students.length > 0,
            ...buildStudentReportCardSummary(students),
        };
    }, [selectedDay, sessionId, revision]);
}

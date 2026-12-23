import { useMemo, useState } from "react";
import { showAppNotice } from "../../../lib/browser/appNotice";
import { SLOT_HEIGHT_REM, SLOT_MINUTES } from "../../../shared/schedule/constants";
import { buildTimeLabels } from "../../../shared/schedule/time";
import { useSchematicBoard } from "./hooks/useSchematicBoard";
import type { SchematicBoardProps } from "./SchematicBoard/SchematicBoard.logic";
import { courseKey, type Course } from "./types";
import type { StoredCourseLayout } from "./utils/layout";

export function pageWidthForSchematic(columnCount: number) {
    const preferredWidthRem = 8 + columnCount * 8;
    return `min(calc(100% + 1rem), max(min(100%, 72rem), ${preferredWidthRem}rem))`;
}

function timeGrid(courses: Course[]) {
    const first = courses.reduce<Course | undefined>((earliest, course) =>
        !earliest || course.startMinutes < earliest.startMinutes ? course : earliest, undefined);
    const last = courses.reduce((end, course) => course.endTime > end ? course.endTime : end, "00:00");
    const timeLabels = buildTimeLabels(first?.startTime ?? "", last);
    const start = first?.startMinutes ?? 0;
    return {
        timeLabels,
        scheduleStartMinutes: start - start % SLOT_MINUTES,
        scheduleHeightRem: Math.max(1, timeLabels.length) * SLOT_HEIGHT_REM,
    };
}

type Instructor = { id: string; name: string };

function instructorChoices(roster: Instructor[] = []) {
    const counts = new Map<string, number>();
    for (const { name } of roster) counts.set(name, (counts.get(name) ?? 0) + 1);
    return roster.map(({ id, name }, index) => {
        const slot = `Instructor ${index + 1}`;
        const label = !name.trim() ? slot : counts.get(name) === 1 ? name : `${name} (${slot})`;
        return { id, name, label };
    });
}

type EditorOptions = {
    courses: Course[];
    storedLayout: StoredCourseLayout | null;
    instructorRoster?: Instructor[];
    cover?: boolean;
    readOnly: boolean;
    taskBusy?: boolean;
    isSaving: () => boolean;
};

// Both guest CSVs and saved sessions use the same board. Their adapters
// supply the courses and persist edits in their own storage formats.
export function useSchematicEditor({
    courses, storedLayout, instructorRoster, cover, readOnly, taskBusy, isSaving,
}: EditorOptions) {
    const layout = useSchematicBoard({ courses, storedLayout, instructorRoster });
    const { columns, instructorIds, instructors, layoutVersion } = layout;
    const grid = useMemo(() => timeGrid(courses), [courses]);
    const instructorOptions = useMemo(() => instructorChoices(instructorRoster), [instructorRoster]);

    // Only persisted fields count as edits. A roster count refresh or a drag
    // in progress must leave the last saved snapshot intact.
    const snapshot = JSON.stringify([
        columns.map(column => column.map(courseKey)),
        instructorIds,
        cover === undefined ? instructors : cover,
    ]);
    const [saved, setSaved] = useState({ version: layoutVersion, snapshot });
    if (saved.version !== layoutVersion) setSaved({ version: layoutVersion, snapshot });
    const hasUnsavedChanges = saved.version === layoutVersion && saved.snapshot !== snapshot;
    function markSaved() {
        setSaved({ version: layoutVersion, snapshot });
    }

    function canChange() {
        if (readOnly || taskBusy) return false;
        if (!isSaving()) return true;
        showAppNotice("Please wait for the schedule to finish saving.", "info");
        return false;
    }

    const board = {
        ...grid,
        columns,
        instructors,
        instructorIds,
        instructorOptions,
        lockedInstructors: layout.lockedInstructors,
        selectedCourseCodes: layout.selectedCourseCodes,
        draggedCourseCodes: layout.draggedCourseCodes,
        draggedColumnIndex: layout.draggedColumnIndex,
        readOnly,
        onAddColumn: readOnly ? undefined : () => {
            if (canChange()) layout.addTemporaryColumn();
        },
        onRemoveColumn: readOnly ? undefined : index => {
            if (canChange()) layout.removeEmptyColumn(index);
        },
        onInstructorChange: (index, value) => {
            if (canChange()) layout.setInstructorAt(index, value);
        },
        onCourseSelect: (course, index) => {
            if (!readOnly) layout.toggleCourseSelection(course, index);
        },
        onColumnDrop: index => {
            if (canChange()) layout.handleDrop(index);
        },
        onCourseDrop: (course, index) => {
            if (canChange()) layout.handleDropOnCourse(course, index);
        },
        onCourseDragStart: (course, index) => {
            if (canChange()) layout.handleDragStart(course, index);
        },
    } satisfies Omit<SchematicBoardProps, "sessionLabel">;

    return { board, assignmentIds: layout.assignmentIds, hasUnsavedChanges, markSaved };
}

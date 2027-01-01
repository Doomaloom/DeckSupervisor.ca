import { courseKey } from "../types";
import { useEffect, useRef, useState } from "react";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import type { Course, DragState } from "../types";
import { canPlaceCourses, canReplaceByStart, canSwapSingleCourses, findContiguousSwapIndices, } from "../utils/drag";
import { clearSelectionAndDrag, findSwapCandidatesForBlock, sortCoursesByStart, } from "../utils/boardMoves";
import { createRequestAwareLayout, getLockedInstructorForColumn, type StoredCourseLayout, } from "../utils/layout";

type UseSchematicBoardArgs = {
    courses: Course[];
    storedLayout?: StoredCourseLayout | null;
    allowStoredEmptyColumns?: boolean;
    instructorRoster?: { id: string; name: string }[];
};

export function useSchematicBoard({
    courses,
    storedLayout = null,
    allowStoredEmptyColumns = true,
    instructorRoster,
}: UseSchematicBoardArgs) {
    const [columns, setColumns] = useState<Course[][]>([]);
    const [assignmentIds, setAssignmentIds] = useState<string[]>([]);
    const [instructors, setInstructors] = useState<string[]>([]);
    const [instructorIds, setInstructorIds] = useState<(string | null)[]>([]);
    const [lockedInstructors, setLockedInstructors] = useState<string[]>([]);
    const [dragged, setDragged] = useState<DragState | null>(null);
    // Bumped on every rebuild from stored data, so callers can tell user edits from reloads.
    const [layoutVersion, setLayoutVersion] = useState(0);
    const [selectedCourseCodes, setSelectedCourseCodes] = useState<string[]>(
        [],
    );
    const extraEmptyColumns = useRef(0);
    const removedBaseColumns = useRef(new Set<number>());
    const baseColumnCount = useRef(0);
    const resetKey = JSON.stringify([allowStoredEmptyColumns, storedLayout]);
    const previousLayoutKey = useRef(resetKey);

    useEffect(() => {
        if (previousLayoutKey.current !== resetKey) {
            extraEmptyColumns.current = 0;
            removedBaseColumns.current.clear();
            previousLayoutKey.current = resetKey;
        }
        const storedKeys = storedLayout?.classIds ??
            storedLayout?.codes?.map((codes) => codes.split(",")) ?? [];
        const storedInstructorByKey = new Map(
            storedKeys.flatMap((keys, index) =>
                keys.filter(Boolean).map((code) =>
                    [code, storedLayout?.instructorIds?.[index]] as const
                )
            ),
        );
        const effectiveCourses = instructorRoster
            ? courses.map((course) => {
                if (course.confirmedInstructorId !== undefined) return course;
                const storedId = storedInstructorByKey.get(courseKey(course));
                if (storedId !== undefined) {
                    const row = instructorRoster.find((entry) =>
                        entry.id === storedId
                    );
                    return row && course.isLockedToInstructor
                        ? { ...course, assignedInstructor: row.name }
                        : {
                            ...course,
                            assignedInstructor: "",
                            isLockedToInstructor: false,
                        };
                }
                const matches = instructorRoster.filter((row) =>
                    row.name && row.name === course.assignedInstructor
                );
                return matches.length !== 1
                    ? {
                        ...course,
                        assignedInstructor: "",
                        isLockedToInstructor: false,
                    }
                    : course;
            })
            : courses;
        const layout = createRequestAwareLayout(effectiveCourses, storedLayout);
        baseColumnCount.current = layout.columns.length;
        // Keep the original indices so hiding an empty column cannot shift a later
        // instructor or assignment ID onto another column. Show a removed column
        // again if a rebuild places a class in it.
        const visibleBaseIndices = layout.columns.map((_, index) => index)
            .filter((index) =>
                !removedBaseColumns.current.has(index) ||
                layout.columns[index].length > 0
            );
        const baseInstructors = visibleBaseIndices.map((index) =>
            layout.instructors[index]
        );
        const baseLockedInstructors = visibleBaseIndices.map((index) =>
            layout.lockedInstructors[index]
        );
        layout.columns = visibleBaseIndices.map((index) => layout.columns[index]);
        layout.instructors = baseInstructors;
        layout.lockedInstructors = baseLockedInstructors;
        for (let index = 0; index < extraEmptyColumns.current; index += 1) {
            layout.columns.push([]);
            layout.instructors.push("");
            layout.lockedInstructors.push("");
        }
        setAssignmentIds(
            [
                ...visibleBaseIndices.map((index) =>
                    storedLayout?.assignmentIds?.[index] ?? crypto.randomUUID()
                ),
                ...Array.from(
                    { length: extraEmptyColumns.current },
                    () => crypto.randomUUID(),
                ),
            ],
        );
        setColumns(layout.columns);
        const ids = visibleBaseIndices.map((index, visibleIndex) => {
            const confirmed = layout.columns[visibleIndex].find(course => course.confirmedInstructorId !== undefined);
            if (confirmed) return confirmed.confirmedInstructorId ?? null;
            if (
                storedLayout?.instructorIds &&
                index < storedLayout.instructorIds.length
            ) return storedLayout.instructorIds[index];
            const matches = instructorRoster?.filter((row) =>
                row.name && row.name === baseInstructors[visibleIndex]
            ) ?? [];
            return matches.length === 1 ? matches[0].id : null;
        });
        setInstructorIds([
            ...ids,
            ...Array.from({ length: extraEmptyColumns.current }, () => null),
        ]);
        setInstructors(
            instructorRoster
                ? layout.columns.map((_, index) =>
                    instructorRoster.find((row) => row.id === ids[index])?.name ??
                    ""
                )
                : layout.instructors,
        );
        setLockedInstructors(layout.lockedInstructors);
        setLayoutVersion((version) => version + 1);
    }, [
        courses,
        resetKey,
        instructorRoster,
    ]);

    useEffect(() => {
        setSelectedCourseCodes((current) =>
            current.filter((code) =>
                courses.some((course) => courseKey(course) === code)
            )
        );
        setDragged((current) => {
            if (!current) {
                return null;
            }
            const nextCodes = current.codes.filter((code) =>
                courses.some((course) => courseKey(course) === code)
            );
            if (nextCodes.length === 0) {
                return null;
            }
            return { ...current, codes: nextCodes };
        });
    }, [courses]);

    const toggleCourseSelection = (course: Course, columnIndex: number) => {
        if (course.isLockedToInstructor) {
            setSelectedCourseCodes([courseKey(course)]);
            return;
        }
        setSelectedCourseCodes((current) => {
            if (current.includes(courseKey(course))) {
                return current.filter((code) => code !== courseKey(course));
            }
            const selectionIsFromSameColumn = current.length > 0 &&
                current.every((code) =>
                    (columns[columnIndex] ?? []).some((entry) =>
                        courseKey(entry) === code
                    )
                );
            if (!selectionIsFromSameColumn) {
                return [courseKey(course)];
            }
            return [...current, courseKey(course)];
        });
    };

    const handleDragStart = (
        course: Course,
        columnIndex: number,
    ) => {
        if (course.isLockedToInstructor) {
            return;
        }
        const selectedInSameColumn = selectedCourseCodes.length > 0 &&
            selectedCourseCodes.includes(courseKey(course)) &&
            selectedCourseCodes.every((code) =>
                (columns[columnIndex] ?? []).some((entry) =>
                    courseKey(entry) === code
                )
            )
            ? selectedCourseCodes
            : null;
        const nextDragged = selectedInSameColumn
            ? { codes: selectedInSameColumn, columnIndex }
            : clearSelectionAndDrag(course, columnIndex);

        setSelectedCourseCodes(selectedInSameColumn ?? []);
        setDragged(nextDragged);
    };

    const handleDrop = (columnIndex: number) => {
        if (!dragged) {
            return;
        }
        setColumns((current) => {
            const next = current.map((column) => [...column]);
            const sourceColumn = next[dragged.columnIndex];
            const movingCourses = sortCoursesByStart(
                sourceColumn.filter((course) =>
                    dragged.codes.includes(courseKey(course))
                ),
            );
            if (
                movingCourses.length !== dragged.codes.length ||
                movingCourses.some((course) => course.isLockedToInstructor)
            ) {
                return current;
            }
            next[dragged.columnIndex] = sourceColumn.filter((course) =>
                !dragged.codes.includes(courseKey(course))
            );
            const targetColumn = next[columnIndex];
            if (dragged.columnIndex === columnIndex) {
                next[columnIndex] = sortCoursesByStart([
                    ...targetColumn,
                    ...movingCourses,
                ]);
                return next;
            }
            if (!canPlaceCourses(targetColumn, movingCourses)) {
                const swapCourses = findSwapCandidatesForBlock(
                    next[dragged.columnIndex],
                    targetColumn,
                    movingCourses,
                );
                if (swapCourses.length === 0) {
                    return current;
                }
                next[columnIndex] = sortCoursesByStart(
                    targetColumn.filter((course) =>
                        !swapCourses.some((entry) => courseKey(entry) === courseKey(course))
                    ).concat(movingCourses),
                );
                next[dragged.columnIndex] = sortCoursesByStart([
                    ...next[dragged.columnIndex],
                    ...swapCourses,
                ]);
                return next;
            }
            next[columnIndex] = sortCoursesByStart([
                ...targetColumn,
                ...movingCourses,
            ]);
            return next;
        });
        setDragged(null);
        setSelectedCourseCodes([]);
    };

    const handleDropOnCourse = (
        targetCourse: Course,
        targetColumnIndex: number,
    ) => {
        if (!dragged) {
            return;
        }
        if (
            dragged.columnIndex === targetColumnIndex &&
            dragged.codes.includes(courseKey(targetCourse))
        ) {
            setDragged(null);
            return;
        }
        if (dragged.codes.length > 1) {
            handleDrop(targetColumnIndex);
            return;
        }

        setColumns((current) => {
            const next = current.map((column) => [...column]);
            const sourceColumn = next[dragged.columnIndex];
            const sourceIndex = sourceColumn.findIndex((course) =>
                courseKey(course) === dragged.codes[0]
            );
            const targetColumn = next[targetColumnIndex];
            const targetIndex = targetColumn.findIndex((course) =>
                courseKey(course) === courseKey(targetCourse)
            );
            if (sourceIndex === -1 || targetIndex === -1) {
                return current;
            }

            const [sourceCourse] = sourceColumn.splice(sourceIndex, 1);
            if (
                sourceCourse.isLockedToInstructor ||
                targetColumn[targetIndex].isLockedToInstructor
            ) {
                sourceColumn.splice(sourceIndex, 0, sourceCourse);
                return current;
            }

            const swapIndices = findContiguousSwapIndices(
                targetColumn,
                sourceCourse,
            );
            if (swapIndices.length > 0) {
                const swapCourses = swapIndices.map((index) =>
                    targetColumn[index]
                );
                if (!canPlaceCourses(sourceColumn, swapCourses)) {
                    sourceColumn.splice(sourceIndex, 0, sourceCourse);
                    return current;
                }
                const removed = swapIndices
                    .slice()
                    .sort((left, right) => right - left)
                    .map((index) => targetColumn.splice(index, 1)[0]);
                sourceColumn.push(...removed);
                targetColumn.push(sourceCourse);
                next[dragged.columnIndex] = sortCoursesByStart(sourceColumn);
                next[targetColumnIndex] = sortCoursesByStart(targetColumn);
                return next;
            }

            if (canReplaceByStart(targetColumn, sourceCourse, targetIndex)) {
                const destinationCourse = targetColumn[targetIndex];
                if (
                    !destinationCourse ||
                    !canPlaceCourses(sourceColumn, [destinationCourse])
                ) {
                    sourceColumn.splice(sourceIndex, 0, sourceCourse);
                    return current;
                }
                targetColumn.splice(targetIndex, 1);
                sourceColumn.push(destinationCourse);
                targetColumn.push(sourceCourse);
                next[dragged.columnIndex] = sortCoursesByStart(sourceColumn);
                next[targetColumnIndex] = sortCoursesByStart(targetColumn);
                return next;
            }

            const destinationCourse = targetColumn[targetIndex];
            if (
                !destinationCourse ||
                !canSwapSingleCourses(
                    sourceColumn,
                    targetColumn,
                    sourceCourse,
                    destinationCourse,
                )
            ) {
                sourceColumn.splice(sourceIndex, 0, sourceCourse);
                return current;
            }
            targetColumn.splice(targetIndex, 1);
            sourceColumn.push(destinationCourse);
            targetColumn.push(sourceCourse);
            next[dragged.columnIndex] = sortCoursesByStart(sourceColumn);
            next[targetColumnIndex] = sortCoursesByStart(targetColumn);
            return next;
        });
        setDragged(null);
        setSelectedCourseCodes([]);
    };

    const addTemporaryColumn = () => {
        extraEmptyColumns.current += 1;
        setAssignmentIds((current) => [...current, crypto.randomUUID()]);
        setColumns((current) => [...current, []]);
        setInstructors((current) => [...current, ""]);
        setInstructorIds((current) => [...current, null]);
        setLockedInstructors((current) => [...current, ""]);
    };

    const removeEmptyColumn = (index: number) => {
        if (
            !columns[index] || columns[index].length > 0 ||
            instructors[index]?.trim() || instructorIds[index] ||
            lockedInstructors[index]?.trim()
        ) return;

        const visibleBaseCount = columns.length - extraEmptyColumns.current;
        if (index >= visibleBaseCount) {
            extraEmptyColumns.current -= 1;
        } else {
            const baseIndex = Array.from(
                { length: baseColumnCount.current },
                (_, baseIndex) => baseIndex,
            ).filter((baseIndex) =>
                !removedBaseColumns.current.has(baseIndex)
            )[index];
            if (baseIndex !== undefined) {
                removedBaseColumns.current.add(baseIndex);
            }
        }
        setAssignmentIds((current) => current.filter((_, i) => i !== index));
        setColumns((current) => current.filter((_, i) => i !== index));
        setInstructors((current) => current.filter((_, i) => i !== index));
        setInstructorIds((current) => current.filter((_, i) => i !== index));
        setLockedInstructors((current) =>
            current.filter((_, i) => i !== index)
        );
        setDragged((current) =>
            current && current.columnIndex > index
                ? { ...current, columnIndex: current.columnIndex - 1 }
                : current
        );
    };

    const setInstructorAt = (index: number, value: string) => {
        const name = instructorRoster
            ? instructorRoster.find((row) => row.id === value)?.name ?? ""
            : value;
        const lockedInstructor = getLockedInstructorForColumn(
            columns[index] ?? [],
        );
        if (lockedInstructor && (name !== lockedInstructor ||
            columns[index].some(course => course.confirmedInstructorId !== undefined && value !== course.confirmedInstructorId))) {
            showAppNotice(
                `This column is locked to ${lockedInstructor} because it contains a requested class.`,
                "info",
            );
            return;
        }
        setInstructors((current) => {
            const next = [...current];
            next[index] = lockedInstructor || name;
            return next;
        });
        setInstructorIds((current) =>
            current.map((id, i) => i === index ? value || null : id)
        );
    };

    return {
        layoutVersion,
        assignmentIds,
        instructorIds,
        columns,
        instructors,
        lockedInstructors,
        selectedCourseCodes,
        draggedCourseCodes: dragged?.codes ?? [],
        draggedColumnIndex: dragged?.columnIndex ?? null,
        toggleCourseSelection,
        handleDragStart,
        handleDrop,
        handleDropOnCourse,
        addTemporaryColumn,
        removeEmptyColumn,
        setInstructorAt,
    };
}

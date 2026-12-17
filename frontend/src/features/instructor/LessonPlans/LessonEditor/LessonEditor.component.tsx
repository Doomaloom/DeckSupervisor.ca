import EquipmentPicker from "./EquipmentPicker/EquipmentPicker.component";
import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { ActionButton, Notice, Select, } from "../../../../general-components";
import { workoutText } from "../../../../shared/workouts/workout";
import ActivityLibraryModal from "../../ActivityLibrary/ActivityLibraryModal/ActivityLibraryModal.component";
import { activityText } from "../../ActivityLibrary/activityLibrary";
import LessonRowActivities from "./LessonRowActivities.component";
import LessonRowDragHandle from "./LessonRowDragHandle.component";
import LessonRowLocation from "./LessonRowLocation.component";
import DurationPicker from "./DurationPicker/DurationPicker.component";
import WorkoutBuilderModal from "./WorkoutBuilderModal/WorkoutBuilderModal.component";
import { curriculumLevels, findPlanningSkill, isWorkoutSkill } from "../../../../workflows/swimming/curriculum/planning/lessonSkills";
import { rowActivities, useLessonEditorLogic } from "./LessonEditor.logic";
export function LessonEditor(props: {
    sessionId: string;
    classId: string;
    week: string;
    level: string;
    lessonDuration: number;
}) {
    const viewModel = useLessonEditorLogic(props);
    if (viewModel.view === "loading") {
        return <p role="status">Loading saved lesson plan…</p>;
    }
    if (viewModel.view === "loadError") {
        const { error, setRetry } = viewModel;
        return (
            <Notice tone="danger" role="alert">
                {error}{" "}
                <ActionButton onClick={() => setRetry((v) => v + 1)}>
                    Retry
                </ActionButton>
            </Notice>
        );
    }
    const {
        conflict, resolveConflict, retryConflict,
        handleRowPointerUp,
        handleRowPointerMove,
        handleRowPointerDown,
        handleRowKeyDown,
        error,
        assignedLevel,
        curriculumLevel,
        setError,
        setCurriculumLevel,
        dragHelpId,
        reorderNotice,
        tableRef,
        totalDuration,
        lessonDuration,
        missing,
        rows,
        drag,
        dropPending,
        cancelDrag,
        selectedLevel,
        changeSkill,
        skills,
        setWorkoutRow,
        edit,
        editActivities,
        setLibraryRow,
        setRows,
        libraryRow,
        workoutRow,
    } = viewModel;
    return (
        <div className="flex flex-col gap-4">
            {conflict && (
                <Notice tone="danger" role="alert">
                    <p>Another editor changed this plan. Autosave is paused. Your draft is below.</p>
                    {conflict === "loading" ? <p>Loading the latest plan…</p> :
                        conflict === "failed" ? (
                            <ActionButton onClick={retryConflict}>Retry loading the latest plan</ActionButton>
                        ) : (
                            <>
                                <p>Saved revision {conflict.revision} {conflict.level}</p>
                                {conflict.rows.length === 0 && <p>No saved activities.</p>}
                                <ol className="list-decimal pl-6">
                                    {conflict.rows.map((row, index) => (
                                        <li key={index} className="whitespace-pre-wrap break-words">
                                            {[row.skill, row.activity, row.location, row.equipment?.join(", "), row.duration + " min"].filter(Boolean).join(" · ")}
                                        </li>
                                    ))}
                                </ol>
                                <ActionButton onClick={() => resolveConflict("draft")}>Replace saved plan with my draft</ActionButton>
                                <ActionButton onClick={() => resolveConflict("saved")}>Discard my draft and use saved plan</ActionButton>
                            </>
                        )}
                </Notice>
            )}
            {error && (
                <Notice tone="danger" role="alert">
                    {error} Your draft is retained.
                </Notice>
            )}
            <fieldset className="min-w-0 space-y-4">
                {!assignedLevel && (
                    <label className="mb-4 flex flex-col gap-2 text-sm font-semibold">
                        Curriculum level{" "}
                        <Select
                            aria-label="Curriculum level"
                            required
                            className="max-w-full max-lg:text-base"
                            value={curriculumLevel}
                            onChange={(e) => {
                                setError("");
                                setCurriculumLevel(e.target.value);
                            }}
                        >
                            <option value="">Select curriculum level</option>
                            {curriculumLevels.map((l) => (
                                <option key={l.id} value={l.id}>
                                    {l.name}
                                </option>
                            ))}
                        </Select>
                    </label>
                )}
                <p id={dragHelpId} className="sr-only">
                    Drag to reorder, or use the up and down arrow keys.
                </p>
                <p role="status" className="sr-only">{reorderNotice}</p>
                <p className="text-sm lg:hidden">
                    Scroll the activity table sideways to edit pool location,
                    duration, and row order.
                </p>
                <div
                    className="overflow-x-auto rounded-2xl border border-secondary/20 bg-accent text-secondary shadow-sm relative"
                    tabIndex={0}
                    role="region"
                    aria-label="Scrollable activity table"
                >
                    <table
                        ref={tableRef}
                        className="w-full min-w-[1160px] border-collapse text-center"
                    >
                        <thead className="bg-primary text-accent">
                            <tr>
                                <th className="w-12">
                                    <span className="sr-only">Reorder</span>
                                </th>
                                {[
                                    "Skill",
                                    "Activity / drill",
                                    "Pool location",
                                    "Equipment required",
                                ].map((h) => (
                                    <th
                                        key={h}
                                        className="border-b border-secondary/20 p-3 align-middle"
                                    >
                                        {h}
                                    </th>
                                ))}
                                <th scope="col" className="border-b border-secondary/20 p-3 align-middle">
                                    <span className="sr-only">Duration: </span>
                                    <span className="block whitespace-nowrap">
                                        {totalDuration}{lessonDuration > 0 ? ` / ${lessonDuration}` : ""} min planned
                                    </span>
                                </th>
                                <th className="w-14">
                                    <span className="sr-only">Delete</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {missing && rows.length === 0 && (
                                <tr>
                                    <td
                                        colSpan={7}
                                        className="border-b border-secondary/20 bg-bg px-4 py-8 text-center text-sm text-secondary/70 max-lg:text-left"
                                    >
                                        No lesson plan saved for this week.
                                        Opening this editor creates no record.
                                    </td>
                                </tr>
                            )}
                            {rows.map((row, i) => {
                                const dragged = drag?.from === i;
                                const selectedLocation = row.location.startsWith("Lane")
                                    ? "Lane"
                                    : row.location;
                                const shift = drag && !dragged &&
                                    ((drag.from < i && i <= drag.to)
                                        ? -drag.height
                                        : (drag.to <= i && i < drag.from)
                                            ? drag.height
                                            : 0);
                                return (
                                    <tr
                                        key={i}
                                        data-row-index={i}
                                        style={{
                                            transform: dragged
                                                ? `translate3d(0, ${drag.offsetY}px, 0)`
                                                : shift
                                                    ? `translate3d(0, ${shift}px, 0)`
                                                    : undefined,
                                        }}
                                        className={dragged
                                            ? `relative z-10 bg-accent shadow-xl ring-2 ring-primary ${drag.settling
                                                ? "transition-transform duration-200 ease-out motion-reduce:transition-none"
                                                : ""
                                            }`
                                            : drag
                                                ? "transition-transform duration-200 ease-out motion-reduce:transition-none"
                                                : undefined}
                                    >
                                        <td className="border-b border-secondary/20 p-3 align-middle">
                                            <LessonRowDragHandle
                                                i={i}
                                                rowCount={rows.length}
                                                dragHelpId={dragHelpId}
                                                handleRowKeyDown={handleRowKeyDown}
                                                handleRowPointerDown={handleRowPointerDown}
                                                handleRowPointerMove={handleRowPointerMove}
                                                handleRowPointerUp={handleRowPointerUp}
                                                cancelDrag={cancelDrag}
                                                dropPending={dropPending}
                                            />
                                        </td>
                                        <td className="border-b border-secondary/20 p-3 align-middle">
                                            <Select
                                                title={row.skill || undefined}
                                                aria-label={`Skill ${i + 1}`}
                                                className="mx-auto w-full min-w-40 max-w-xs text-center max-lg:text-base"
                                                disabled={!selectedLevel}
                                                value={row.skill}
                                                onChange={(e) =>
                                                    changeSkill(
                                                        i,
                                                        e.target.value,
                                                    )}
                                            >
                                                <option value="">
                                                    {selectedLevel
                                                        ? "Select skill"
                                                        : "Choose curriculum level first"}
                                                </option>
                                                {row.skill &&
                                                    !skills.some((skill) =>
                                                        skill.name === row.skill
                                                    ) && (
                                                        <option value={row.skill}>
                                                            {findPlanningSkill(selectedLevel, row.skill)?.compactName || row.skill}{" "}
                                                            (saved skill)
                                                        </option>
                                                    )}
                                                {skills.map((skill) => (
                                                    <option
                                                        key={skill.id}
                                                        value={skill.name}
                                                    >
                                                        {skill.compactName}
                                                    </option>
                                                ))}
                                            </Select>
                                        </td>
                                        <td className="border-b border-secondary/20 p-3 align-middle">
                                            <LessonRowActivities row={row} i={i} edit={edit} editActivities={editActivities} setWorkoutRow={setWorkoutRow} setLibraryRow={setLibraryRow} />
                                        </td>
                                        <td className="border-b border-secondary/20 p-3 align-middle">
                                            <LessonRowLocation i={i} selectedLocation={selectedLocation} edit={edit} />
                                        </td>
                                        <td className="border-b border-secondary/20 p-3 align-middle">
                                            <EquipmentPicker value={row.equipment} rowNumber={i + 1} onChange={equipment => edit(i, { equipment })} />
                                        </td>
                                        <td className="border-b border-secondary/20 p-3 align-middle">
                                            <DurationPicker
                                                value={row.duration}
                                                rowNumber={i + 1}
                                                onChange={(duration) =>
                                                    edit(i, { duration })}
                                            />
                                        </td>
                                        <td className="relative w-14 border-b border-secondary/20 p-0">
                                            <button
                                                type="button"
                                                aria-label={`Delete row ${i + 1
                                                    }`}
                                                className="absolute inset-0 flex h-full w-full items-center justify-center bg-danger text-accent transition-colors hover:bg-dangerHover focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                                                onClick={() => {
                                                    setError("");
                                                    setRows((current) =>
                                                        current.filter((
                                                            _,
                                                            index,
                                                        ) => index !== i)
                                                    );
                                                }}
                                            >
                                                <XMarkIcon className="h-6 w-6" aria-hidden="true" />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                            <tr className="border-t border-secondary/20">
                                <td colSpan={7} className="p-0">
                                    <button
                                        type="button"
                                        disabled={rows.length >= 200}
                                        className="flex w-full items-center justify-center max-lg:justify-start gap-2 bg-bg px-4 py-3 text-sm font-semibold text-secondary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-bg"
                                        onClick={() => {
                                            setError("");
                                            setRows((current) => [...current, {
                                                skill: "",
                                                activity: "",
                                                location: "Lane",
                                                duration: 5,
                                            }]);
                                        }}
                                    >
                                        <PlusIcon className="h-4 w-4" aria-hidden="true" />
                                        Add activity
                                    </button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <div className="h-3 w-full min-w-[1160px] bg-primary" aria-hidden="true" />
                </div>
            </fieldset>
            {libraryRow !== null && rows[libraryRow] && (
                <ActivityLibraryModal
                    selectedSkill={findPlanningSkill(selectedLevel, rows[libraryRow].skill)}
                    onClose={() => setLibraryRow(null)}
                    onUse={(activity) => {
                        editActivities(libraryRow, [
                            ...rowActivities(rows[libraryRow]),
                            { kind: "library", text: activityText(activity) },
                        ]);
                        setLibraryRow(null);
                    }}
                />
            )}
            {workoutRow !== null && rows[workoutRow] &&
                isWorkoutSkill(rows[workoutRow].skill) && (
                    <WorkoutBuilderModal
                        onClose={() => setWorkoutRow(null)}
                        onUse={(workout) => {
                            edit(workoutRow, {
                                workout,
                                activity: workoutText(workout),
                                activities: undefined,
                            });
                            setWorkoutRow(null);
                        }}
                    />
                )}
        </div>
    );
}

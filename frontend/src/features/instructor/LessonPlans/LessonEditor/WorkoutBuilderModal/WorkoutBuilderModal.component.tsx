import { createPortal } from "react-dom";

import { ActionButton, Notice, Select, TextInput, } from "../../../../../general-components";

import { newSet, sectionDistance, sectionLabels, type Workout, workoutDistance, workoutError, workoutSections, workoutText } from "../../../../../shared/workouts/workout";

import WorkoutSetEditors from "./WorkoutSetEditors.component";
import { useWorkoutBuilderModalLogic } from "./WorkoutBuilderModal.logic";
import { workoutAgeRanges, workoutComponentPresets } from "./workoutPresets";
export default function WorkoutBuilderModal(props: {
    initialWorkout?: Workout;
    onUse: (workout: Workout) => void;
    onClose: () => void;
}) {
    const viewModel = useWorkoutBuilderModalLogic(props);
    const {
        dialogRef,
        titleId,
        close,
        draft,
        setError,
        setDraft,
        age,
        setAge,
        update,
        edit,
        setCount,
        error,
        onUse,
    } = viewModel;
    return createPortal(
        <dialog
            ref={dialogRef}
            aria-labelledby={titleId}
            onCancel={(event) => {
                event.preventDefault();
                close();
            }}
            className="m-auto scroll-pt-28 max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-5xl overflow-y-auto overscroll-contain rounded-2xl border border-secondary/20 bg-bg p-0 text-secondary shadow-xl backdrop:bg-black/50"
        >
            <div className="[@media(min-height:32rem)]:sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-secondary/20 bg-bg p-4 md:px-6">
                <h2 id={titleId} className="text-xl sm:text-2xl font-semibold">
                    Workout builder
                </h2>
                <ActionButton
                    className="max-lg:min-h-11"
                    variant="outline"
                    onClick={close}
                    aria-label="Close workout builder"
                >
                    Close
                </ActionButton>
            </div>
            <div className="space-y-6 p-4 md:p-6">
                <p>
                    Choose a PDF preset or create custom sets for each part of
                    your workout. Presets can be edited.
                </p>
                <div className="grid gap-4 md:grid-cols-2">
                    <label className="space-y-2 text-sm font-semibold">
                        Workout title<TextInput
                            className="block w-full max-lg:text-base"
                            maxLength={200}
                            value={draft.title}
                            onChange={(event) => {
                                setError("");
                                setDraft({
                                    ...draft,
                                    title: event.target.value,
                                });
                            }}
                        />
                    </label>
                    <label className="space-y-2 text-sm font-semibold">
                        Preset age range<Select
                            className="block w-full max-lg:text-base"
                            value={age}
                            onChange={(event) => setAge(event.target.value)}
                        >
                            <option>All</option>
                            {workoutAgeRanges.map((value) => (
                                <option key={value}>{value}</option>
                            ))}
                        </Select>
                    </label>
                </div>
                {workoutSections.map((section) => (
                    <section
                        key={section}
                        aria-label={sectionLabels[section]}
                        className="space-y-4 rounded-2xl border border-secondary/20 bg-accent p-4"
                    >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h3 className="text-xl font-semibold">
                                {sectionLabels[section]}
                            </h3>
                            <span>
                                {sectionDistance(draft.sections[section]) || 0}
                                {" "}
                                m
                            </span>
                        </div>
                        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
                            <label className="min-w-0 flex-1 space-y-1 text-sm font-semibold">
                                Choose {sectionLabels[section].toLowerCase()}
                                {" "}
                                preset<Select
                                    className="block w-full max-lg:text-base"
                                    value=""
                                    onChange={(event) => {
                                        const preset = workoutComponentPresets.find((
                                            value,
                                        ) => value.id === event.target.value);
                                        if (
                                            !preset ||
                                            (draft.sections[section].length >
                                                0 &&
                                                !window.confirm(
                                                    `Replace the sets in ${sectionLabels[section]
                                                        .toLowerCase()
                                                    }?`,
                                                ))
                                        ) return;
                                        update(
                                            section,
                                            structuredClone(preset.sets),
                                        );
                                    }}
                                >
                                    <option value="">
                                        Select a PDF preset
                                    </option>
                                    {workoutComponentPresets.filter((preset) =>
                                        preset.section === section &&
                                        (age === "All" ||
                                            preset.age === "All" ||
                                            preset.age === age)
                                    ).map((preset) => (
                                        <option
                                            key={preset.id}
                                            value={preset.id}
                                        >
                                            {preset.title} · scan page {preset.sourcePage}
                                        </option>
                                    ))}
                                </Select>
                            </label>
                            <ActionButton
                                className="max-lg:min-h-11"
                                variant="outline"
                                onClick={() => {
                                    if (
                                        draft.sections[section].length &&
                                        !window.confirm(
                                            `Replace ${sectionLabels[section]
                                                .toLowerCase()
                                            } with custom sets?`,
                                        )
                                    ) return;
                                    update(section, [newSet()]);
                                }}
                            >
                                Create custom{" "}
                                {sectionLabels[section].toLowerCase()}
                            </ActionButton>
                        </div>
                        {!draft.sections[section].length && (
                            <p className="text-sm">
                                Choose a preset or create custom sets to
                                complete this section.
                            </p>
                        )}
                        <WorkoutSetEditors section={section} draft={draft} update={update} edit={edit} />
                        <ActionButton
                            className="max-lg:min-h-11"
                            variant="outline"
                            disabled={setCount >= 100}
                            onClick={() => update(section, [
                                ...draft.sections[section],
                                newSet(),
                            ])}
                        >
                            Add {sectionLabels[section].toLowerCase()} set
                        </ActionButton>
                    </section>
                ))}
                <section aria-label="Workout preview" className="space-y-3">
                    <h3 className="text-xl font-semibold">
                        Preview · {workoutDistance(draft) || 0} m total
                    </h3>
                    <p className="whitespace-pre-wrap break-words rounded-xl border border-secondary/20 bg-accent p-4">
                        {workoutText(draft)}
                    </p>
                </section>
                <p className="text-sm">
                    Set the lesson duration in the lesson row. The distance
                    total does not estimate swimming time.
                </p>
                {error && <Notice tone="danger" role="alert">{error}</Notice>}
                <ActionButton
                    className="max-lg:min-h-11"
                    variant="primary"
                    onClick={() => {
                        const message = workoutError(draft);
                        setError(message);
                        if (!message) onUse();
                    }}
                >
                    Use workout
                </ActionButton>
            </div>
        </dialog>,
        document.body,
    );
}


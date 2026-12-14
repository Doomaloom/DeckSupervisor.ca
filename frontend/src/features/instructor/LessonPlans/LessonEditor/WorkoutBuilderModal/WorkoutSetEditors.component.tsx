import { ActionButton, Select, Textarea, TextInput, } from "../../../../../general-components";

import { type Workout, type WorkoutSection, type WorkoutSet, sectionLabels } from "../../../../../shared/workouts/workout";

import { activities } from "./WorkoutBuilderModal.logic";

export default function WorkoutSetEditors({ section, draft, update, edit }: {
    section: WorkoutSection;
    draft: Workout;
    update: (section: WorkoutSection, sets: WorkoutSet[]) => void;
    edit: (section: WorkoutSection, index: number, patch: Partial<WorkoutSet>) => void;
}) {
    return (
        <>
    {draft.sections[section].map((set, index) => {
        const label = `${sectionLabels[section]} ${section === "mainSet" ? "" : "set "
            }${index + 1}`;
        return (
            <div
                key={index}
                className="space-y-3 rounded-xl border border-secondary/20 bg-bg p-3"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{label}</strong>
                    <div className="flex gap-2">
                        <ActionButton
                            className="max-lg:min-h-11 max-lg:min-w-11"
                            size="sm"
                            variant="ghost"
                            disabled={index === 0}
                            aria-label={`Move ${label} up`}
                            onClick={() => {
                                const sets = [
                                    ...draft
                                        .sections[section],
                                ];
                                [
                                    sets[index - 1],
                                    sets[index],
                                ] = [
                                        sets[index],
                                        sets[index - 1],
                                    ];
                                update(section, sets);
                            }}
                        >
                            ↑
                        </ActionButton>
                        <ActionButton
                            className="max-lg:min-h-11 max-lg:min-w-11"
                            size="sm"
                            variant="ghost"
                            disabled={index ===
                                draft.sections[section]
                                    .length - 1}
                            aria-label={`Move ${label} down`}
                            onClick={() => {
                                const sets = [
                                    ...draft
                                        .sections[section],
                                ];
                                [
                                    sets[index],
                                    sets[index + 1],
                                ] = [
                                        sets[index + 1],
                                        sets[index],
                                    ];
                                update(section, sets);
                            }}
                        >
                            ↓
                        </ActionButton>
                        <ActionButton
                            className="max-lg:min-h-11"
                            size="sm"
                            variant="danger"
                            aria-label={`Delete ${label}`}
                            onClick={() =>
                                update(
                                    section,
                                    draft.sections[section]
                                        .filter((_, i) =>
                                            i !== index
                                        ),
                                )}
                        >
                            Delete
                        </ActionButton>
                    </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="space-y-1 text-sm">
                        Repetitions<TextInput
                            className="block w-full max-lg:text-base"
                            aria-label={`${label} repetitions`}
                            type="number"
                            min={1}
                            max={1000}
                            step={1}
                            value={set.repetitions}
                            onChange={(event) =>
                                edit(section, index, {
                                    repetitions: Number(
                                        event.target.value,
                                    ),
                                })}
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        Distance per repetition
                        (m)<TextInput
                            className="block w-full max-lg:text-base"
                            aria-label={`${label} distance`}
                            type="number"
                            min={1}
                            max={10000}
                            step={1}
                            value={set.distance}
                            onChange={(event) =>
                                edit(section, index, {
                                    distance: Number(
                                        event.target.value,
                                    ),
                                })}
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        Stroke / drill<Select
                            className="block w-full max-lg:text-base"
                            aria-label={`${label} activity`}
                            value={activities.includes(
                                set.activity,
                            )
                                ? set.activity
                                : "custom"}
                            onChange={(event) =>
                                edit(section, index, {
                                    activity: event.target
                                        .value ===
                                        "custom"
                                        ? ""
                                        : event.target
                                            .value,
                                })}
                        >
                            {activities.map((value) => (
                                <option key={value}>
                                    {value}
                                </option>
                            ))}
                            <option value="custom">
                                Custom activity
                            </option>
                        </Select>
                    </label>
                    <label className="space-y-1 text-sm">
                        Timing<Select
                            className="block w-full max-lg:text-base"
                            aria-label={`${label} timing`}
                            value={set.timing?.kind ||
                                "none"}
                            onChange={(event) =>
                                edit(section, index, {
                                    timing: event.target
                                        .value ===
                                        "none"
                                        ? undefined
                                        : {
                                            kind: event
                                                .target
                                                .value as
                                                | "rest"
                                                | "interval",
                                            seconds:
                                                set.timing
                                                    ?.seconds ||
                                                20,
                                        },
                                })}
                        >
                            <option value="none">
                                Unspecified
                            </option>
                            <option value="rest">
                                Rest after each repetition
                            </option>
                            <option value="interval">
                                Start every…
                            </option>
                        </Select>
                    </label>
                    {!activities.includes(set.activity) && (
                        <label className="space-y-1 text-sm sm:col-span-2">
                            Custom activity<TextInput
                                className="block w-full max-lg:text-base"
                                aria-label={`${label} custom activity`}
                                maxLength={200}
                                value={set.activity}
                                onChange={(event) =>
                                    edit(section, index, {
                                        activity:
                                            event.target
                                                .value,
                                    })}
                            />
                        </label>
                    )}
                    {set.timing && (
                        <label className="space-y-1 text-sm">
                            {set.timing.kind === "rest"
                                ? "Rest"
                                : "Send-off interval"}{" "}
                            (seconds)<TextInput
                                className="block w-full max-lg:text-base"
                                aria-label={`${label} timing seconds`}
                                type="number"
                                min={1}
                                max={3600}
                                step={1}
                                value={set.timing.seconds}
                                onChange={(event) =>
                                    edit(section, index, {
                                        timing: {
                                            kind:
                                                set.timing!
                                                    .kind,
                                            seconds: Number(
                                                event.target
                                                    .value,
                                            ),
                                        },
                                    })}
                            />
                        </label>
                    )}
                </div>
                <label className="block space-y-1 text-sm">
                    Notes / equipment<Textarea
                        className="block w-full max-lg:text-base"
                        aria-label={`${label} notes`}
                        maxLength={1000}
                        value={set.notes}
                        onChange={(event) =>
                            edit(section, index, {
                                notes: event.target.value,
                            })}
                    />
                </label>
            </div>
        );
    })}
        </>
    );
}

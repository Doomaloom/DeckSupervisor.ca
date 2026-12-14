import type { Dispatch, SetStateAction } from "react";
import { ActionButton, Textarea } from "../../../../general-components";
import type { LessonRow } from "../../../../lib/serverApi";
import { isWorkoutSkill } from "../../../../workflows/swimming/curriculum/planning/lessonSkills";
import { rowActivities } from "./lessonRows";

export default function LessonRowActivities({ row, i, edit, editActivities, setWorkoutRow, setLibraryRow }: {
    row: LessonRow;
    i: number;
    edit: (i: number, patch: Partial<LessonRow>) => void;
    editActivities: (i: number, activities: NonNullable<LessonRow["activities"]>) => void;
    setWorkoutRow: Dispatch<SetStateAction<number | null>>;
    setLibraryRow: Dispatch<SetStateAction<number | null>>;
}) {
    return (
        <>
        {row.workout || isWorkoutSkill(row.skill)
            ? (
                <>
                    <p
                        className="whitespace-pre-wrap break-words text-sm"
                        aria-label={`Workout summary ${i + 1
                            }`}
                    >
                        {row.activity || "Choose a custom workout for this skill."}
                    </p>
                    <div className="mt-2 flex flex-wrap justify-center gap-2">
                        {isWorkoutSkill(
                            row.skill,
                        ) && (
                                <ActionButton
                                    className="max-lg:min-h-11"
                                    size="sm"
                                    variant="outline"
                                    aria-label={`Use custom workout for row ${i + 1
                                        }`}
                                    onClick={() =>
                                        setWorkoutRow(
                                            i,
                                        )}
                                >
                                    Use custom workout
                                </ActionButton>
                            )}
                        {!isWorkoutSkill(row.skill) && (
                            <ActionButton
                                className="max-lg:min-h-11"
                                size="sm"
                                variant="ghost"
                                aria-label={`Convert workout in row ${i + 1
                                    } to text`}
                                onClick={() => {
                                    if (
                                        window
                                            .confirm(
                                                "Convert this workout to text? Its sets will no longer be editable in the workout builder.",
                                            )
                                    ) {
                                        edit(
                                            i,
                                            {
                                                workout:
                                                    undefined,
                                            },
                                        );
                                    }
                                }}
                            >
                                Convert to text
                            </ActionButton>
                        )}
                    </div>
                </>
            )
            : (
                <>
                    <div className="space-y-3">
                        {rowActivities(row).map((entry, activityIndex) => (
                            <div key={activityIndex} className="rounded-xl border border-secondary/20 p-2">
                                <div className="mb-2 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold">
                                    <span>
                                        {entry.kind === "library" ? "Library activity" : "Custom activity"} {activityIndex + 1}
                                    </span>
                                    <ActionButton
                                        className="max-lg:min-h-11"
                                        variant="ghost"
                                        size="sm"
                                        aria-label={`Remove activity ${activityIndex + 1} from row ${i + 1}`}
                                        onClick={() => editActivities(
                                            i,
                                            rowActivities(row).filter((_, index) => index !== activityIndex),
                                        )}
                                    >
                                        Remove
                                    </ActionButton>
                                </div>
                                {entry.kind === "custom"
                                    ? (
                                        <Textarea
                                            minRowsClassName="min-h-24"
                                            aria-label={activityIndex === 0
                                                ? `Activity / drill ${i + 1}`
                                                : `Activity / drill ${i + 1}, activity ${activityIndex + 1}`}
                                            className="w-full min-w-48 text-center max-lg:text-base"
                                            maxLength={10000}
                                            value={entry.text}
                                            onChange={(e) => editActivities(
                                                i,
                                                rowActivities(row).map((activity, index) =>
                                                    index === activityIndex
                                                        ? { ...activity, text: e.target.value }
                                                        : activity
                                                ),
                                            )}
                                        />
                                    )
                                    : (
                                        <p className="whitespace-pre-wrap break-words text-sm">
                                            {entry.text}
                                        </p>
                                    )}
                            </div>
                        ))}
                    </div>
                    <div className="mt-2 flex flex-wrap justify-center gap-2">
                        <ActionButton
                            className="max-lg:min-h-11"
                            variant="outline"
                            size="sm"
                            disabled={rowActivities(row).length >= 100}
                            aria-label={`Browse library for row ${i + 1
                                }`}
                            onClick={() =>
                                setLibraryRow(
                                    i,
                                )}
                        >
                            Browse library
                        </ActionButton>
                        <ActionButton
                            className="max-lg:min-h-11"
                            variant="outline"
                            size="sm"
                            disabled={rowActivities(row).length >= 100}
                            aria-label={`Custom activity for row ${i + 1}`}
                            onClick={() => editActivities(
                                i,
                                [...rowActivities(row), { kind: "custom", text: "" }],
                            )}
                        >
                            Custom
                        </ActionButton>
                    </div>

                </>
            )}
        </>
    );
}

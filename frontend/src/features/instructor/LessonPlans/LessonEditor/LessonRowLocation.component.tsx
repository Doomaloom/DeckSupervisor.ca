import type { LessonRow } from "../../../../lib/serverApi";

export default function LessonRowLocation({ i, selectedLocation, edit }: {
    i: number;
    selectedLocation: string;
    edit: (i: number, patch: Partial<LessonRow>) => void;
}) {
    return (
                                    <fieldset
                                        aria-label={`Pool location ${i + 1}`}
                                        className="mx-auto flex min-w-40 flex-col gap-2"
                                    >
                                        {(["Lane", "Shallow end", "Deep end"] as const).map((location) => (
                                            <button
                                                key={location}
                                                type="button"
                                                aria-pressed={selectedLocation === location}
                                                onClick={() => {
                                                    if (selectedLocation !== location) edit(i, { location });
                                                }}
                                                className={`flex items-center justify-center max-lg:min-h-11 rounded-2xl border-2 px-3 py-2 text-sm font-semibold transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${selectedLocation === location
                                                    ? "border-secondary bg-secondary text-accent shadow-sm"
                                                    : "border-secondary/20 bg-accent text-secondary hover:border-primary"
                                                    }`}
                                            >
                                                {location}
                                            </button>
                                        ))}
                                    </fieldset>
    );
}

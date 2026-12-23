import { useEffect, useState } from "react";

type Props = {
    instructors: { id: string; name: string }[];
    onCountChange: (count: number) => boolean;
    onNameChange: (index: number, name: string) => void;
};

export default function SessionInstructorsEditor({ instructors, onCountChange, onNameChange }: Props) {
    const [count, setCount] = useState(String(instructors.length));
    const [countError, setCountError] = useState("");

    useEffect(() => {
        setCount(String(instructors.length));
        setCountError("");
    }, [instructors.length]);

    function applyCount() {
        const value = Number(count);
        if (!count.trim() || !Number.isSafeInteger(value) || value < 0) {
            setCountError("Enter a whole number of zero or more.");
            return;
        }
        setCountError("");
        if (value !== instructors.length && !onCountChange(value)) {
            setCount(String(instructors.length));
        }
    }

    return (
        <section
            className="rounded-card border-2 border-secondary/20 bg-accent p-5 text-secondary shadow-md"
            aria-labelledby="session-instructors-heading"
        >
            <h3 id="session-instructors-heading" className="text-xl font-semibold">Session Instructors</h3>
            <label className="mt-4 flex max-w-xs flex-col gap-2 text-sm font-semibold">
                Number of instructors
                <input
                    type="number"
                    min="0"
                    step="1"
                    value={count}
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2"
                    onChange={(event) => setCount(event.target.value)}
                    onBlur={applyCount}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            applyCount();
                        }
                    }}
                />
            </label>
            {countError && <p role="alert" className="mt-2 text-sm text-danger">{countError}</p>}
            <p className="my-3 text-sm text-secondary/70">Set up the instructor names for this session.</p>
            {instructors.map((row, index) => (
                <div
                    key={row.id}
                    role="group"
                    aria-label={`Instructor ${index + 1}`}
                    className="my-3 grid min-w-0 gap-4 rounded-2xl border border-secondary/20 bg-bg p-4 md:grid-cols-2"
                >
                    <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                        Instructor {index + 1} name
                        <input
                            className="w-full min-w-0 rounded-2xl border-2 border-secondary bg-bg px-3 py-2"
                            value={row.name}
                            placeholder="Instructor name"
                            onChange={(event) => onNameChange(index, event.target.value)}
                        />
                    </label>
                </div>
            ))}
            {instructors.length === 0 && <p className="mt-3 text-sm">No session instructors.</p>}
        </section>
    );
}

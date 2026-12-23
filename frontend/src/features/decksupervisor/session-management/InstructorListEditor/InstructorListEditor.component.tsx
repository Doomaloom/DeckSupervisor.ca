import type { InstructorEntry } from "../types";

type Props = {
    instructors: InstructorEntry[];
    onAddInstructor: () => void;
    onUpdateInstructor: (index: number, value: string) => void;
};

export default function InstructorListEditor({ instructors, onAddInstructor, onUpdateInstructor }: Props) {
    return (
        <div className="flex flex-col gap-3">
            <p className="font-semibold text-secondary">Instructors on Shift</p>
            {instructors.map((instructor, index) => (
                <input
                    key={index}
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="text"
                    aria-label={`Instructor ${index + 1} name`}
                    placeholder="Instructor name"
                    value={instructor.name}
                    onChange={(event) => onUpdateInstructor(index, event.target.value)}
                />
            ))}
            <button
                type="button"
                className="mt-1 rounded-2xl bg-secondary px-4 py-2 text-accent transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary"
                onClick={onAddInstructor}
            >
                Add Instructor
            </button>
        </div>
    );
}

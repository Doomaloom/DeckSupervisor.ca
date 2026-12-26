import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { touchInputClass } from "../../../shared/components/formStyles";
import type { Student } from "../../../types/app";
import LevelSelect from "./LevelSelect/LevelSelect.component";
import { isPrivateLesson, type PrivateStudentActions } from "./privateStudents";
import type { RosterGroup } from "./types";

type Props = {
    roster: RosterGroup;
    actions?: PrivateStudentActions;
    student?: Student;
};

export function PrivateStudentControls({ roster, actions, student }: Props) {
    const [open, setOpen] = useState(false);
    if (!actions || roster.customRosterId || !isPrivateLesson(roster.serviceName) ||
        !roster.students.some((s) => !s.waitlist && !s.manual) ||
        (student && (!student.manual || student.waitlist))) return null;

    return (
        <>
            <button
                type="button"
                aria-haspopup="dialog"
                aria-label={student ? "Remove " + student.name : undefined}
                disabled={actions.busy}
                className={student
                    ? "ml-3 min-h-11 text-sm font-medium text-dangerHover underline underline-offset-2"
                    : "rounded-lg border border-control px-3 py-1 font-medium text-secondary hover:bg-bg max-lg:min-h-11"}
                onClick={() => setOpen(true)}
            >
                {student ? "Remove" : "Add student"}
            </button>
            {open && (
                <StudentDialog roster={roster} student={student} actions={actions} close={() => setOpen(false)} />
            )}
        </>
    );
}

const cleanName = (name: string) => name.replace(/"/g, "").trim().replace(/\s+/g, " ");

function StudentDialog({ roster, student, actions, close }: Props & {
    actions: PrivateStudentActions;
    close: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [level, setLevel] = useState(roster.level);
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    const busy = saving || actions.busy;
    const title = student ? "Remove student" : "Add student";

    useLayoutEffect(() => {
        const panel = dialog.current!;
        panel.showModal();
        return () => panel.close();
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const name = cleanName(String(new FormData(event.currentTarget).get("student") ?? ""));
        if (!student) {
            if (!name) return setError("Enter a student name.");
            if (roster.students.some((s) => cleanName(s.name).toLowerCase() === name.toLowerCase())) {
                return setError("This student is already in the class.");
            }
            if (!level) return setError("Choose a teaching level.");
        }
        setSaving(true);
        setError("");
        try {
            if (student) await actions.remove(roster, student);
            else await actions.add(roster, name, level);
            close();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Could not save the roster. Try again.");
            setSaving(false);
        }
    }

    return (
        <dialog
            ref={dialog}
            aria-label={title}
            onCancel={(event) => {
                event.preventDefault();
                if (!saving) close();
            }}
            className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl bg-accent p-5 text-base font-normal text-text shadow-xl backdrop:bg-black/50"
        >
            <form className="grid gap-4" onSubmit={submit}>
                <h2 className="text-lg font-semibold text-secondary">{title}</h2>
                <p className="text-sm">{roster.serviceName} #{roster.code} · {roster.time} · {roster.instructor || "Unassigned"}</p>
                {student ? (
                    <p className="break-words">Remove {student.name} from this device’s roster? The original booking will stay in place.</p>
                ) : (
                    <>
                        <p>Add a family member to the original booking on this device’s roster. The registration stays unchanged.</p>
                        <label>
                            Student name
                            <input className={touchInputClass} name="student" required autoComplete="off"
                                maxLength={80} disabled={busy} onChange={() => setError("")} />
                        </label>
                        <label>
                            Teaching level
                            <LevelSelect value={level} disabled={busy} onChange={setLevel} />
                        </label>
                    </>
                )}
                {error && <p role="alert" className="text-dangerHover">{error}</p>}
                <div className="flex flex-wrap justify-end gap-3">
                    <button type="button" disabled={saving} onClick={close}
                        className="min-h-11 rounded-lg border border-control px-3 text-secondary">
                        Cancel
                    </button>
                    <button type="submit" disabled={busy}
                        className={`min-h-11 rounded-lg px-3 text-white disabled:opacity-60 ${student ? "bg-danger" : "bg-primary"}`}>
                        {saving ? "Saving…" : title}
                    </button>
                </div>
            </form>
        </dialog>
    );
}

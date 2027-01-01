import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { normalizePersonName } from "./requestsCsv";
import { requestKey } from "../../../shared/session/confirmedLocks";
import { tabButtonClass } from "./Requests.logic";
import { overlap, type Comparison, type ReviewClass } from "./review";
import { formatDayLabel } from "./utils/assignmentKeys";

type Props = {
    task: Comparison;
    source: ReviewClass;
    disabled: boolean;
    close: () => void;
    save: (choices: Comparison["choices"]) => void;
    confirmChoices: (choices: Comparison["choices"]) => void;
    reopen: (c: ReviewClass) => void;
};

export function ReviewDialog({ task, source, disabled, close, save, confirmChoices, reopen }: Props) {
    const ref = useRef<HTMLDialogElement>(null);
    const [choices, setChoices] = useState(task.choices);
    const [previous, undo] = useState<typeof choices>();
    const classes = [source, ...task.classes.filter((c) => c !== source)];
    const main = [...task.conflicts].find(name => source.votes.has(name)) ?? [...task.conflicts][0];
    const shared = main && classes.filter(c => c.votes.has(main)).length;
    const sameShift = classes.every(c => c.roster.location === source.roster.location &&
        c.day === source.day && c.roster.time === source.roster.time);
    const available = [...choices.keys()].filter((c) => !c.saved);
    const changed = classes.some((c) => task.choices.get(c) !== choices.get(c));
    const total = classes.reduce((n, c) => n + c.matches.length, 0);
    const met = classes.reduce((n, c) => n + (c.votes.get(choices.get(c) ?? "") ?? 0), 0);
    useLayoutEffect(() => {
        const dialog = ref.current!;
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.open = true;
        return () => dialog.close?.();
    }, []);
    function busy(c: ReviewClass, name: string) {
        return classes.filter((other) => other !== c && choices.get(other) === name && overlap(c, other));
    }
    function choose(c: ReviewClass, name: string) {
        const others = busy(c, name);
        if (c.saved || others.some((o) => o.saved)) return;
        if (
            others.length &&
            !window.confirm(
                "Move " +
                    name +
                    " to " +
                    c.roster.code +
                    "? " +
                    others.map((o) => o.roster.code).join(", ") +
                    " will be left open.",
            )
        )
            return;
        const next = new Map(choices);
        for (const other of others) next.delete(other);
        if (name) next.set(c, name);
        else next.delete(c);
        undo(choices);
        setChoices(next);
    }
    function submit(commit: Props["save"]) {
        const left = classes.filter((c) => !choices.has(c));
        if (
            left.length &&
            !window.confirm(
                "Leave " + left.map((c) => c.roster.code).join(", ") + " open for the supervisor?",
            )
        )
            return;
        commit(choices);
    }
    return (
        <dialog
            ref={ref}
            aria-labelledby="review-heading"
            className="request-dialog rounded-2xl bg-accent shadow-xl"
            onCancel={close}
        >
            <header className="border-b border-line bg-accent p-4 max-sm:p-3">
                <div className="flex items-start justify-between gap-3">
                    <h2 id="review-heading" className="text-xl font-semibold max-sm:text-lg">
                        {main && task.ties.size
                            ? "Which class should " + main + " teach?"
                            : task.ties.size ? "Choose an instructor" : "Review assignments"}
                    </h2>
                    <button className={tabButtonClass(false) + " shrink-0"} onClick={close}>Close</button>
                </div>
                {sameShift && <p className="text-sm text-muted">
                    {source.roster.location} · {formatDayLabel(source.day)} {source.roster.time} · {source.term}
                </p>}
                <p className="mt-2 text-sm">
                    {main && task.ties.size
                        ? main + " was requested in " + shared + " overlapping classes. Choose one instructor per class."
                        : task.ties.size ? "The requests are tied. Choose an instructor to continue."
                        : available.length ? "Confirm your choices to lock them for the supervisor."
                        : "Reopen an assignment to change it."}
                </p>
            </header>
            <div className="request-cards p-4">
                {classes.map((c) => (
                    <section key={c.key} className="rounded-xl border border-secondary/25 p-3 text-sm">
                        <h3 className="text-base font-semibold">
                            {c.roster.serviceName} · {c.roster.code}
                        </h3>
                        {!sameShift && <p className="text-muted">
                            {c.roster.location} · {formatDayLabel(c.day)} {c.roster.time} · {c.term}
                        </p>}
                        {c.saved ? (
                            <div className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-100 p-2 text-emerald-900">
                                <strong>Confirmed · {c.saved.instructor}</strong>
                                <button
                                    className={tabButtonClass(false)}
                                    disabled={disabled}
                                    onClick={() => reopen(c)}
                                >
                                    Reopen
                                </button>
                            </div>
                        ) : null}
                        <fieldset
                            disabled={disabled || !!c.saved}
                            className="my-3 grid gap-1"
                            aria-label={"Instructor for " + c.roster.code}
                        >
                            {[
                                ...[...c.votes.keys()].sort(
                                    (a, b) => Number(b === main) - Number(a === main),
                                ),
                                "",
                            ].map((name, i) => {
                                const others = busy(c, name);
                                const checked = (choices.get(c) ?? "") === name;
                                const count = c.votes.get(name);
                                return (
                                    <Fragment key={name}>
                                        {name && i === 1 && main && c.votes.has(main) && (
                                            <strong className="my-1">Also requested</strong>
                                        )}
                                        <label
                                            className={
                                                "flex min-h-11 items-center gap-2 rounded-lg border border-secondary/20 p-2 " +
                                                (checked ? "bg-bg" : "")
                                            }
                                        >
                                            <input
                                                type="radio"
                                                name={c.key}
                                                checked={checked}
                                                disabled={others.some((o) => o.saved)}
                                                onChange={() => choose(c, name)}
                                            />
                                            <span className="flex-1">
                                                {name || "Leave open"}
                                                {name && checked && !c.saved && task.choices.get(c) === name && (
                                                    <small className="block">Waiting confirmation</small>
                                                )}
                                                {!!others.length && (
                                                    <small className="block">
                                                        Selected for{" "}
                                                        {others.map((o) => o.roster.code).join(", ")}
                                                    </small>
                                                )}
                                            </span>
                                            {count && (
                                                <span>
                                                    {count} request{count === 1 ? "" : "s"}
                                                </span>
                                            )}
                                        </label>
                                    </Fragment>
                                );
                            })}
                        </fieldset>
                        <details open={classes.length <= 2}>
                            <summary className="cursor-pointer py-2 font-semibold">
                                Swimmers ({c.roster.students.length})
                            </summary>
                            <div className="flex justify-between gap-2 bg-bg px-2 py-1 text-xs text-muted">
                                <span>Swimmer</span><span>Requested instructor</span>
                            </div>
                            {c.roster.students.map((student, i) => {
                                const names = c.matches
                                    .filter(
                                        (m) => m.request.normalizedName === normalizePersonName(student.name),
                                    )
                                    .map((m) => m.request.requestedInstructor);
                                const highlight =
                                    main && names.some((name) => requestKey(name) === requestKey(main));
                                return (
                                    <div
                                        key={i}
                                        className={
                                            "flex justify-between gap-2 border-t border-secondary/15 px-2 py-1 " +
                                            (highlight ? "bg-yellow-100 font-semibold text-yellow-950" : "")
                                        }
                                    >
                                        <span>{student.name}</span>
                                        <span>{names.join(", ") || "No preference"}</span>
                                    </div>
                                );
                            })}
                        </details>
                    </section>
                ))}
            </div>
            <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-secondary/20 bg-accent p-4">
                <p role="status" className="mr-auto text-sm">
                    {choices.size} of {classes.length} assigned · {met} of {total} requests met
                </p>
                {changed && <p className="w-full text-sm text-muted">
                    Choices stay on this page until you confirm and lock them.
                </p>}
                {previous && (
                    <button
                        className={tabButtonClass(false)}
                        onClick={() => {
                            setChoices(previous);
                            undo(undefined);
                        }}
                    >
                        Undo
                    </button>
                )}
                {(changed || task.ties.size > 0) && (
                    <button
                        disabled={disabled || !available.length}
                        className={tabButtonClass(!!task.ties.size)}
                        onClick={() => submit(save)}
                    >
                        Save for confirmation
                    </button>
                )}
                {!!available.length && !task.ties.size && (
                    <button
                        disabled={disabled}
                        className={tabButtonClass(true)}
                        onClick={() => submit(confirmChoices)}
                    >
                        Confirm and lock
                    </button>
                )}
            </footer>
        </dialog>
    );
}

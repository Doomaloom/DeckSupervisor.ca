import { useMemo, useState } from "react";
import { tabButtonClass, type useRequestsLogic } from "./Requests.logic";
import RequestsUnmatched from "./RequestsUnmatched/RequestsUnmatched.component";
import { buildAssignmentKey, formatDayLabel } from "./utils/assignmentKeys";
import { requestKey } from "../../../shared/session/confirmedLocks";
import { candidate, overlap, type ReviewClass, type Comparison } from "./review";
import { ReviewBoard } from "./ReviewBoard";
import { ReviewDialog } from "./ReviewDialog";
import "./requests.css";

type Model = ReturnType<typeof useRequestsLogic>;
type Props = {
    board: boolean;
    showBoard: (value: boolean) => void;
    model: Model & { analysis: NonNullable<Model["analysis"]> };
};

export default function RequestsSummary({ model, board, showBoard }: Props) {
    const { classes, groups, analysis, assignmentSaving, assignmentsLoading, canEditAssignments } = model;
    const [focus, setFocus] = useState<ReviewClass>();
    const [opened, open] = useState<ReviewClass>();
    const [drafts, setDrafts] = useState(new Map<string, string>());
    const tasks = useMemo(
        () =>
            groups.map((group) => {
                const choices = new Map(group.choices);
                const ties = new Set(group.ties);
                for (const c of group.classes) {
                    if (c.saved || !drafts.has(c.key)) continue;
                    const draft = drafts.get(c.key);
                    // An editor change can lock a teacher while a local choice is waiting.
                    if (
                        draft &&
                        group.classes.some((other) => other.saved?.instructor === draft && overlap(c, other))
                    ) {
                        choices.delete(c);
                        continue;
                    }
                    if (draft) choices.set(c, draft);
                    else choices.delete(c);
                    ties.delete(c);
                }
                return { ...group, choices, ties };
            }),
        [groups, drafts],
    );
    const byClass = useMemo(
        () => new Map(tasks.flatMap((t) => t.classes.map((c) => [c, t] as const))),
        [tasks],
    );
    const selected = opened && byClass.get(opened);
    const disabled = assignmentSaving || assignmentsLoading || !canEditAssignments;
    function jump(c: ReviewClass) {
        setFocus(c);
        showBoard(true);
    }
    function save(task: Comparison, choices: Comparison["choices"]) {
        const next = new Map(drafts);
        for (const c of task.classes) if (!c.saved) next.set(c.key, choices.get(c) ?? "");
        setDrafts(next);
        open(undefined);
    }
    const missing = tasks.flatMap((t) =>
        t.ties.size ? [] : [...t.choices].filter(([c]) => !c.saved).map(([c, name]) => candidate(c, name)),
    );
    const unique = [
        ...new Map(missing.map((v) => [buildAssignmentKey(v.eventId, v.term, v.location), v])).values(),
    ];
    return (
        <div className="request-review flex flex-col gap-4">
            <div hidden={board}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <p>
                        {unique.length} ready to lock. Auto Assign skips ties and keeps confirmed assignments.
                    </p>
                    <button
                        className={tabButtonClass(false)}
                        disabled={disabled || !unique.length}
                        onClick={() => void model.saveChoices(unique, true)}
                    >
                        Auto Assign Missing
                    </button>
                </div>
                {!!analysis.unmatched.length && (
                    <details className="mb-3">
                        <summary className="cursor-pointer py-2 font-semibold">
                            Unmatched or ambiguous requests ({analysis.unmatched.length})
                        </summary>
                        <RequestsUnmatched model={model} />
                    </details>
                )}
                <InlineRequests {...{ classes, byClass, jump }} />
            </div>
            {board && (
                <ReviewBoard
                    {...{ classes, byClass, open }}
                    focus={focus && classes.find((c) => c.key === focus.key && c.day === focus.day)}
                    disabled={disabled}
                    confirmBatch={(choices) =>
                        void model.saveChoices([...choices].map(([c, name]) => candidate(c, name)))
                    }
                    clearFocus={() => setFocus(undefined)}
                />
            )}
            {opened && selected && (
                <ReviewDialog
                    task={selected}
                    source={opened}
                    disabled={disabled}
                    close={() => open(undefined)}
                    save={(choices) => save(selected, choices)}
                    confirmChoices={(choices) => {
                        save(selected, choices);
                        void model.saveChoices(
                            [...choices].filter(([c]) => !c.saved).map(([c, name]) => candidate(c, name)),
                        );
                    }}
                    reopen={(c) => {
                        if (c.saved) {
                            open(undefined);
                            void model.handleDeleteAssignment(c.saved, true);
                        }
                    }}
                />
            )}
        </div>
    );
}

function InlineRequests({
    classes,
    byClass,
    jump,
}: {
    classes: ReviewClass[];
    byClass: Map<ReviewClass, Comparison>;
    jump: (c: ReviewClass) => void;
}) {
    const [query, search] = useState("");
    const [pool, filter] = useState("");
    const [teacher, choose] = useState("");
    const groups = new Map<string, Map<string, ReviewClass[]>>();
    const needle = requestKey(query);
    for (const c of classes) {
        if (pool && c.roster.location !== pool) continue;
        for (const name of c.votes.keys()) {
            if (
                ![
                    name,
                    c.roster.serviceName,
                    c.roster.code,
                    c.roster.location,
                    ...c.matches
                        .filter((m) => requestKey(m.request.requestedInstructor) === requestKey(name))
                        .map((m) => m.request.fullName),
                ].some((v) => requestKey(v).includes(needle))
            )
                continue;
            const days = groups.get(name) ?? new Map<string, ReviewClass[]>();
            days.set(c.day, [...(days.get(c.day) ?? []), c]);
            groups.set(name, days);
        }
    }
    const names = [...groups.keys()].sort((a, b) => a.localeCompare(b));
    const current = groups.has(teacher) ? teacher : names[0];
    return (
        <section className="rounded-card border border-secondary/20 bg-accent p-3">
            <div className="mb-3 flex flex-wrap gap-2">
                <input
                    type="search"
                    aria-label="Search requests"
                    placeholder="Instructor, swimmer or class"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                />
                <select aria-label="Filter location" value={pool} onChange={(e) => filter(e.target.value)}>
                    <option value="">All locations</option>
                    {[...new Set(classes.map((c) => c.roster.location))].map((p) => (
                        <option key={p}>{p}</option>
                    ))}
                </select>
                {current && (
                    <label>
                        Instructor{" "}
                        <select value={current} onChange={(e) => choose(e.target.value)}>
                            {names.map((n) => (
                                <option key={n} value={n}>
                                    {n} ·{" "}
                                    {[...groups.get(n)!.values()]
                                        .flat()
                                        .reduce((count, c) => count + c.votes.get(n)!, 0)}{" "}
                                    requests
                                </option>
                            ))}
                        </select>
                    </label>
                )}
            </div>
            {!current ? (
                <p>No matching requests.</p>
            ) : (
                <table key={current} className="w-full text-left text-sm">
                    {[...groups.get(current)!].map(([day, items]) => (
                        <tbody key={day}>
                            <tr>
                                <th scope="rowgroup" colSpan={5} className="bg-bg">
                                    {formatDayLabel(day)}
                                </th>
                            </tr>
                            {items.map((c) => {
                                const task = byClass.get(c)!;
                                const who = task.choices.get(c);
                                const count = c.votes.get(current)!;
                                return (
                                    <tr key={c.key}>
                                        <td>
                                            {c.roster.time}
                                            <div>
                                                {c.roster.location} · {c.term}
                                            </div>
                                        </td>
                                        <td>
                                            <strong>{c.roster.serviceName}</strong>
                                            <div>#{c.roster.code}</div>
                                        </td>
                                        <td>
                                            <details>
                                                <summary className="cursor-pointer py-2">
                                                    {count} request{count === 1 ? "" : "s"}
                                                </summary>
                                                {c.matches
                                                    .filter(
                                                        (m) =>
                                                            requestKey(m.request.requestedInstructor) ===
                                                            requestKey(current),
                                                    )
                                                    .map((m) => m.request.fullName)
                                                    .join(", ")}
                                            </details>
                                        </td>
                                        <td>
                                            {c.saved
                                                ? "Confirmed · " + who
                                                : task.ties.has(c)
                                                  ? "Tie · choose"
                                                  : who === current
                                                    ? "Waiting confirmation"
                                                    : who
                                                      ? "Alternative · " + who + " selected"
                                                      : "Open"}
                                        </td>
                                        <td>
                                            <button
                                                className={tabButtonClass(false)}
                                                aria-label={
                                                    "View " +
                                                    c.roster.serviceName +
                                                    " " +
                                                    c.roster.code +
                                                    " on board"
                                                }
                                                onClick={() => jump(c)}
                                            >
                                                View class
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    ))}
                </table>
            )}
        </section>
    );
}

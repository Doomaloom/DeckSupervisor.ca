import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatLevelName } from "../../../shared/levels/formatLevelName";
import type { useRostersLogic } from "./Rosters.logic";
import LevelSelect from "./LevelSelect/LevelSelect.component";
import SwitchBackDialog from "./SwitchBackDialog/SwitchBackDialog.component";
import { useRosterCardLogic } from "./RosterCard/RosterCard.logic";
import { initialFilters, instructor, searchClasses, start } from "./mobileSearch";

type Model = Pick<
    Extract<ReturnType<typeof useRostersLogic>, { view: "partTime" }>,
    | "sortedRosterItems"
    | "canViewContacts"
    | "sessionLabel"
    | "emptyMessage"
    | "canEditRosters"
    | "saveStates"
    | "handleClassLevelChange"
    | "handleStudentLevelChange"
    | "handleSetAllToLevel"
    | "updateCustomRosterLevel"
    | "handlePrintRoster"
    | "retrySave"
>;
type Match = ReturnType<typeof searchClasses>[number];
const button = "min-h-11 rounded border border-control px-3 font-medium text-secondary";
const field =
    "block w-full min-w-0 rounded border border-control bg-accent p-2 text-base text-text min-h-11";
const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));

export function useMobileRosters() {
    const media = useMemo(() => window.matchMedia?.("(max-width: 1023px)"), []);
    return useSyncExternalStore(
        (notify) => {
            media?.addEventListener?.("change", notify);
            return () => media?.removeEventListener?.("change", notify);
        },
        () => Boolean(media?.matches),
    );
}

export default function MobileRosters({ model }: { model: Model }) {
    const { sortedRosterItems: items, canViewContacts, sessionLabel } = model;
    const [query, setQuery] = useState("");
    const [filters, setFilters] = useState(initialFilters);
    const [expanded, setExpanded] = useState("");
    const [full, setFull] = useState<string | null>(null);
    const panel = useRef<HTMLElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const previous = useRef({ top: 0, expanded: "" });
    const restoreFocus = useRef<string | null>(null);
    const nextTop = useRef<number | null>(null);
    const scrollParent = () => panel.current?.closest("main") ?? document.documentElement;
    const resetPosition = () => {
        const parent = scrollParent();
        const offset =
            (panel.current?.getBoundingClientRect().top ?? 0) - parent.getBoundingClientRect().top;
        nextTop.current = parent.scrollTop + Math.min(0, offset);
        setExpanded("");
    };
    useLayoutEffect(() => {
        if (nextTop.current !== null) {
            scrollParent().scrollTop = nextTop.current;
            nextTop.current = null;
            if (restoreFocus.current !== null) {
                const buttons =
                    panel.current?.querySelectorAll<HTMLButtonElement>("button[data-open-class]");
                const back = panel.current?.querySelector<HTMLButtonElement>("button[data-back]");
                const target =
                    back ??
                    Array.from(buttons ?? []).find((b) => b.dataset.openClass === restoreFocus.current);
                target?.focus({ preventScroll: true });
                restoreFocus.current = null;
            }
        }
    });
    const count = [filters.instructor, filters.time, filters.level].filter(Boolean).length;
    const filtered = Boolean(query.trim() || count);
    const results = useMemo(
        () => searchClasses(items, query, filters, canViewContacts, full),
        [items, query, filters, canViewContacts, full],
    );
    const swimmers = results.reduce((total, row) => total + row.matches.length, 0);
    const options = [
        [
            "instructor",
            "Instructor",
            unique(items.map(({ roster }) => instructor(roster.instructor))).sort(),
        ],
        ["time", "Start time", unique(items.map(({ roster }) => start(roster.time)))],
        [
            "level",
            "Swimmer level",
            unique([
                ...items.flatMap(({ roster }) => roster.students.map((s) => formatLevelName(s.level))),
                filters.level,
            ]).sort(),
        ],
        ["sort", "Sort names by", ["Surname", "First name"]],
    ] as const;

    return (
        <section
            ref={panel}
            aria-label="Mobile rosters"
            className="min-w-0 text-sm text-text [overflow-wrap:anywhere] [&_button]:scroll-mt-28 [&_select]:scroll-mt-28"
        >
            <div className="sticky top-0 z-10 border-b border-line bg-bg py-2">
                <p className="mb-1 truncate font-medium text-secondary" title={sessionLabel}>
                    {sessionLabel}
                </p>
                <div className="flex gap-2">
                    <input
                        className={field}
                        type="search"
                        autoComplete="off"
                        spellCheck={false}
                        enterKeyHint="search"
                        aria-label="Search rosters"
                        placeholder="Name, class or instructor"
                        value={query}
                        onChange={(e) => {
                            resetPosition();
                            setFull(null);
                            setQuery(e.target.value);
                        }}
                    />
                    <button
                        type="button"
                        className={button + " shrink-0 bg-accent"}
                        aria-haspopup="dialog"
                        onClick={() => {
                            dialog.current?.querySelector("form")?.reset();
                            dialog.current?.showModal();
                        }}
                    >
                        Filters{count ? " (" + count + ")" : ""}
                    </button>
                </div>
            </div>
            <dialog
                ref={dialog}
                aria-label="Filter and sort"
                className="max-h-[90dvh] w-96 max-w-[94vw] rounded-card bg-accent p-4 text-text backdrop:bg-black/50"
            >
                <form
                    method="dialog"
                    className="grid gap-3"
                    key={JSON.stringify(filters)}
                    onSubmit={(event) => {
                        event.preventDefault();
                        const submitter = (event.nativeEvent as SubmitEvent).submitter;
                        const data = new FormData(event.currentTarget);
                        const next = { ...initialFilters };
                        if (submitter?.getAttribute("value") !== "reset") {
                            for (const [key] of options) next[key] = String(data.get(key));
                        }
                        resetPosition();
                        setFilters(next);
                        setFull(null);
                        dialog.current?.close();
                    }}
                >
                    <h2 className="text-lg font-semibold">Filter and sort</h2>
                    <p>
                        Combine names, levels, course codes, times and meeting areas
                        {canViewContacts && " or the last four digits of a contact number"}.
                    </p>
                    {options.map(([key, label, values]) => (
                        <label key={key} className="min-w-0">
                            {label}
                            <select name={key} className={field} defaultValue={filters[key]}>
                                {key !== "sort" && <option value="">All</option>}
                                {values.map((value) => (
                                    <option key={value}>{value}</option>
                                ))}
                            </select>
                        </label>
                    ))}
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="submit"
                            className="min-h-11 flex-1 rounded bg-primary px-3 text-onAction"
                        >
                            Apply
                        </button>
                        <button type="submit" className={button} value="reset">
                            Reset
                        </button>
                        <button type="button" className={button} onClick={() => dialog.current?.close()}>
                            Cancel
                        </button>
                    </div>
                </form>
            </dialog>
            <div className="flex min-h-12 flex-wrap items-center justify-between gap-1">
                {full !== null ? (
                    <button
                        data-back
                        type="button"
                        className={button}
                        onClick={() => {
                            restoreFocus.current = full;
                            nextTop.current = previous.current.top;
                            setExpanded(previous.current.expanded);
                            setFull(null);
                        }}
                    >
                        ← Back to results
                    </button>
                ) : (
                    <>
                        <span role="status">
                            {results.length} {results.length === 1 ? "class" : "classes"} · {swimmers}{" "}
                            {swimmers === 1 ? "swimmer" : "swimmers"}
                        </span>
                        {filtered && (
                            <button
                                type="button"
                                className="min-h-11 text-secondary underline"
                                onClick={() => {
                                    resetPosition();
                                    setQuery("");
                                    setFilters(initialFilters);
                                }}
                            >
                                Clear all
                            </button>
                        )}
                    </>
                )}
            </div>
            {!results.length && (
                <p>
                    {items.length
                        ? "No matches. Try a different search or clear filters."
                        : model.emptyMessage}
                </p>
            )}
            {results.map((match) => (
                <ClassCard
                    key={match.roster.code}
                    match={match}
                    model={model}
                    expanded={expanded}
                    toggle={(id) => setExpanded(id === expanded ? "" : id)}
                    open={
                        full === null && filtered
                            ? () => {
                                  restoreFocus.current = match.roster.code;
                                  previous.current = { top: scrollParent().scrollTop, expanded };
                                  resetPosition();
                                  setFull(match.roster.code);
                              }
                            : undefined
                    }
                />
            ))}
        </section>
    );
}

function ClassCard({
    model,
    match,
    expanded,
    toggle,
    open,
}: {
    model: Model;
    match: Match;
    expanded: string;
    toggle: (id: string) => void;
    open?: () => void;
}) {
    const { roster, isCustom, matches } = match;
    const view = useRosterCardLogic({
        roster,
        isCustom,
        canEdit: model.canEditRosters,
        saveState: model.saveStates[roster.code],
        onClassLevelChange: model.handleClassLevelChange,
        onStudentLevelChange: model.handleStudentLevelChange,
        onSetAllToLevel: model.handleSetAllToLevel,
        onCustomRosterLevelChange: model.updateCustomRosterLevel,
        onPrint: model.handlePrintRoster,
        onRetrySave: model.retrySave,
    });
    return (
        <article className="mb-4 rounded-card border border-line bg-accent shadow-sm">
            <header className="flex items-start justify-between gap-2 p-3">
                <div>
                    <h2 className="text-base font-semibold text-secondary">
                        {roster.serviceName} · {roster.time}
                    </h2>
                    <p>
                        {instructor(roster.instructor)}
                        {roster.location && " · " + roster.location}
                    </p>
                    <p className="mt-1 text-xs">
                        #{roster.code} · {matches.length} of {roster.students.length} swimmers
                    </p>
                    {(isCustom || view.isChangedFromRegistered) && <p>Class level · {roster.level}</p>}
                </div>
                <button type="button" className={button} onClick={() => view.onPrint(roster)}>
                    Print
                </button>
            </header>
            {view.canEdit && (
                <details className="border-t border-line px-3 pb-1">
                    <summary className="min-h-11 cursor-pointer py-3 font-medium text-secondary">
                        {isCustom ? "Roster level" : "Class level"} · {roster.level}
                    </summary>
                    {isCustom && (
                        <p>This changes the printed sheet only. Swimmers keep their own class levels.</p>
                    )}
                    {view.hasOwnLevels ? (
                        <button
                            type="button"
                            className={button}
                            onClick={() => view.onModeChange("class")}
                        >
                            Use one level for the whole class
                        </button>
                    ) : (
                        <LevelSelect
                            ariaLabel="Class level"
                            value={roster.level}
                            onChange={view.onClassLevelSelect}
                        />
                    )}
                    {!isCustom && !view.hasOwnLevels && view.isChangedFromRegistered && (
                        <button type="button" className={button} onClick={view.onResetClassLevel}>
                            Reset to {view.registeredLevel}
                        </button>
                    )}
                </details>
            )}
            {view.switchBackOpen && (
                <SwitchBackDialog
                    classLevel={roster.level}
                    swimmers={view.ownLevelStudents}
                    sharedLevel={view.sharedLevel}
                    onCancel={view.onCancelSwitchBack}
                    onSetAll={view.onSetAll}
                    onMakeClassLevel={view.onMakeClassLevel}
                />
            )}
            {view.saveStatus && (
                <p role="status" className="px-3">
                    {view.saveStatus === "saving" ? "Saving…" : "Saved"}
                </p>
            )}
            {view.failures.map((f) => (
                <div role="alert" className="p-3" key={f.target}>
                    {f.message}
                    <button type="button" className={button} onClick={() => view.onRetry(f.target)}>
                        Retry
                    </button>
                </div>
            ))}
            {matches.map((s) => {
                const id = JSON.stringify([roster.code, s.id]);
                const name = s.name.replace(/"/g, "");
                const own = formatLevelName(s.level) !== roster.level && !isCustom && !s.waitlist;
                return (
                    <div key={s.id} className="border-t border-line">
                        <button
                            type="button"
                            className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium"
                            aria-expanded={id === expanded}
                            onClick={() => toggle(id)}
                        >
                            <span>
                                {name}
                                {s.waitlist && " · Waitlist"}
                                {own && (
                                    <small className="block text-secondary">
                                        {formatLevelName(s.level)} · Own level
                                    </small>
                                )}
                                {isCustom && (
                                    <small className="block">
                                        {s.service_name} · {s.time}
                                    </small>
                                )}
                            </span>
                            <span aria-hidden="true">{expanded === id ? "−" : "+"}</span>
                        </button>
                        {id === expanded && (
                            <div className="grid gap-2 bg-bg p-3">
                                <p>
                                    Registered · {s.registered_level || s.service_name} · #{s.code}
                                </p>
                                {s.age && <p>Age · {s.age}</p>}
                                {model.canViewContacts && s.phone && <p>Contact · {s.phone}</p>}
                                {view.canEdit && !isCustom && !s.waitlist ? (
                                    <>
                                        <label>
                                            Working level
                                            <LevelSelect
                                                ariaLabel={name + " level"}
                                                value={s.level}
                                                onChange={(level) =>
                                                    view.onStudentLevelChange(s.id, level)
                                                }
                                            />
                                        </label>
                                        {own && (
                                            <button
                                                type="button"
                                                className={button}
                                                onClick={() =>
                                                    view.onStudentLevelChange(s.id, roster.level)
                                                }
                                            >
                                                Reset to {roster.level}
                                            </button>
                                        )}
                                    </>
                                ) : (
                                    <p>Working level · {s.level}</p>
                                )}
                            </div>
                        )}
                    </div>
                );
            })}
            {open && (
                <button
                    data-open-class={roster.code}
                    type="button"
                    className="min-h-12 w-full border-t border-line font-medium text-secondary"
                    onClick={open}
                >
                    View full class
                </button>
            )}
        </article>
    );
}

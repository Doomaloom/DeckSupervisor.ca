import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatLevelName } from "../../../shared/levels/formatLevelName";
import type { useRostersLogic } from "./Rosters.logic";
import MobileRosterCard, { type MobileRosterCardModel, mobileRosterButtonClass } from "./MobileRosterCard";
import { initialFilters, instructor, searchClasses, start } from "./mobileSearch";

type Model = MobileRosterCardModel &
    Pick<
        Extract<ReturnType<typeof useRostersLogic>, { view: "partTime" }>,
        "sortedRosterItems" | "sessionLabel" | "emptyMessage"
    >;

const field = "block w-full min-w-0 rounded border border-control bg-accent p-2 text-base text-text min-h-11";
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
        const offset = (panel.current?.getBoundingClientRect().top ?? 0) - parent.getBoundingClientRect().top;
        nextTop.current = parent.scrollTop + Math.min(0, offset);
        setExpanded("");
    };
    useLayoutEffect(() => {
        if (nextTop.current !== null) {
            scrollParent().scrollTop = nextTop.current;
            nextTop.current = null;
            if (restoreFocus.current !== null) {
                const buttons = panel.current?.querySelectorAll<HTMLButtonElement>("button[data-open-class]");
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
        ["instructor", "Instructor", unique(items.map(({ roster }) => instructor(roster.instructor))).sort()],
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
                        className={mobileRosterButtonClass + " shrink-0 bg-accent"}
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
                        <button type="submit" className={mobileRosterButtonClass} value="reset">
                            Reset
                        </button>
                        <button
                            type="button"
                            className={mobileRosterButtonClass}
                            onClick={() => dialog.current?.close()}
                        >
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
                        className={mobileRosterButtonClass}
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
                <MobileRosterCard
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

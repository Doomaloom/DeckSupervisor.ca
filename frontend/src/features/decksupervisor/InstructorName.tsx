import { CheckIcon, ChevronDownIcon, LinkIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "../../app/providers/AuthContext";
import { TextInput } from "../../general-components";
import { sessionsApi, type InstructorMatch } from "../../lib/serverApi";
import { lookupPause } from "./instructorLookup";

type Draft = { display_name: string; account_id?: string | null; link_account_id?: string; choice?: { id?: string; detail: string } };
type Props = {
    row: Draft;
    sessionId?: string;
    label: string;
    actions?: ReactNode;
    busy: boolean;
    required?: boolean;
    onChange: (change: Omit<Draft, "account_id">) => void;
};

export default function InstructorName({ row, label, sessionId, busy, required = true, onChange, actions }: Props) {
    const { user, profile, isGuest, workflowCapabilities } = useAuth();
    const id = useId();
    const search = sessionId && !row.account_id && !isGuest && user && profile?.id === user.id
        && profile.instructor_search && workflowCapabilities.supervisor;
    const linked = actions && row.account_id;
    function nameOnly(display_name: string) {
        onChange({ display_name, link_account_id: undefined, choice: undefined });
    }
    return (
        <div className="contents text-sm font-medium">
            <label htmlFor={id} className="col-start-1 row-start-1">{label}</label>
            <div className={actions ? "col-start-1 row-start-2 min-w-0" : "col-span-full row-start-2 min-w-0"}>
                {search && sessionId ? (
                    <Picker key={JSON.stringify([user.id, sessionId])} id={id} userId={user.id}
                        row={row} busy={busy} required={required} sessionId={sessionId} onChange={onChange} hasLinkAction={!!actions} />
                ) : (
                    <>
                        <div className="relative">
                            <TextInput id={id} required={required} pattern={required ? ".*\\S.*" : undefined}
                                autoComplete="off" value={row.display_name}
                                aria-describedby={row.link_account_id ? id + "-pending" : undefined}
                                className={`min-h-11 w-full text-base${linked ? " pr-10" : ""}`} disabled={busy}
                                onChange={event => nameOnly(event.target.value)} />
                            {linked && (
                                <LinkIcon aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-5 -translate-y-1/2 text-primary" />
                            )}
                        </div>
                        {row.link_account_id && (
                            <button type="button" id={id + "-pending"} disabled={busy} className="min-h-11 text-left underline"
                                onClick={() => {
                                    nameOnly(row.display_name);
                                    document.getElementById(id)?.focus();
                                }}>
                                Account selected · Remove link before saving
                            </button>
                        )}
                    </>
                )}
            </div>
            {actions}
        </div>
    );
}

function useMatches(userId: string, sessionId: string, query: string) {
    const [result, setResult] = useState<{ query: string; matches: InstructorMatch[] | string }>();
    useEffect(() => {
        setResult(undefined);
        if (Array.from(query).length < 2) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            const pause = lookupPause("name", userId);
            if (pause) return setResult({ query, matches: pause });
            void sessionsApi.searchInstructorAccounts(sessionId, query, controller.signal)
                .then(({ accounts }) => {
                    if (!controller.signal.aborted) setResult({ query, matches: accounts });
                })
                .catch(error => {
                    if (!controller.signal.aborted) {
                        setResult({ query, matches: lookupPause("name", userId, error) ?? "Search unavailable." });
                    }
                });
        }, 300);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [userId, sessionId, query]);
    return result?.query === query ? result.matches : undefined;
}

function Highlight({ name, query }: { name: string; query: string }) {
    const start = name.toLowerCase().indexOf(query.toLowerCase());
    if (start < 0) return <span>{name}</span>;
    const end = start + query.length;
    return <span>{name.slice(0, start)}<strong>{name.slice(start, end)}</strong>{name.slice(end)}</span>;
}

function Picker({ id, userId, sessionId, row, busy, required, onChange, hasLinkAction }: Omit<Required<Props>, "label" | "actions"> & {
    id: string;
    userId: string;
    hasLinkAction: boolean;
}) {
    const input = useRef<HTMLInputElement>(null);
    const edit = useRef<HTMLButtonElement>(null);
    const restoreFocus = useRef(false);
    const [editing, setEditing] = useState(false);
    const [active, setActive] = useState<string>();
    const choice = row.choice?.id === row.link_account_id ? row.choice : undefined;
    const open = editing && !busy && !choice;
    const query = row.display_name.trim();
    const lookup = query.replace(/\s+/g, " ");
    const matches = useMatches(userId, sessionId, open ? lookup : "");
    const options = Array.isArray(matches) ? matches.filter(match => match.id && match.display_name) : [];
    if (query) options.push({ id: null, display_name: query });
    const index = options.findIndex(option => (option.id ?? "name-only") === active);
    const activeId = open && index >= 0 ? id + "-" + index : undefined;

    useLayoutEffect(() => {
        if (!restoreFocus.current) return;
        restoreFocus.current = false;
        if (choice) edit.current?.focus();
        else {
            input.current?.focus();
            input.current?.select();
        }
    }, [choice]);
    useEffect(() => {
        if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
    }, [activeId]);

    function expand(value: boolean) {
        setEditing(value);
        setActive(undefined);
    }
    function choose(match: InstructorMatch) {
        expand(false);
        restoreFocus.current = true;
        onChange({
            display_name: match.display_name,
            link_account_id: match.id ?? undefined,
            choice: { id: match.id ?? undefined, detail: match.id ? match.detail || "Account selected" : "Name only" },
        });
    }
    function beginEdit() {
        restoreFocus.current = true;
        expand(true);
        onChange({ display_name: row.display_name, link_account_id: undefined, choice: undefined });
    }
    const border = "rounded-2xl border border-control bg-bg text-text focus-within:ring-2 focus-within:ring-primary";
    if (choice) {
        return (
            <button type="button" id={id} ref={edit} disabled={busy} onClick={beginEdit}
                aria-label={`Edit ${row.display_name}, ${choice.detail}`}
                onKeyDown={event => {
                    if (event.key === "Delete" || event.key === "Backspace") {
                        event.preventDefault();
                        beginEdit();
                    }
                }}
                className={`${border} flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left`}>
                {choice.id && <CheckIcon aria-hidden className="size-5 shrink-0 text-primary" />}
                <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
                    <strong>{row.display_name}</strong>
                    <span className="text-muted">{choice.detail}</span>
                </span>
                <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
            </button>
        );
    }
    let message = "";
    if (Array.from(query).length < 2) message = "Type at least two characters to search.";
    else if (typeof matches === "string") message = matches + " You can save the name without linking.";
    else if (!matches) message = "Searching…";
    else if (!matches.length) message = "No matches. You can save the name without linking.";
    else if (matches.some(match => !match.id)) message = hasLinkAction
        ? "Multiple accounts share a name. Use Link to find an account by email."
        : "Multiple accounts share a name. Save the name and link by exact email in Manage Session.";

    return (
        <div className={border} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) expand(false);
        }}>
            <div className="flex items-center">
                <MagnifyingGlassIcon aria-hidden className={`ml-3 size-5 shrink-0 text-muted${hasLinkAction ? " max-sm:hidden" : ""}`} />
                <input ref={input} id={id} role="combobox" aria-autocomplete="list" aria-expanded={open}
                    aria-controls={id + "-choices"} aria-activedescendant={activeId} aria-describedby={id + "-message"}
                    required={required} pattern={required ? ".*\\S.*" : undefined}
                    autoComplete="off" spellCheck={false} disabled={busy}
                    placeholder={hasLinkAction ? "Search" : "Find an instructor"}
                    className="min-h-11 min-w-0 flex-1 bg-transparent px-2 text-base outline-none"
                    value={row.display_name} onFocus={() => expand(true)} onClick={() => expand(true)}
                    onChange={event => {
                        expand(true);
                        onChange({ display_name: event.target.value, link_account_id: undefined, choice: undefined });
                    }}
                    onKeyDown={event => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Escape" && open) {
                            event.preventDefault();
                            event.stopPropagation();
                            expand(false);
                        } else if (event.key === "Enter") {
                            event.preventDefault();
                            if (!open) expand(true);
                            else if (index >= 0) choose(options[index]);
                        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            setEditing(true);
                            if (!options.length) return;
                            const step = event.key === "ArrowDown" ? 1 : -1;
                            const next = index < 0 ? (step === 1 ? 0 : options.length - 1)
                                : (index + step + options.length) % options.length;
                            setActive(options[next].id ?? "name-only");
                        }
                    }} />
                <button type="button" tabIndex={-1} aria-label="Toggle suggestions" disabled={busy}
                    className="grid size-11 shrink-0 place-items-center" onMouseDown={event => event.preventDefault()}
                    onClick={() => { input.current?.focus(); expand(!open); }}>
                    <ChevronDownIcon aria-hidden className="size-4" />
                </button>
            </div>
            <div id={id + "-message"} role="status" className="px-3 pb-2 text-muted empty:hidden">{open && message}</div>
            <div role="listbox" id={id + "-choices"} aria-label="Instructor accounts" hidden={!open}>
                {open && options.map((match, i) => {
                    const label = match.id ? [match.display_name, match.detail].filter(Boolean).join(", ")
                        : `Keep “${query}” as a name only`;
                    return (
                        <div key={match.id ?? "name-only"} id={id + "-" + i} role="option" aria-label={label}
                            aria-selected={index === i} onMouseDown={event => event.preventDefault()}
                            onClick={() => choose(match)}
                            className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 border-t border-control/40 px-3 py-2 font-normal [overflow-wrap:anywhere] last:rounded-b-2xl hover:bg-hover aria-selected:bg-hover aria-selected:shadow-[inset_3px_0_var(--accent)]">
                            {match.id ? <>
                                <Highlight name={match.display_name} query={lookup} />
                                {match.detail && <span className="text-muted">{match.detail}</span>}
                            </> : <span className="font-medium">{label}</span>}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

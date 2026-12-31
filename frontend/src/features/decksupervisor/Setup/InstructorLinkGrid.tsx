import { LinkIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { sessionsApi, type InstructorMatch, type InstructorQuery } from "../../../lib/serverApi";
import { lookupPause } from "../instructorLookup";
import type { LinkChoice } from "./StartingDraft";

export type LinkLookup = { userId: string; byName: boolean };
type Props = {
    lookup?: LinkLookup;
    names: string[];
    links: (LinkChoice | null)[];
    disabled: boolean;
    onLink: (index: number, choice: LinkChoice | null) => void;
    renderField: (index: number) => ReactNode;
};

const button = "inline-flex min-h-11 items-center justify-center gap-1 rounded border border-primary px-2 text-sm font-semibold text-primary disabled:opacity-50";
const normalize = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
function validName(name: string, minimum = 2) {
    const length = Array.from(name).length;
    return length >= minimum && length <= 120;
}

function useMatches(userId: string | undefined, query?: InstructorQuery) {
    // A re-render can rebuild the draft array without changing the search.
    const key = JSON.stringify(query);
    const [result, setResult] = useState<{ key: string; userId: string; matches: InstructorMatch[] | string }>();
    useEffect(() => {
        setResult(undefined);
        if (!key || !userId) return;
        const body: InstructorQuery = JSON.parse(key);
        const method = body.email ? "email" : "name";
        const controller = new AbortController();
        const { signal } = controller;
        const timer = setTimeout(async () => {
            const pause = lookupPause(method, userId);
            if (pause) return setResult({ key, userId, matches: pause });
            try {
                const matches: InstructorMatch[] = [];
                if (body.names) {
                    for (let i = 0; i < body.names.length && !signal.aborted; i += 100) {
                        matches.push(...(await sessionsApi.instructorMatches({ names: body.names.slice(i, i + 100) }, signal)).accounts);
                    }
                } else {
                    matches.push(...(await sessionsApi.instructorMatches(body, signal)).accounts);
                }
                if (!signal.aborted) setResult({ key, userId, matches });
            } catch (error) {
                if (!signal.aborted) setResult({ key, userId, matches: lookupPause(method, userId, error) ?? "Account search unavailable. Try again later." });
            }
        }, 350);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [key, userId]);
    return result && result.key === key && result.userId === userId ? result.matches : undefined;
}

function choice(account: InstructorMatch): LinkChoice | null {
    return account.id ? { id: account.id, display_name: account.display_name, detail: account.detail ?? "" } : null;
}

function Picker({ lookup, name, used, close, pick }: {
    lookup: LinkLookup;
    name: string;
    used: Set<string>;
    close: () => void;
    pick: (account: LinkChoice) => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const node = dialog.current!;
        node.showModal?.();
        return () => node.close?.();
    }, []);
    const [input, setInput] = useState(lookup.byName ? name : "");
    const term = input.trim();
    const email = !lookup.byName || term.includes("@");
    const valid = email ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(term) : validName(term);
    const matches = useMatches(lookup.userId, !valid ? undefined : email ? { email: term } : { name: term });
    const status = !valid ? (email ? "Enter an exact email address." : "Enter 2 to 120 characters.")
        : !matches ? "Searching…" : typeof matches === "string" ? matches
        : !matches.length ? "No accounts found. You can keep the name without linking."
        : matches.some(account => !account.id) ? "Use an exact email to distinguish accounts with the same details."
        : `${matches.length} account${matches.length === 1 ? "" : "s"} found`;
    return (
        <dialog ref={dialog} open={typeof HTMLDialogElement.prototype.showModal !== "function" || undefined}
            aria-label={`Choose account for ${name}`} onCancel={close}
            className="m-auto w-[94vw] max-w-md space-y-3 rounded-card border border-secondary/20 bg-accent p-5 text-sm text-text shadow-xl backdrop:bg-black/40 [overflow-wrap:anywhere]">
            <h3 className="text-lg font-semibold">Choose account for {name}</h3>
            <label className="grid gap-1 font-medium">
                {lookup.byName ? "Name or exact email" : "Exact email"}
                <input className="min-h-11 min-w-0 rounded border border-secondary/30 bg-accent px-3 text-base"
                    autoComplete="off" value={input} onChange={event => setInput(event.target.value)}
                    onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
            </label>
            <p role="status">{status}</p>
            {Array.isArray(matches) && matches.map((match, i) => {
                const account = choice(match);
                if (!account) return null;
                if (email && !account.detail) account.detail = "Exact email match";
                const taken = used.has(account.id);
                const action = taken ? "Already linked" : "Link";
                return (
                    <div key={i} className="flex items-center justify-between gap-2">
                        <div><strong>{account.display_name}</strong><p>{account.detail}</p></div>
                        <button type="button" className={button} disabled={taken} onClick={() => pick(account)}
                            aria-label={`${action} ${account.display_name} ${account.detail}`}>{action}</button>
                    </div>
                );
            })}
            <button type="button" className={button} onClick={close}>Cancel</button>
        </dialog>
    );
}

export default function InstructorLinkGrid({ lookup, names, links, disabled, onLink, renderField }: Props) {
    const [selected, setSelected] = useState<number | null>(null);
    const unique = lookup?.byName ? [...new Set(names.map(normalize).filter(name => validName(name, 1)))] : [];
    const matches = useMatches(lookup?.userId, unique.length ? { names: unique } : undefined);
    const byName = new Map<string, InstructorMatch[]>();
    if (Array.isArray(matches)) {
        for (const match of matches) {
            const key = normalize(match.display_name);
            const group = byName.get(key) ?? [];
            group.push(match);
            byName.set(key, group);
        }
    }
    const used = new Set(links.flatMap(link => link ? [link.id] : []));
    function actions(i: number, name: string) {
        const linked = links[i];
        if (linked) return <>
            <span className="inline-flex min-w-0 items-center gap-1 text-primary">
                <LinkIcon aria-hidden className="size-4 shrink-0" />
                <span className="min-w-0">Linked · {linked.display_name} {linked.detail}</span>
            </span>
            <button type="button" disabled={disabled} className={button} aria-label={`Unlink ${name}`}
                onClick={() => onLink(i, null)}>Unlink</button>
        </>;
        const group = byName.get(normalize(name)) ?? [];
        const single = group.length === 1 && choice(group[0]);
        const search = single ? "Search other accounts" : group.length ? "Choose account" : "Link account";
        return <>
            {single ? (
                <button type="button" className={button} disabled={disabled || used.has(single.id)}
                    onClick={() => onLink(i, single)}>
                    <LinkIcon aria-hidden className="size-4 shrink-0" />
                    <span>{used.has(single.id) ? "Already linked" : "Link"} {single.detail || single.display_name}</span>
                </button>
            ) : group.length ? <span>{group.length > 1 ? `${group.length} matches` : "Exact email needed"}</span>
                : Array.isArray(matches) && validName(name, 1) && <span>No match</span>}
            <button type="button" className={button} disabled={disabled} onClick={() => setSelected(i)}
                title={search} aria-label={`${search} for ${name}`}>
                <MagnifyingGlassIcon aria-hidden className="size-4" />{!single && search}
            </button>
        </>;
    }

    return <>
        {lookup && <div className="space-y-1 text-sm text-secondary/80">
            <p aria-live="polite">{used.size} of {names.length} linked · Optional</p>
            {!lookup.byName && <p>Link by exact email. For name matches, turn on “Search for accounts as I type instructor names” in Account.</p>}
        </div>}
        {typeof matches === "string" && <p role="status" className="text-sm">{matches} You can still link by exact email.</p>}
        <div className="grid items-start gap-3 sm:grid-cols-2">
            {names.map((name, i) => (
                <div key={i} className="min-w-0 space-y-1">
                    {renderField(i)}
                    {lookup && name.trim() && <div className="flex flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere]">
                        {actions(i, name.trim())}
                    </div>}
                </div>
            ))}
        </div>
        {lookup && !disabled && selected !== null && names[selected]?.trim() && (
            <Picker key={JSON.stringify([lookup.userId, lookup.byName, selected, names[selected]])}
                lookup={lookup} used={used} name={names[selected].trim()} close={() => setSelected(null)}
                pick={account => {
                    onLink(selected, account);
                    setSelected(null);
                }} />
        )}
    </>;
}

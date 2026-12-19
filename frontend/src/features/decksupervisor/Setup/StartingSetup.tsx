import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useBlocker } from "react-router-dom";
import InstructorForm from "./InstructorForm";
import TaskList, { titles } from "./TaskList";
import { StartingDraftContext, type StartingDraft } from "./StartingDraft";

const CheckingSetup = createContext<((checking: boolean) => void) | null>(null);

// The access, roster and setup checks still run. While they do, keep the same
// editable form mounted instead of swapping it for three successive spinners.
export function SetupLoading({ children }: { children: ReactNode }) {
    const checking = useContext(CheckingSetup);
    useLayoutEffect(() => {
        checking?.(true);
        return () => checking?.(false);
    }, [checking]);
    return checking ? null : <p role="status">{children}</p>;
}

export function SetupHandoff({ starting, accountId, sessionId, children }: {
    starting?: StartingDraft; accountId?: string; sessionId?: string; children: ReactNode;
}) {
    const handoff = useContext(StartingDraftContext);
    const [checking, setChecking] = useState(false);
    const current = handoff?.current;
    const opening = current && current.accountId === accountId && sessionId && current.sessionId === sessionId
        ? current : undefined;
    const draft = starting ?? opening;
    return (
        <CheckingSetup.Provider value={draft ? setChecking : null}>
            {starting ? <SetupLoading>Creating session…</SetupLoading> : children}
            {draft && (starting || checking) && <StartingSetup draft={draft} />}
        </CheckingSetup.Provider>
    );
}

function StartingSetup({ draft }: { draft: StartingDraft }) {
    const blocker = useBlocker(({ nextLocation }) =>
        !(draft.sessionId && nextLocation.pathname === "/setup"));
    useEffect(() => {
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, []);
    return (
        <div className="mx-auto grid w-full min-w-0 max-w-6xl auto-rows-min grid-cols-1 content-start gap-5 text-text">
            <TaskList step="instructors" staffed={false} complete={false} busy select={() => {}} />
            <div>
                <p className="text-sm font-semibold">Task 1 of 2</p>
                <h1 className="mt-1 text-3xl font-semibold">{titles.instructors}</h1>
            </div>
            {blocker.state === "blocked" && <p role="alert">Please wait for the roster import to finish before leaving setup.</p>}
            <InstructorForm starting={draft} />
        </div>
    );
}

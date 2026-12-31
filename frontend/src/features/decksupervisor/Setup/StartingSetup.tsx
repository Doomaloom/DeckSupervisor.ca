import { useContext, useEffect, useRef, type ComponentProps } from "react";
import { useBlocker } from "react-router-dom";
import SchematicUpload from "./SchematicUpload";
import TaskList, { titles } from "./TaskList";
import { StartingDraftContext } from "./StartingDraft";

type Props = ComponentProps<typeof SchematicUpload> & { label: string; onBack: () => void };

export default function StartingSetup({ label, onBack, ...upload }: Props) {
    const heading = useRef<HTMLHeadingElement>(null);
    const handoff = useContext(StartingDraftContext);
    const blocker = useBlocker(({ nextLocation }) =>
        upload.disabled && !(handoff?.current && nextLocation.pathname === "/setup"));
    useEffect(() => { heading.current?.focus(); }, []);
    useEffect(() => {
        if (!upload.disabled) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [upload.disabled]);

    return (
        <div className="mx-auto grid w-full min-w-0 max-w-6xl auto-rows-min grid-cols-1 content-start gap-5 pb-8 text-text">
            <TaskList step="instructors" staffed={false} complete={false} busy select={() => {}} />
            <div>
                <p className="text-sm font-semibold">Task 1 of 2</p>
                <h1 ref={heading} tabIndex={-1} className="mt-1 text-3xl font-semibold outline-none">{titles.instructors}</h1>
                <p className="mt-1 text-secondary/80">{label}</p>
            </div>
            {blocker.state === "blocked" && <p role="alert">Please wait for the roster import to finish before leaving setup.</p>}
            <SchematicUpload {...upload} />
            {upload.disabled && <p role="status">Creating session and importing the roster…</p>}
            <button type="button" onClick={onBack} disabled={upload.disabled}
                className="min-h-11 justify-self-start rounded border border-secondary/25 bg-accent px-4 font-semibold disabled:opacity-50">
                Back to sessions
            </button>
        </div>
    );
}

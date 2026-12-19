import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, LockClosedIcon } from "@heroicons/react/24/outline";
import type { SetupProgress } from "../../../lib/api/sessions/setup";

export type Step = NonNullable<SetupProgress["step"]>;

export const titles = { instructors: "Add instructors", schematic: "Build the schematic" };

export default function TaskList({ step, staffed, complete, busy, select }: {
    step: Step;
    staffed: boolean;
    complete: boolean;
    busy: boolean;
    select: (step: Step) => void;
}) {
    const [target, setTarget] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => setTarget(document.getElementById("setup-sidebar")), []);
    const steps: Step[] = ["instructors", "schematic"];
    const content = (
        <nav className="grid min-w-0 gap-3 bg-[var(--rail)] p-4 text-[var(--rail-text)]" aria-label="Setup tasks">
            <h2 className="text-xl font-semibold">Session setup</h2>
            <div className="text-sm">{complete ? 2 : staffed ? 1 : 0} of 2 tasks complete</div>
            <div className="flex gap-1" aria-hidden="true">
                {[staffed, complete].map((done, i) => (
                    <span key={i} className={"h-1 flex-1 rounded " + (done ? "bg-current" : "bg-current opacity-25")} />
                ))}
            </div>
            <ol className="grid gap-2">
                {steps.map((id, index) => {
                    const done = index === 0 ? staffed : complete;
                    const locked = index === 1 && !staffed;
                    return (
                        <li key={id}>
                            <button type="button" disabled={busy || locked}
                                aria-current={step === id ? "step" : undefined}
                                className={"flex w-full items-center gap-3 rounded p-3 text-left " +
                                    (step === id ? "bg-[var(--selected)] text-[var(--selected-text)]" :
                                        "bg-[var(--rail-item)] hover:bg-[var(--rail-hover)]")}
                                onClick={() => select(id)}>
                                <span className="grid size-8 shrink-0 place-items-center rounded border border-current">
                                    {done ? <CheckIcon className="size-5" /> : locked ?
                                        <LockClosedIcon className="size-4" /> : index + 1}
                                </span>
                                <span className="text-sm font-semibold">
                                    {titles[id]}
                                    <span className="block text-xs font-normal">
                                        {done ? "Done" : locked ? "Waiting for instructors" : "Next up"}
                                    </span>
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ol>
        </nav>
    );
    return target ? createPortal(content, target) : content;
}

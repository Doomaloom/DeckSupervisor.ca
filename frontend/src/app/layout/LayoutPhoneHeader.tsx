import { Bars3Icon, XMarkIcon } from "@heroicons/react/24/outline";
import type { RefObject } from "react";
import { Link } from "react-router-dom";

type Props = {
    buttonRef: RefObject<HTMLButtonElement>;
    open: boolean;
    setup: boolean;
    subtitle: string;
    onToggle: () => void;
};

export function LayoutPhoneHeader({ buttonRef, open, setup, subtitle, onToggle }: Props) {
    return (
        <>
            {open && (
                <div
                    className="fixed inset-x-0 bottom-0 top-[52px] z-30 md:hidden"
                    aria-hidden="true"
                    onClick={onToggle}
                />
            )}
            <header
                data-component="layout-mobile-header"
                className="relative z-40 flex h-[52px] shrink-0 items-center justify-between gap-3 bg-[var(--rail)] px-4 text-white [--focus:var(--rail-focus)] md:hidden"
            >
                <div className="min-w-0">
                    <Link
                        to="/"
                        className="block truncate text-sm font-semibold leading-tight text-white no-underline"
                    >
                        DeckSupervisor.ca
                    </Link>
                    <p className="truncate text-xs opacity-90">{subtitle}</p>
                </div>
                <button
                    ref={buttonRef}
                    type="button"
                    className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded bg-white/20 px-2 text-white"
                    aria-label={open ? "Close menu" : setup ? "Open setup tasks" : "Open menu"}
                    aria-expanded={open}
                    aria-controls="layout-sidebar"
                    onClick={onToggle}
                >
                    {setup && !open && <span className="text-xs font-medium">Tasks</span>}
                    {open
                        ? <XMarkIcon className="h-6 w-6" aria-hidden="true" />
                        : <Bars3Icon className="h-6 w-6" aria-hidden="true" />}
                </button>
            </header>
        </>
    );
}

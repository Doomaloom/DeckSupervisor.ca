import { useState, type ReactNode } from "react";
import type { StaffAppointments, StaffPlace } from "../../../lib/serverApi";

export const button = "rounded-lg bg-primary px-4 py-2 font-semibold text-onAction hover:bg-actionHover disabled:opacity-50";
export const panel = "space-y-3 rounded-xl border border-line bg-accent p-3 sm:p-5 shadow-sm";

export function placeName(data: StaffAppointments, place: StaffPlace) {
    return place.centreId
        ? data.centres.find(c => c.id === place.centreId)?.name ?? place.centreId
        : "Family · " + (data.families.find(f => f.id === place.familyId)?.name ?? place.familyId);
}

export const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export function Action({ label, submit, children, confirm, disabled }: {
    label: string;
    submit: (form: FormData) => Promise<string | void>;
    children?: ReactNode;
    confirm?: string;
    disabled?: boolean;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const [message, setMessage] = useState("");
    return <form onSubmit={async event => {
        event.preventDefault();
        if (busy || disabled || (confirm && !window.confirm(confirm))) return;
        const values = new FormData(event.currentTarget);
        setBusy(true);
        setError(false);
        setMessage("");
        try {
            setMessage(await submit(values) || "");
        } catch {
            setError(true);
        } finally {
            setBusy(false);
        }
    }}>
        <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-3">
            {children}
            <button disabled={disabled} className={confirm ? "rounded-lg border border-danger px-3 py-2 font-semibold text-danger" : button}>
                {busy ? "Working…" : label}
            </button>
        </fieldset>
        {error && <p role="alert" className="mt-2 text-danger">Couldn’t complete this action. Check your entries and access, then try again.</p>}
        {message && <p role="status" className="mt-2 break-all text-success">{message}</p>}
    </form>;
}

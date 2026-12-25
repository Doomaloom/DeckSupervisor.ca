import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "../../../app/providers/AuthContext";
import { ActionButton, Notice, TextInput } from "../../../general-components";
import type { RequestError } from "../../../lib/http/request";
import { type SessionLinkAccount, sessionsApi } from "../../../lib/serverApi";
import { lookupPause } from "../instructorLookup";
import { isConflictError } from "../session-management/utils/swimmingSessions";
import type { EditableInstructorRow } from "./sessionDrafts";

export function InstructorLinkDialog({
    sessionId, row, number, busy, onConfirm, onClose,
}: {
    sessionId: string;
    row: EditableInstructorRow;
    number: number;
    busy: boolean;
    onConfirm: (account: SessionLinkAccount) => Promise<void>;
    onClose: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const node = dialog.current!;
        node.showModal?.();
        return () => node.close?.();
    }, []);

    const [error, setError] = useState("");
    const { user } = useAuth();
    const [email, setEmail] = useState("");
    // Editing the email invalidates an earlier lookup, even if its response arrives last.
    const lookupVersion = useRef(0);
    const [match, setMatch] = useState<{ account: SessionLinkAccount; email: string }>();
    const [working, setWorking] = useState(false);

    async function handleLookup(event: FormEvent) {
        event.preventDefault();
        const trimmed = email.trim();
        if (!user || !trimmed || working || busy) return;
        const pause = lookupPause("email", user.id);
        if (pause) return setError(pause);
        const version = ++lookupVersion.current;
        setWorking(true);
        setMatch(undefined);
        setError("");
        try {
            const { account } = await sessionsApi.lookupLinkAccount(sessionId, trimmed);
            if (lookupVersion.current === version) setMatch({ account, email: trimmed });
        } catch (error) {
            const pause = lookupPause("email", user.id, error);
            if (lookupVersion.current === version) {
                setError(pause ?? ((error as RequestError | undefined)?.status === 404
                    ? "No confirmed account matched that exact email."
                    : "Account lookup unavailable. Try again later."));
            }
        } finally {
            setWorking(false);
        }
    }

    const name = row.savedName || row.display_name.trim() || `instructor ${number}`;
    const needsName = !row.id && !row.display_name.trim() && !match?.account.display_name?.trim();

    async function confirm(account: SessionLinkAccount) {
        setError("");
        try {
            await onConfirm(account);
            onClose();
        } catch (err) {
            setError(isConflictError(err)
                ? "This account is already linked to another instructor in this session."
                : "Could not update instructor link.");
        }
    }

    return (
        <dialog ref={dialog} open={typeof HTMLDialogElement.prototype.showModal !== "function" || undefined}
            aria-label={`Link account for ${name}`}
            onCancel={event => busy ? event.preventDefault() : onClose()}
            className="m-auto w-[94vw] max-w-md space-y-4 rounded-card border border-secondary/20 bg-accent p-5 text-sm text-text shadow-xl backdrop:bg-black/40 [overflow-wrap:anywhere]">
            <h4 className="text-lg font-semibold">Link account for {name}</h4>
            <form className="grid gap-3" onSubmit={handleLookup}>
                <label className="grid min-w-0 gap-1 font-medium">
                    Account email
                    <TextInput type="email" required autoComplete="off" placeholder="instructor@example.com"
                        aria-label={`Account email for ${name}`} value={email} disabled={busy}
                        onChange={event => {
                            lookupVersion.current++;
                            setEmail(event.target.value);
                            setMatch(undefined);
                            setError("");
                        }} />
                </label>
                <ActionButton type="submit" variant="outline" disabled={busy || working || !email.trim()}>
                    Find account
                </ActionButton>
            </form>
            {error && <Notice tone="danger" role="alert">{error}</Notice>}
            {match && (
                <div role="status" className="space-y-1 rounded-xl bg-bg p-3">
                    <strong>{match.account.display_name || match.email}</strong>
                    <p>{needsName ? "Enter an instructor name on the roster before selecting this account."
                        : row.id ? "Linking grants access immediately."
                        : "The account will be linked when you save instructors."}</p>
                </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                <ActionButton variant="outline" disabled={busy} onClick={onClose}>Cancel</ActionButton>
                {match && (
                    <ActionButton variant="primary" disabled={busy || working || needsName}
                        onClick={() => void confirm(match.account)}>
                        {row.id ? "Link instructor" : "Select account"}
                    </ActionButton>
                )}
            </div>
        </dialog>
    );
}

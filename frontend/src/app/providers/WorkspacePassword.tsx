import { useCallback, useRef, useState } from "react";
import { reauthenticateWorkspace } from "../../lib/auth/authClient";
import { WorkspaceError } from "../../platform/private-workspace";

type Challenge = {
    accountId: string;
    controller: AbortController;
    resolve: () => void;
    reject: (error: WorkspaceError) => void;
};

export function useWorkspacePassword() {
    const pending = useRef<Challenge | null>(null);
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    const cancel = useCallback(() => {
        const request = pending.current;
        if (!request) return;
        pending.current = null;
        request.controller.abort();
        request.reject(new WorkspaceError("locked"));
        setOpen(false);
    }, []);

    const challenge = useCallback((accountId: string) => new Promise<void>((resolve, reject) => {
        if (pending.current) return reject(new WorkspaceError("locked"));
        pending.current = { accountId, controller: new AbortController(), resolve, reject };
        setFailed(false);
        setBusy(false);
        setOpen(true);
    }), []);

    const dialog = open && (
        <dialog aria-labelledby="workspace-password-heading"
            className="m-auto rounded-2xl p-6 shadow-lg backdrop:bg-black/50"
            ref={element => {
                if (!element || element.open) return;
                if (element.showModal) element.showModal();
                else element.open = true;
            }}
            onCancel={cancel}>
            <form className="grid gap-4" onSubmit={async event => {
                event.preventDefault();
                const request = pending.current;
                if (!request || busy) return;
                const form = event.currentTarget;
                const password = String(new FormData(form).get("password"));
                form.reset();
                setBusy(true);
                setFailed(false);
                try {
                    await reauthenticateWorkspace(request.accountId, password, request.controller.signal);
                    if (pending.current !== request) return;
                    pending.current = null;
                    setOpen(false);
                    request.resolve();
                } catch {
                    if (pending.current !== request) return;
                    setBusy(false);
                    setFailed(true);
                }
            }}>
                <h2 id="workspace-password-heading" className="text-lg font-semibold">Unlock private workspace</h2>
                <label>Account password
                    <input className="mt-1 block w-full rounded-lg border p-2" type="password"
                        autoComplete="current-password" name="password" disabled={busy} required />
                </label>
                {failed && <p role="alert">Unable to verify your account. Check your connection and password, then try again.</p>}
                <div className="flex justify-end gap-4">
                    <button type="button" onClick={cancel}>Cancel</button>
                    <button className="rounded-xl bg-primary px-4 py-2 text-white" disabled={busy} type="submit">
                        {busy ? "Verifying…" : "Verify password"}
                    </button>
                </div>
            </form>
        </dialog>
    );
    return { challenge, cancel, dialog };
}

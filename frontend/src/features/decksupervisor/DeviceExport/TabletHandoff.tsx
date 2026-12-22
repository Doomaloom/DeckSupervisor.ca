import { useEffect, useRef, useState } from 'react';
import { usePrivateWorkspace } from '../../../app/providers/PrivateWorkspaceContext';
import { handoffsApi, sessionsApi } from '../../../lib/serverApi';
import type { RequestError } from '../../../lib/http/request';
import type { buildPrivatePackage } from './services/buildPrivatePackage';

type Package = ReturnType<typeof buildPrivatePackage>;
type Prepared = { id: string; ref: string; expires: string; cancellation?: 'pending' | 'failed' };
type Pairing = { id: string; code: string; expires: string; serverUrl: string };

/** Same AES-GCM envelope used by roster handoffs: IV || ciphertext, bound to the handoff ID. */
export async function encryptTabletPackage(keyText: string, id: string, pkg: Package): Promise<string> {
    const raw = /^[a-f0-9]{64}$/i.test(keyText) ? Uint8Array.from(keyText.match(/../g)!, x => parseInt(x, 16)) : Uint8Array.from(atob(keyText), x => x.charCodeAt(0));
    try {
        const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plain = new TextEncoder().encode(JSON.stringify(pkg));
        try {
            const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id) }, key, plain));
            const output = new Uint8Array(iv.length + encrypted.length); output.set(iv); output.set(encrypted, iv.length);
            let binary = ''; for (const byte of output) binary += String.fromCharCode(byte);
            return btoa(binary);
        } finally { plain.fill(0); }
    } finally { raw.fill(0); }
}

type TabletHandoffProps = {
    sessionId: string;
    pkg: Package | null;
    classIds: string[];
};

const deliveryStyles = [
    'mt-6 grid grid-cols-1 gap-4 md:grid-cols-2',
    '[&>div]:min-w-0 [&>div]:space-y-3 [&>div]:rounded-card [&>div]:bg-accent [&>div]:p-4',
    '[&_code]:break-all [&_code]:select-all [&_label]:block',
    '[&_input]:block [&_input]:min-h-11 [&_input]:w-full [&_input]:border [&_input]:border-control [&_input]:bg-bg [&_input]:px-3',
    '[&_button]:min-h-11 [&_button]:w-full [&_button]:bg-primary [&_button]:px-3 [&_button]:text-onAction [&_button:disabled]:opacity-50',
].join(' ');

function pairingMessage(retrying: boolean, attemptId: string) {
    if (retrying) return 'Could not check the tablet. Retrying…';
    if (attemptId) return 'A tablet is waiting. Verify it is the tablet in front of you before approving.';
    return 'Waiting for the tablet to enter the code.';
}

export function TabletHandoff({ sessionId, pkg, classIds }: TabletHandoffProps) {
    const workspace = usePrivateWorkspace();
    const [email, setEmail] = useState('');
    const [recipient, setRecipient] = useState<{ id: string; name: string } | null>(null);
    const [prepared, setPrepared] = useState<Prepared | null>(null);

    const [handoffId, setHandoffId] = useState('');
    const [reference, setReference] = useState('');
    const [pairing, setPairing] = useState<Pairing | null>(null);
    const [retrying, setRetrying] = useState(false);
    const [attemptId, setAttemptId] = useState('');
    const validReference = /^[a-f0-9]{64}$/i.test(reference.trim());

    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const epoch = useRef(0);
    const currentScope = {
        sessionId,
        accountId: workspace.accountId,
        locked: workspace.isLocked,
        workspace: workspace.workspace,
    };
    const previousScope = useRef(currentScope);

    // Invalidate pending responses immediately, including ones that settle
    // between rendering the new workspace and clearing the previous fields.
    if (previousScope.current.sessionId !== currentScope.sessionId ||
        previousScope.current.accountId !== currentScope.accountId ||
        previousScope.current.locked !== currentScope.locked ||
        previousScope.current.workspace !== currentScope.workspace) {
        previousScope.current = currentScope;
        epoch.current++;
    }

    useEffect(() => {
        function clear() {
            epoch.current++;
            setEmail('');
            setRecipient(null);
            setPrepared(null);
            setHandoffId('');
            setReference('');
            setPairing(null);
            setAttemptId('');
            setRetrying(false);
            setBusy(false);
            setMessage('');
        }

        clear();
        const unsubscribe = workspace.onClear(clear);
        return () => {
            epoch.current++;
            unsubscribe();
        };
    }, [sessionId, workspace.accountId, workspace.isLocked, workspace.workspace, workspace.onClear]);

    useEffect(() => {
        if (!prepared) return;
        const remaining = Date.parse(prepared.expires) - Date.now();
        const timer = window.setTimeout(() => {
            setPrepared(null);
            setMessage('The handoff expired. Prepare a new package.');
        }, Math.max(0, remaining));
        return () => window.clearTimeout(timer);
    }, [prepared]);

    useEffect(() => {
        if (!pairing) return;
        const started = epoch.current;
        const deadline = Date.parse(pairing.expires);
        let active = true;
        let inFlight = false;
        const current = () => active && epoch.current === started;
        const end = (reason: string) => {
            if (!current()) return;
            active = false;
            setPairing(null);
            setAttemptId('');
            setRetrying(false);
            setMessage(reason);
        };
        const expire = () => end('The tablet code expired. Start again.');

        const poll = async () => {
            if (!current() || inFlight) return;
            if (Date.now() >= deadline) return expire();
            inFlight = true;
            try {
                const result = await handoffsApi.tabletStatus(pairing.id);
                if (!current()) return;
                if (Date.now() >= deadline) return expire();
                setRetrying(false);
                setAttemptId(result.pending ? result.attempt_id : '');
            } catch (error) {
                if (!current()) return;
                // Even a temporary outage invalidates the last waiting attempt.
                // Keep polling the same code until a fresh attempt is visible.
                setAttemptId('');
                const status = (error as RequestError | undefined)?.status;
                if (status && status >= 400 && status < 500 && ![408, 425, 429].includes(status)) {
                    end('The tablet request is no longer available. Start again.');
                } else {
                    setRetrying(true);
                }
            } finally {
                inFlight = false;
            }
        };

        void poll();
        const timer = window.setInterval(() => void poll(), 1000);
        // A stalled request must never keep an expired code on screen.
        const expiry = window.setTimeout(expire, Math.max(0, deadline - Date.now()));
        return () => {
            active = false;
            window.clearInterval(timer);
            window.clearTimeout(expiry);
        };
    }, [pairing]);

    function beginAction() {
        const started = epoch.current;
        setBusy(true);
        setMessage('');
        return () => epoch.current === started;
    }

    async function lookupRecipient() {
        const isCurrent = beginAction();
        try {
            const { account } = await sessionsApi.lookupLinkAccount(sessionId, email.trim());
            if (isCurrent()) setRecipient({ id: account.id, name: account.display_name || email });
        } catch (error) {
            if (isCurrent()) setMessage(error instanceof Error ? error.message : 'Recipient lookup failed.');
        } finally {
            if (isCurrent()) setBusy(false);
        }
    }

    async function preparePackage() {
        if (!pkg || !classIds.length || !recipient?.id || workspace.isLocked || busy) return;
        const isCurrent = beginAction();
        let unfinishedId: string | null = null;
        try {
            const result = await handoffsApi.prepare({
                session_id: sessionId,
                class_ids: classIds,
                recipient_account_id: recipient.id,
                field_scope: 'roster_names',
                kind: 'device_package',
            });
            unfinishedId = result.handoff_id;
            if (!isCurrent()) return;

            const ciphertext = await encryptTabletPackage(result.content_key, result.handoff_id, pkg);
            if (!isCurrent()) return;
            await handoffsApi.storeContent(result.handoff_id, ciphertext);
            if (!isCurrent()) return;

            setPrepared({ id: result.handoff_id, ref: result.ref, expires: result.expires_at });
            unfinishedId = null;
        } catch (error) {
            if (isCurrent()) setMessage(error instanceof Error ? error.message : 'Could not prepare the handoff.');
        } finally {
            // A lock or account switch can interrupt any step after the server
            // creates the handoff. Cancel it unless the sender received the reference.
            if (unfinishedId) void handoffsApi.cancel(unfinishedId).catch(() => {});
            if (isCurrent()) setBusy(false);
        }
    }

    async function cancelHandoff() {
        if (!prepared || prepared.cancellation === 'pending' || workspace.isLocked) return;
        const started = epoch.current;
        const pending = { ...prepared, cancellation: 'pending' as const };
        setPrepared(pending);
        // The handoff might expire and be replaced before cancellation finishes.
        try {
            await handoffsApi.cancel(pending.id);
            if (epoch.current !== started) return;
            setPrepared(current => current === pending ? null : current);
        } catch {
            if (epoch.current !== started) return;
            setPrepared(current => current === pending ? { ...pending, cancellation: 'failed' } : current);
        }
    }

    async function startPairing() {
        const id = handoffId.trim();
        if (!id || !validReference || workspace.isLocked || busy) return;
        const isCurrent = beginAction();
        try {
            const result = await handoffsApi.startTablet(id, reference.trim().toLowerCase());
            if (!isCurrent()) return;
            if (!/^\/api\/tablet\/[a-f0-9]{64}$/.test(result.server_path)) {
                throw new Error('The tablet server address was invalid. Start again.');
            }
            setPairing({
                id,
                code: result.code,
                expires: result.expires_at,
                serverUrl: window.location.origin + result.server_path,
            });
            setReference('');
        } catch (error) {
            if (isCurrent()) setMessage(error instanceof Error ? error.message : 'Could not start tablet pairing.');
        } finally {
            if (isCurrent()) setBusy(false);
        }
    }

    async function approveTablet() {
        if (!pairing || !attemptId || busy || workspace.isLocked) return;
        const isCurrent = beginAction();
        try {
            await handoffsApi.confirmTablet(pairing.id, attemptId);
            if (!isCurrent()) return;
            setPairing(null);
            setAttemptId('');
            setRetrying(false);
            setHandoffId('');
            setMessage('Tablet request approved.');
        } catch (error) {
            if (!isCurrent()) return;
            setAttemptId('');
            setMessage(error instanceof Error ? error.message : 'Could not approve the tablet request.');
        } finally {
            if (isCurrent()) setBusy(false);
        }
    }

    if (workspace.isLocked) return null;
    return (
        <section className={deliveryStyles} aria-label="Tablet delivery">
            <div>
                <h3 className="font-semibold">Send to a named recipient</h3>
                <p>Review the package above, then select the authorized recipient.</p>
                <label>
                    Recipient email <input
                        type="email"
                        disabled={busy || !!prepared}
                        value={email}
                        onChange={event => {
                            setEmail(event.target.value);
                            setRecipient(null);
                        }}
                    />
                </label>
                <button type="button" disabled={busy || !!prepared || !email.trim()} onClick={() => void lookupRecipient()}>
                    Look up recipient
                </button>
                {recipient?.name && <p>Recipient: {recipient.name}</p>}
                <button type="button" disabled={busy || !recipient?.id || !pkg || !!prepared} onClick={() => void preparePackage()}>
                    Prepare encrypted package
                </button>
                {prepared && (
                    <div>
                        <p>Give the named recipient both values. Expires {prepared.expires}.</p>
                        <p>Handoff ID: <code>{prepared.id}</code></p>
                        <p>Reference: <code>{prepared.ref}</code></p>
                        <button
                            type="button"
                            disabled={prepared.cancellation === 'pending'}
                            onClick={() => void cancelHandoff()}
                        >
                            Cancel handoff
                        </button>
                        {prepared.cancellation === 'failed' && (
                            <p role="alert">
                                Cancellation is unconfirmed. The recipient may still collect the package. Try cancelling again.
                            </p>
                        )}
                    </div>
                )}
            </div>

            <div>
                <h3 className="font-semibold">Approve a tablet request</h3>
                <p>
                    Enter the handoff ID and reference sent to you. Privately configure the Share Server URL on
                    the tablet you can physically verify, then enter the code there. Treat the URL like a password.
                </p>
                <label>
                    Handoff ID <input
                        value={handoffId}
                        disabled={busy || !!pairing}
                        onChange={event => setHandoffId(event.target.value)}
                    />
                </label>
                <label>
                    Handoff reference <input
                        value={reference}
                        disabled={busy || !!pairing}
                        onChange={event => setReference(event.target.value)}
                    />
                </label>
                <button
                    type="button"
                    disabled={busy || !!pairing || !handoffId.trim() || !validReference}
                    onClick={() => void startPairing()}
                >
                    Start tablet request
                </button>
                {pairing && (
                    <div>
                        <p>Share Server URL: <code>{pairing.serverUrl}</code></p>
                        <p>
                            Copy this address only to the tablet in front of you. Do not post it or share it through
                            public channels. The tablet saves its configured address; a new address is required for each pairing.
                        </p>
                        <p>Tablet code: <strong>{pairing.code}</strong> (expires {pairing.expires})</p>
                        <p>{pairingMessage(retrying, attemptId)}</p>
                        <button type="button" disabled={busy || !attemptId} onClick={() => void approveTablet()}>
                            Approve this tablet
                        </button>
                    </div>
                )}
            </div>
            {message && <p role="status">{message}</p>}
        </section>
    );
}

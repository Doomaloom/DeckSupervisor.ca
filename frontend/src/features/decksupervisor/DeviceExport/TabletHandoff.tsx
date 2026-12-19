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

export function TabletHandoff({ sessionId, pkg, classIds }: { sessionId: string; pkg: Package | null; classIds: string[] }) {
    const workspace = usePrivateWorkspace();
    const [email, setEmail] = useState('');
    const [recipientId, setRecipientId] = useState('');
    const [recipientName, setRecipientName] = useState('');
    const [prepared, setPrepared] = useState<Prepared | null>(null);
    const [handoffId, setHandoffId] = useState('');
    const [ref, setRef] = useState('');
    const [pairing, setPairing] = useState<Pairing | null>(null);
    const [retrying, setRetrying] = useState(false);
    const [attempt, setAttempt] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const epoch = useRef(0);
    const scope = useRef({ sessionId, accountId: workspace.accountId, locked: workspace.isLocked, workspace: workspace.workspace });
    if (scope.current.sessionId !== sessionId || scope.current.accountId !== workspace.accountId || scope.current.locked !== workspace.isLocked || scope.current.workspace !== workspace.workspace) {
        scope.current = { sessionId, accountId: workspace.accountId, locked: workspace.isLocked, workspace: workspace.workspace }; epoch.current++;
    }
    useEffect(() => {
        const clear = () => { epoch.current++; setEmail(''); setRecipientId(''); setRecipientName(''); setPrepared(null); setHandoffId(''); setRef(''); setPairing(null); setAttempt(''); setRetrying(false); setBusy(false); setMessage(''); };
        clear(); const off = workspace.onClear(clear);
        return () => { epoch.current++; off(); };
    }, [sessionId, workspace.accountId, workspace.isLocked, workspace.workspace, workspace.onClear]);
    useEffect(() => {
        if (!prepared) return;
        const remaining = Date.parse(prepared.expires) - Date.now();
        const timer = window.setTimeout(() => { setPrepared(null); setMessage('The handoff expired. Prepare a new package.'); }, Math.max(0, remaining));
        return () => window.clearTimeout(timer);
    }, [prepared]);
    useEffect(() => {
        if (!pairing) return;
        const started = epoch.current;
        const deadline = Date.parse(pairing.expires);
        let active = true;
        let inFlight = false;
        const current = () => active && epoch.current === started;
        const end = (message: string) => {
            if (!current()) return;
            active = false;
            setPairing(null);
            setAttempt('');
            setRetrying(false);
            setMessage(message);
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
                setAttempt(result.pending ? result.attempt_id : '');
            } catch (error) {
                if (!current()) return;
                setAttempt('');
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
        const expiry = window.setTimeout(expire, Math.max(0, deadline - Date.now()));
        return () => { active = false; window.clearInterval(timer); window.clearTimeout(expiry); };
    }, [pairing]);
    const cancel = async () => {
        if (!prepared || prepared.cancellation === 'pending' || workspace.isLocked) return;
        const started = epoch.current;
        const pending = { ...prepared, cancellation: 'pending' as const };
        setPrepared(pending);
        try {
            await handoffsApi.cancel(pending.id);
            if (epoch.current === started) setPrepared(current => current === pending ? null : current);
        } catch {
            if (epoch.current === started) setPrepared(current => current === pending ? { ...pending, cancellation: 'failed' } : current);
        }
    };
    const lookup = async () => {
        const started = epoch.current; setBusy(true); setMessage('');
        try { const result = await sessionsApi.lookupLinkAccount(sessionId, email.trim()); if (epoch.current === started) { setRecipientId(result.account.id); setRecipientName(result.account.display_name || email); } }
        catch (error) { if (epoch.current === started) setMessage(error instanceof Error ? error.message : 'Recipient lookup failed.'); }
        finally { if (epoch.current === started) setBusy(false); }
    };
    const prepare = async () => {
        if (!pkg || !classIds.length || !recipientId || workspace.isLocked || busy) return;
        const started = epoch.current; let created: string | null = null; setBusy(true); setMessage('');
        try {
            const result = await handoffsApi.prepare({ session_id: sessionId, class_ids: classIds, recipient_account_id: recipientId, field_scope: 'roster_names', kind: 'device_package' }); created = result.handoff_id;
            if (epoch.current !== started) { void handoffsApi.cancel(created).catch(() => {}); return; }
            const ciphertext = await encryptTabletPackage(result.content_key, created, pkg);
            if (epoch.current !== started) { void handoffsApi.cancel(created).catch(() => {}); return; }
            await handoffsApi.storeContent(created, ciphertext);
            if (epoch.current !== started) { void handoffsApi.cancel(created).catch(() => {}); return; }
            setPrepared({ id: created, ref: result.ref, expires: result.expires_at });
        } catch (error) { if (created) void handoffsApi.cancel(created).catch(() => {}); if (epoch.current === started) setMessage(error instanceof Error ? error.message : 'Could not prepare the handoff.'); }
        finally { if (epoch.current === started) setBusy(false); }
    };
    const start = async () => {
        if (!handoffId.trim() || !/^[a-f0-9]{64}$/i.test(ref.trim()) || workspace.isLocked || busy) return;
        const started = epoch.current; setBusy(true); setMessage('');
        try { const result = await handoffsApi.startTablet(handoffId.trim(), ref.trim().toLowerCase()); if (epoch.current === started) { if (!/^\/api\/tablet\/[a-f0-9]{64}$/.test(result.server_path)) throw new Error('The tablet server address was invalid. Start again.'); setPairing({ id: handoffId.trim(), code: result.code, expires: result.expires_at, serverUrl: `${window.location.origin}${result.server_path}` }); setRef(''); } }
        catch (error) { if (epoch.current === started) setMessage(error instanceof Error ? error.message : 'Could not start tablet pairing.'); }
        finally { if (epoch.current === started) setBusy(false); }
    };
    const confirm = async () => {
        if (!pairing || !attempt || busy || workspace.isLocked) return;
        const started = epoch.current; setBusy(true); setMessage('');
        try { await handoffsApi.confirmTablet(pairing.id, attempt); if (epoch.current === started) { setPairing(null); setAttempt(''); setRetrying(false); setHandoffId(''); setMessage('Tablet request approved.'); } }
        catch (error) { if (epoch.current === started) { setAttempt(''); setMessage(error instanceof Error ? error.message : 'Could not approve the tablet request.'); } }
        finally { if (epoch.current === started) setBusy(false); }
    };
    if (workspace.isLocked) return null;
    return <section className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 [&>div]:min-w-0 [&>div]:space-y-3 [&>div]:rounded-card [&>div]:bg-accent [&>div]:p-4 [&_code]:break-all [&_code]:select-all [&_label]:block [&_input]:block [&_input]:min-h-11 [&_input]:w-full [&_input]:border [&_input]:border-control [&_input]:bg-bg [&_input]:px-3 [&_button]:min-h-11 [&_button]:w-full [&_button]:bg-primary [&_button]:px-3 [&_button]:text-onAction [&_button:disabled]:opacity-50" aria-label="Tablet delivery">
        <div><h3 className="font-semibold">Send to a named recipient</h3><p>Review the package above, then select the authorized recipient.</p>
            <label>Recipient email <input type="email" disabled={busy || !!prepared} value={email} onChange={e => { setEmail(e.target.value); setRecipientId(''); setRecipientName(''); }} /></label>
            <button type="button" disabled={busy || !!prepared || !email.trim()} onClick={() => void lookup()}>Look up recipient</button>
            {recipientName && <p>Recipient: {recipientName}</p>}
            <button type="button" disabled={busy || !recipientId || !pkg || !!prepared} onClick={() => void prepare()}>Prepare encrypted package</button>
            {prepared && <div><p>Give the named recipient both values. Expires {prepared.expires}.</p><p>Handoff ID: <code>{prepared.id}</code></p><p>Reference: <code>{prepared.ref}</code></p><button type="button" disabled={prepared.cancellation === 'pending'} onClick={() => void cancel()}>Cancel handoff</button>
                {prepared.cancellation === 'failed' && <p role="alert">Cancellation is unconfirmed. The recipient may still collect the package. Try cancelling again.</p>}</div>}
        </div>
        <div><h3 className="font-semibold">Approve a tablet request</h3><p>Enter the handoff ID and reference sent to you. Privately configure the Share Server URL on the tablet you can physically verify, then enter the code there. Treat the URL like a password.</p>
            <label>Handoff ID <input value={handoffId} disabled={busy || !!pairing} onChange={e => setHandoffId(e.target.value)} /></label>
            <label>Handoff reference <input value={ref} disabled={busy || !!pairing} onChange={e => setRef(e.target.value)} /></label>
            <button type="button" disabled={busy || !!pairing || !handoffId.trim() || !/^[a-f0-9]{64}$/i.test(ref.trim())} onClick={() => void start()}>Start tablet request</button>
            {pairing && <div><p>Share Server URL: <code>{pairing.serverUrl}</code></p><p>Copy this address only to the tablet in front of you. Do not post it or share it through public channels. The tablet saves its configured address; a new address is required for each pairing.</p><p>Tablet code: <strong>{pairing.code}</strong> (expires {pairing.expires})</p><p>{retrying ? 'Could not check the tablet. Retrying…' : attempt ? 'A tablet is waiting. Verify it is the tablet in front of you before approving.' : 'Waiting for the tablet to enter the code.'}</p><button type="button" disabled={busy || !attempt} onClick={() => void confirm()}>Approve this tablet</button></div>}
        </div>{message && <p role="status">{message}</p>}
    </section>;
}

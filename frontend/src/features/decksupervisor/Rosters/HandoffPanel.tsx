import { useEffect, useMemo, useRef, useState } from "react";
import { registerWorkspaceClass, usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { handoffsApi, sessionsApi } from "../../../lib/serverApi";
import { handoffClassesToStudents } from "./v2RosterSync";

export type HandoffRosterStudent = {
    enrolment_id?: string;
    name: string;
    level: string;
    waitlist?: boolean;
};

export type HandoffRosterClass = {
    class_id: string;
    code: string;
    level: string;
    time?: string;
    day?: string;
    students: HandoffRosterStudent[];
};

export type HandoffPayload = {
    version: 1;
    session_id: string;
    classes: HandoffRosterClass[];
};

export type HandoffPanelProps = {
    sessionId: string;
    defaultDay?: string;
    refreshAllowedClassIds?: () => Promise<string[]>;
    onClaimedRoster?: (payload: HandoffPayload) => void;
} & (
    | { claimOnly: true; allowedClassIds: string[]; classes?: never }
    | { claimOnly?: false; classes: HandoffRosterClass[]; allowedClassIds?: never }
);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function decodeRawKeyBytes(encoded: string): Uint8Array<ArrayBuffer> {
    const trimmed = encoded.trim();
    if (/^[0-9a-f]{64}$/i.test(trimmed)) {
        const buf = new ArrayBuffer(32);
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < 32; i += 1) {
            bytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }
    const raw = atob(trimmed);
    const buf = new ArrayBuffer(raw.length);
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < raw.length; i += 1) {
        bytes[i] = raw.charCodeAt(i);
    }
    return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
    let raw = "";
    for (const byte of bytes) {
        raw += String.fromCharCode(byte);
    }
    return btoa(raw);
}

function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
    const raw = atob(text);
    const buf = new ArrayBuffer(raw.length);
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < raw.length; i += 1) {
        bytes[i] = raw.charCodeAt(i);
    }
    return bytes;
}

export async function encryptHandoffPayload(
    contentKey: string,
    handoffId: string,
    payload: HandoffPayload,
): Promise<string> {
    const keyBytes = decodeRawKeyBytes(contentKey);
    let cryptoKey: CryptoKey;
    try {
        cryptoKey = await globalThis.crypto.subtle.importKey(
            "raw",
            keyBytes,
            { name: "AES-GCM" },
            false,
            ["encrypt"],
        );
    } finally {
        keyBytes.fill(0);
    }
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const plaintext = encoder.encode(JSON.stringify(payload));
    try {
        const encrypted = await globalThis.crypto.subtle.encrypt(
            {
                name: "AES-GCM",
                iv,
                additionalData: encoder.encode(handoffId),
            },
            cryptoKey,
            plaintext,
        );
        const cipherBytes = new Uint8Array(encrypted);
        const combined = new Uint8Array(iv.byteLength + cipherBytes.byteLength);
        combined.set(iv, 0);
        combined.set(cipherBytes, iv.byteLength);
        return bytesToBase64(combined);
    } finally {
        plaintext.fill(0);
    }
}

export async function decryptHandoffPayload(
    contentKey: string,
    handoffId: string,
    ciphertextBase64: string,
): Promise<HandoffPayload> {
    const keyBytes = decodeRawKeyBytes(contentKey);
    let cryptoKey: CryptoKey;
    try {
        cryptoKey = await globalThis.crypto.subtle.importKey(
            "raw",
            keyBytes,
            { name: "AES-GCM" },
            false,
            ["decrypt"],
        );
    } finally {
        keyBytes.fill(0);
    }
    const combined = base64ToBytes(ciphertextBase64);
    if (combined.byteLength <= 12) {
        throw new Error("Invalid handoff ciphertext");
    }
    const iv = combined.slice(0, 12);
    const cipherBytes = combined.slice(12);
    const decrypted = await globalThis.crypto.subtle.decrypt(
        {
            name: "AES-GCM",
            iv,
            additionalData: encoder.encode(handoffId),
        },
        cryptoKey,
        cipherBytes,
    );
    const plainBytes = new Uint8Array(decrypted);
    try {
        return JSON.parse(decoder.decode(plainBytes)) as HandoffPayload;
    } finally {
        plainBytes.fill(0);
    }
}

function formatRemainingCountdown(expiresAtIso: string, nowMs: number): string {
    const expiresAt = Date.parse(expiresAtIso);
    if (!Number.isFinite(expiresAt)) return "";
    const remainingSec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
    const minutes = Math.floor(remainingSec / 60);
    const seconds = remainingSec % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function HandoffPanel({
    sessionId,
    classes = [],
    onClaimedRoster,
    claimOnly = false,
    allowedClassIds,
    refreshAllowedClassIds,
}: HandoffPanelProps) {
    const workspace = usePrivateWorkspace();
    const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
    const [recipientEmail, setRecipientEmail] = useState("");
    const [recipientAccountId, setRecipientAccountId] = useState("");
    const [recipientLabel, setRecipientLabel] = useState("");
    const [lookingUp, setLookingUp] = useState(false);

    const [preparing, setPreparing] = useState(false);
    const [activeHandoff, setActiveHandoff] = useState<{
        handoffId: string;
        ref: string;
        expiresAt: string;
    } | null>(null);
    const [cancelling, setCancelling] = useState(false);

    const [claimRef, setClaimRef] = useState("");
    const [claiming, setClaiming] = useState(false);
    const [claimedCount, setClaimedCount] = useState<number | null>(null);

    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const [nowMs, setNowMs] = useState(() => Date.now());
    const mountedRef = useRef(true);
    const assignmentKey = claimOnly ? JSON.stringify([...new Set(allowedClassIds)].sort()) : null;
    const claimScope = useRef({ assignmentKey, sessionId, accountId: workspace.accountId, locked: workspace.isLocked, workspace: workspace.workspace, epoch: 0 });
    if (claimScope.current.assignmentKey !== assignmentKey || claimScope.current.sessionId !== sessionId || claimScope.current.accountId !== workspace.accountId || claimScope.current.locked !== workspace.isLocked || claimScope.current.workspace !== workspace.workspace) {
        claimScope.current = { assignmentKey, sessionId, accountId: workspace.accountId, locked: workspace.isLocked, workspace: workspace.workspace, epoch: claimScope.current.epoch + 1 };
    }

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            claimScope.current.epoch += 1;
        };
    }, []);

    const clearSensitiveState = () => {
        setActiveHandoff(null);
        setSelectedClassIds([]);
        setClaimRef("");
        setRecipientEmail("");
        setRecipientAccountId("");
        setRecipientLabel("");
        setClaimedCount(null);
        setError("");
        setStatus("");
        setLookingUp(false);
        setPreparing(false);
        setCancelling(false);
        setClaiming(false);
    };

    // Scope changes invalidate all displayed handoff and recipient data.
    useEffect(() => {
        clearSensitiveState();
    }, [assignmentKey, workspace.isLocked, workspace.accountId, sessionId, workspace.workspace]);

    useEffect(() => {
        return workspace.onClear(() => {
            claimScope.current.epoch += 1;
            if (mountedRef.current) {
                clearSensitiveState();
            }
        });
    }, [workspace.onClear, workspace.workspace]);

    useEffect(() => {
        if (!activeHandoff) return;
        setNowMs(Date.now());
        const timer = setInterval(() => {
            setNowMs(Date.now());
        }, 1000);
        return () => clearInterval(timer);
    }, [activeHandoff]);

    const classById = useMemo(
        () => new Map(classes.map((cls) => [cls.class_id, cls])),
        [classes],
    );

    // Project an explicit allowlist even if callers supply richer objects.
    const previewClasses = selectedClassIds.map((id) => classById.get(id))
        .filter((cls): cls is HandoffRosterClass => Boolean(cls))
        .map((cls) => ({
            class_id: cls.class_id, code: cls.code, level: cls.level,
            ...(cls.time ? { time: cls.time } : {}),
            ...(cls.day ? { day: cls.day } : {}),
            students: cls.students.filter((student) => !student.waitlist).map((student) => ({
                ...(student.enrolment_id ? { enrolment_id: student.enrolment_id } : {}),
                name: student.name, level: student.level,
            })),
        }));

    const toggleClass = (classId: string) => {
        setSelectedClassIds((prev) =>
            prev.includes(classId)
                ? prev.filter((id) => id !== classId)
                : [...prev, classId]
        );
    };

    const handleLookupRecipient = async () => {
        const email = recipientEmail.trim();
        if (!email || !sessionId) return;
        setError("");
        setLookingUp(true);
        const epoch = claimScope.current.epoch;
        const isCurrent = () => mountedRef.current && !claimScope.current.locked && claimScope.current.epoch === epoch;
        try {
            const res = await sessionsApi.lookupLinkAccount(sessionId, email);
            if (!isCurrent()) return;
            setRecipientAccountId(res.account.id);
            setRecipientLabel(res.account.display_name || email);
        } catch (err) {
            if (!isCurrent()) return;
            setRecipientAccountId("");
            setRecipientLabel("");
            setError(
                err instanceof Error ? err.message : "Recipient lookup failed.",
            );
        } finally {
            if (isCurrent()) setLookingUp(false);
        }
    };

    const handlePrepareHandoff = async () => {
        if (workspace.isLocked) {
            setError("Handoffs are unavailable until the roster is ready.");
            return;
        }
        const targetId = recipientAccountId.trim();
        if (!targetId) {
            setError("Enter or look up a recipient account ID first.");
            return;
        }
        if (selectedClassIds.length === 0) {
            setError("Select at least one class to include in the handoff.");
            return;
        }
        const selectedClasses = previewClasses;
        if (selectedClasses.length !== selectedClassIds.length) {
            setError("The selected classes changed. Review the handoff again.");
            return;
        }
        if (selectedClasses.length === 0) {
            setError("Selected classes were not found in the current session.");
            return;
        }

        setError("");
        setStatus("");
        setPreparing(true);
        const epoch = claimScope.current.epoch;
        const isCurrent = () => mountedRef.current && !claimScope.current.locked && claimScope.current.epoch === epoch;
        try {
            const prepared = await handoffsApi.prepare({
                session_id: sessionId,
                class_ids: selectedClasses.map((c) => c.class_id),
                recipient_account_id: targetId,
                field_scope: "roster_names",
            });
            if (!isCurrent()) return;
            const ciphertextBase64 = await encryptHandoffPayload(
                prepared.content_key,
                prepared.handoff_id,
                {
                    version: 1,
                    session_id: sessionId,
                    classes: selectedClasses,
                },
            );
            if (!isCurrent()) return;
            await handoffsApi.storeContent(prepared.handoff_id, ciphertextBase64);
            if (!isCurrent()) return;
            setActiveHandoff({
                handoffId: prepared.handoff_id,
                ref: prepared.ref,
                expiresAt: prepared.expires_at,
            });
            setStatus("Encrypted handoff ready. Share the one-time reference code with the recipient.");
        } catch (err) {
            if (!isCurrent()) return;
            setError(
                err instanceof Error ? err.message : "Failed to prepare handoff.",
            );
        } finally {
            if (isCurrent()) setPreparing(false);
        }
    };

    const handleCancelHandoff = async () => {
        if (!activeHandoff) return;
        setError("");
        setCancelling(true);
        const epoch = claimScope.current.epoch;
        const isCurrent = () => mountedRef.current && !claimScope.current.locked && claimScope.current.epoch === epoch;
        try {
            await handoffsApi.cancel(activeHandoff.handoffId);
            if (!isCurrent()) return;
            setActiveHandoff(null);
            setStatus("Handoff cancelled.");
        } catch (err) {
            if (!isCurrent()) return;
            setError(
                err instanceof Error ? err.message : "Failed to cancel handoff.",
            );
        } finally {
            if (isCurrent()) setCancelling(false);
        }
    };

    const handleClaimHandoff = async () => {
        if (workspace.isLocked) {
            setError("Handoffs are unavailable until the roster is ready.");
            return;
        }
        const ref = claimRef.trim();
        if (!ref) {
            setError("Enter the 64-character handoff reference code.");
            return;
        }
        setError("");
        setStatus("");
        setClaiming(true);
        const epoch = claimScope.current.epoch;
        const isCurrent = () => mountedRef.current && !claimScope.current.locked && claimScope.current.epoch === epoch;
        let consumed = false;
        try {
            const claimed = await handoffsApi.claim(ref);
            consumed = true;
            if (!isCurrent()) return;
            const { ciphertext } = await handoffsApi.readContent(claimed.handoff_id);
            if (!isCurrent()) return;
            const payload = await decryptHandoffPayload(
                claimed.content_key,
                claimed.handoff_id,
                ciphertext,
            );
            if (!isCurrent()) return;
            const targetSessionId = payload.session_id || sessionId;
            if (claimOnly && (payload.session_id !== sessionId || !payload.classes.length ||
                payload.classes.some(cls => !allowedClassIds?.includes(cls.class_id)))) {
                throw new Error('This handoff does not match your assigned classes. Request a new handoff.');
            }
            if (claimOnly && refreshAllowedClassIds) {
                const fresh = await refreshAllowedClassIds();
                if (!isCurrent()) return;
                if (payload.classes.some(cls => !fresh.includes(cls.class_id))) throw new Error("Assignment changed.");
            }
            const claimedStudents = handoffClassesToStudents(
                payload.classes,
                "",
            );
            for (const cls of payload.classes) {
                if (!isCurrent()) return;
                registerWorkspaceClass(targetSessionId, cls.class_id);
                await workspace.putRoster(cls.class_id, {
                    sessionId: targetSessionId,
                    updatedAt: Date.now(),
                    handoffId: claimed.handoff_id,
                    students: claimedStudents.filter((student) => student.class_id === cls.class_id),
                    classes: [cls],
                });
            }
            if (!isCurrent()) return;
            setClaimRef("");
            setClaimedCount(payload.classes.length);
            setStatus(
                `Claimed encrypted handoff for ${payload.classes.length} class${payload.classes.length === 1 ? "" : "es"}.`,
            );
            onClaimedRoster?.(payload);
        } catch (err) {
            if (!isCurrent()) return;
            setError(
                consumed
                    ? "The handoff was claimed but could not be saved. Request a fresh handoff."
                    : err instanceof Error ? err.message : "Failed to claim handoff.",
            );
            if (consumed) setClaimRef("");
        } finally {
            if (mountedRef.current) setClaiming(false);
        }
    };

    const countdownText = activeHandoff
        ? formatRemainingCountdown(activeHandoff.expiresAt, nowMs)
        : "";

    return (
        <section
            data-component="handoff-panel"
            className={claimOnly ? "min-w-0 border-t border-line pt-4 text-secondary" :
                "rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md"}
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                        Short-Lived Roster Handoff
                    </p>
                    <h3 className="mt-1 text-lg font-semibold">
                        Encrypted Substitute / Shift Handoff
                    </h3>
                </div>
                {workspace.isLocked ? (
                    <span className="rounded-full border border-danger/40 bg-bg px-3 py-1 text-xs font-semibold text-danger">
                        {workspace.state === "preparing" ? "Loading roster…" : "Roster unavailable"}
                    </span>
                ) : null}
            </div>

            {error ? (
                <p role="alert" className="mt-3 text-sm font-semibold text-danger">
                    {error}
                </p>
            ) : null}
            {status ? (
                <p role="status" className="mt-3 text-sm font-semibold text-secondary">
                    {status}
                </p>
            ) : null}

            <div className={claimOnly ? "mt-5 grid grid-cols-1" : "mt-5 grid gap-6 lg:grid-cols-2"}>
                {!claimOnly && <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-secondary/20 bg-bg p-4">
                    <h4 className="text-sm font-semibold uppercase tracking-wide text-secondary/80">
                        Prepare Handoff (Sender)
                    </h4>
                    <div className="flex flex-wrap gap-2">
                        <input
                            type="email"
                            aria-label="Recipient Email"
                            placeholder="Recipient email"
                            className="min-w-0 flex-1 rounded-xl border border-secondary/30 bg-accent px-3 py-2 text-sm text-secondary"
                            value={recipientEmail}
                            onChange={(e) => {
                                setRecipientEmail(e.target.value);
                                setRecipientAccountId("");
                                setRecipientLabel("");
                            }}
                            disabled={workspace.isLocked || lookingUp}
                        />
                        <button
                            type="button"
                            className="rounded-xl border border-secondary/40 px-3 py-2 text-sm font-semibold hover:bg-secondary hover:text-accent disabled:opacity-50"
                            onClick={() => void handleLookupRecipient()}
                            disabled={workspace.isLocked || lookingUp || !recipientEmail.trim()}
                        >
                            {lookingUp ? "Looking up..." : "Lookup"}
                        </button>
                    </div>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary/80">
                        Recipient Account ID
                        <input
                            type="text"
                            aria-label="Recipient Account ID"
                            placeholder="UUID of recipient account"
                            className="rounded-xl border border-secondary/30 bg-accent px-3 py-2 text-sm text-secondary"
                            value={recipientAccountId}
                            onChange={(e) => {
                                setRecipientAccountId(e.target.value);
                                setRecipientLabel("");
                            }}
                            disabled={workspace.isLocked}
                        />
                    </label>
                    {recipientLabel ? (
                        <p className="text-xs text-secondary/80">
                            Recipient: <strong>{recipientLabel}</strong>
                        </p>
                    ) : null}

                    <div className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-secondary/80">
                            Classes ({selectedClassIds.length} selected)
                        </span>
                        {classes.length === 0 ? (
                            <p className="text-xs text-secondary/60">
                                No classes available for handoff.
                            </p>
                        ) : (
                            <div className="max-h-36 overflow-y-auto rounded-lg border border-secondary/20 p-2">
                                {classes.map((cls) => (
                                    <label
                                        key={cls.class_id}
                                        className="flex items-center gap-2 py-1 text-sm"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={selectedClassIds.includes(cls.class_id)}
                                            onChange={() => toggleClass(cls.class_id)}
                                            disabled={workspace.isLocked}
                                        />
                                        <span>
                                            {cls.code} — {cls.level} ({cls.students.length})
                                        </span>
                                    </label>
                                ))}
                            </div>
                        )}
                    </div>

                    {previewClasses.length > 0 && (
                        <div aria-label="Handoff preview" className="rounded-lg border border-secondary/20 p-3 text-sm">
                            <p className="font-semibold">Fields to share</p>
                            <p>Payload version: 1 · Session ID: {sessionId}</p>
                            {previewClasses.map((cls) => (
                                <div key={cls.class_id} className="mt-2">
                                    <p>Class ID: {cls.class_id} · Code: {cls.code} · Level: {cls.level}{cls.time && ` · Time: ${cls.time}`}{cls.day && ` · Day: ${cls.day}`}</p>
                                    <ul>{cls.students.map((student, index) => <li key={student.enrolment_id ?? index}>{student.name} · {student.level}{student.enrolment_id && ` · Enrolment ID: ${student.enrolment_id}`}</li>)}</ul>
                                </div>
                            ))}
                        </div>
                    )}
                    <button
                        type="button"
                        className="rounded-xl bg-secondary px-4 py-2 text-sm font-semibold text-accent disabled:opacity-50"
                        onClick={() => void handlePrepareHandoff()}
                        disabled={workspace.isLocked || preparing || classes.length === 0}
                    >
                        {preparing ? "Encrypting & Preparing..." : "Prepare Handoff"}
                    </button>

                    {activeHandoff ? (
                        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-secondary/30 bg-accent p-3">
                            <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                                <span>One-Time Reference Code</span>
                                <span data-testid="handoff-countdown">
                                    Expires in {countdownText}
                                </span>
                            </div>
                            <code
                                data-testid="handoff-ref-code"
                                className="break-all rounded bg-bg px-2 py-1 text-xs font-mono"
                            >
                                {activeHandoff.ref}
                            </code>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    className="rounded-lg border border-danger/50 px-3 py-1 text-xs font-semibold text-danger hover:bg-danger hover:text-accent disabled:opacity-50"
                                    onClick={() => void handleCancelHandoff()}
                                    disabled={cancelling}
                                >
                                    {cancelling ? "Cancelling..." : "Cancel Handoff"}
                                </button>
                            </div>
                        </div>
                    ) : null}
                </div>}

                <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-secondary/20 bg-bg p-4">
                    <h4 className="text-sm font-semibold uppercase tracking-wide text-secondary/80">
                        Claim Handoff (Recipient)
                    </h4>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-secondary/80">
                        Handoff Reference Code
                        <input
                            type="text"
                            aria-label="Handoff Reference Code"
                            placeholder="Paste 64-hex reference code"
                            className="rounded-xl border border-secondary/30 bg-accent px-3 py-2 text-sm font-mono text-secondary"
                            value={claimRef}
                            onChange={(e) => setClaimRef(e.target.value)}
                            disabled={workspace.isLocked || claiming}
                        />
                    </label>
                    <button
                        type="button"
                        className="min-h-11 rounded-xl bg-secondary px-4 py-2 text-sm font-semibold text-accent disabled:opacity-50"
                        onClick={() => void handleClaimHandoff()}
                        disabled={workspace.isLocked || claiming || !claimRef.trim()}
                    >
                        {claiming ? "Claiming & Decrypting..." : "Claim Handoff"}
                    </button>
                    {claimedCount !== null ? (
                        <p className="text-xs text-secondary/80">
                            Loaded {claimedCount} class{claimedCount === 1 ? "" : "es"} into encrypted private workspace.
                        </p>
                    ) : null}
                </div>
            </div>
        </section>
    );
}

import { useEffect, useState } from "react";
import { downloadJSON, finishMigration, legacyRegistry, legacySessions, registryOwnerGuard } from "./services/exportStorage";
import { encryptRegistry, readBackup } from "./services/registryBackup";

export function LegacyRegistryMigration({ ownerScope }: { ownerScope: string }) {
    const [sessions, setSessions] = useState<string[]>([]);
    const [error, setError] = useState("");
    const [password, setPassword] = useState("");
    const [proof, setProof] = useState("");
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const guest = ownerScope === "guest";
    useEffect(() => {
        const refresh = () => {
            try {
                setSessions(legacySessions(ownerScope));
            } catch {
                setError("Cannot check for old export IDs. Enable browser storage to recover them.");
            }
        };
        refresh();
        window.addEventListener("storage", refresh);
        return () => window.removeEventListener("storage", refresh);
    }, [ownerScope]);
    if (!sessions.length && !error && !notice) return null;

    async function migrate(session: string, file?: File) {
        setBusy(true);
        setError("");
        setNotice("");
        const checkOwner = registryOwnerGuard();
        try {
            const original = legacyRegistry(ownerScope, session, proof);
            if (!file) {
                const backup = await encryptRegistry(original, password);
                checkOwner();
                downloadJSON(backup, "rec-tablet-ids-protected.json");
                setNotice("Re-enter your passphrase and open the saved file to verify it.");
            } else {
                const verified = await readBackup(file, password, session, true);
                checkOwner();
                finishMigration(ownerScope, original, verified, proof);
                setSessions(legacySessions(ownerScope));
                setProof("");
                setNotice("Backup verified. Old browser copy removed. Keep the file and passphrase for future restores.");
            }
            setPassword("");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Recovery failed.");
        } finally {
            setBusy(false);
        }
    }

    return <aside className="p-4 border rounded space-y-2" aria-label="Recover old export IDs">
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!!sessions.length && <>
            <h2 className="font-semibold">Recover old export IDs</h2>
            <p>This browser has unencrypted export IDs. Save an encrypted backup for each session and verify the file before removing the old copy. Keep the passphrase separately. It cannot be recovered.</p>
            {guest && <label>Dataset ID from your original guest class file or backup
                <input className="border" type="password" autoComplete="off" value={proof} onChange={e => setProof(e.target.value)} />
            </label>}
            <label>Recovery passphrase (at least 12 characters)
                <input className="border" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
            </label>
            {sessions.map((session, index) => <div key={session} className="flex gap-4 flex-wrap">
                <span>{guest ? `Guest record ${index + 1}` : session}</span>
                <button type="button" className="underline" disabled={busy} onClick={() => void migrate(session)}>Save encrypted copy</button>
                <label>Verify backup and remove old copy
                    <input type="file" accept=".json,application/json" disabled={busy} onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void migrate(session, file);
                    }} />
                </label>
            </div>)}
        </>}
    </aside>;
}

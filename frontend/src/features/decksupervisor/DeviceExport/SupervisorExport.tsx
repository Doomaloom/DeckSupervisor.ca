import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { closeExports, publishExports, renewExports, type Host, type Sharing } from "../../../lib/api/devices/exports";
import { getSessionSetup } from "../../../lib/api/sessions/setup";
import { checklist } from "../Setup/checklist";
import { maxExportInstructors, prepareSupervisorPackages } from "./services/prepareSupervisorPackages";

type Status = "loading" | "unfinished" | "failed" | "expired" | "interrupted" | "capacity" | "busy" | { duplicate: string } | Sharing;

// The server closes an unattended share after one minute. Allow time for a
// slow response, and never show codes indefinitely during a network outage.
const heartbeatMs = 20_000;

export function SupervisorExport({ sessionId }: { sessionId: string }) {
    const workspace = usePrivateWorkspace();
    const [status, setStatus] = useState<Status>("loading");
    const [attempt, retry] = useState(0);

    useEffect(() => {
        if (workspace.isLocked) return;
        const key = `device-export:${workspace.accountId}:${sessionId}`;
        const controller = new AbortController();
        const { signal } = controller;
        let timer: number | undefined;
        let heartbeat: number | undefined;
        let host: Host | undefined;
        let hidden = false;
        setStatus("loading");

        function stop(suspend = false) {
            controller.abort();
            window.clearTimeout(timer);
            window.clearTimeout(heartbeat);
            if (!host) return;
            if (suspend) void closeExports(host, true).catch(() => {});
            else void closeExports(host).catch(() => {});
            if (!suspend) sessionStorage.removeItem(key);
            host = undefined;
        }
        function expire() {
            stop();
            setStatus("expired");
        }
        function hide() {
            hidden = true;
            stop(true);
        }
        function restore(event: PageTransitionEvent) {
            if (event.persisted) retry(n => n + 1);
        }

        function interrupted() {
            if (signal.aborted) return;
            stop();
            setStatus("interrupted");
        }
        async function renew() {
            if (!host || signal.aborted) return;
            heartbeat = window.setTimeout(interrupted, heartbeatMs);
            try {
                await renewExports(sessionId, host, signal);
                if (signal.aborted) return;
                window.clearTimeout(heartbeat);
                heartbeat = window.setTimeout(renew, heartbeatMs);
            } catch {
                interrupted();
            }
        }

        async function start() {
            // Skip a discarded StrictMode mount before taking the saved handle.
            await Promise.resolve();
            if (signal.aborted) return;
            // Keep only the host handle in this tab. Reload rechecks the current
            // setup, roster and plans before the server resumes the same codes.
            const saved = sessionStorage.getItem(key);
            if (saved) {
                const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
                if (!attempt && navigation?.type === "reload") {
                    host = JSON.parse(saved) as Host;
                    if (Date.parse(host.expiresAt) <= Date.now()) return expire();
                } else {
                    sessionStorage.removeItem(key);
                    void closeExports(JSON.parse(saved) as Host).catch(() => {});
                }
            }
            const { detail, record, progress } = await getSessionSetup(sessionId, signal);
            if (signal.aborted) return;
            if (detail.session.id !== sessionId || detail.session.archived_at || !progress ||
                (record && record.session_id !== sessionId)) throw new Error();
            if (!checklist({ detail, record, progress }).complete) {
                stop();
                setStatus("unfinished");
                return;
            }
            const prepared = await prepareSupervisorPackages(detail, workspace, signal);
            if (signal.aborted) return;
            if (prepared.issue) {
                stop();
                setStatus(prepared.issue);
                return;
            }
            // Let publication finish even on navigation so late shares can be closed.
            const resuming = !!host;
            const result = await publishExports(sessionId, prepared.packages, host);
            if (signal.aborted) {
                if (!hidden || !resuming) void closeExports(result).catch(() => {});
                return;
            }
            const { id, hostToken, expiresAt } = result;
            host = { id, hostToken, expiresAt };
            sessionStorage.setItem(key, JSON.stringify(host));
            const remaining = Date.parse(expiresAt) - Date.now();
            if (!(remaining > 0)) return expire();
            timer = window.setTimeout(expire, remaining);
            // A replacement page must confirm the rotated handle before the
            // server will release the existing codes to tablets again.
            if (resuming) await renew();
            else heartbeat = window.setTimeout(renew, heartbeatMs);
            if (!signal.aborted) setStatus(result);
        }
        void start().catch(error => {
            if (controller.signal.aborted) return;
            const expired = host && Date.parse(host.expiresAt) <= Date.now();
            stop();
            setStatus(expired ? "expired" : error?.status === 429 ? "busy" : "failed");
        });
        const unsubscribe = workspace.onClear(() => {
            stop();
            setStatus("loading");
        });
        window.addEventListener("pagehide", hide);
        window.addEventListener("pageshow", restore);
        return () => {
            unsubscribe();
            window.removeEventListener("pagehide", hide);
            window.removeEventListener("pageshow", restore);
            stop();
        };
    }, [sessionId, attempt, workspace.accountId, workspace.isLocked, workspace.workspace, workspace.onClear]);

    return (
        <main className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
            <h2 className="text-2xl font-semibold text-secondary">Device Exports</h2>
            {status === "loading" && <p role="status">Preparing instructor codes…</p>}
            {status === "unfinished" && (
                <p>Complete <Link className="underline" to="/setup">session setup</Link> and save the schematic before exporting.</p>
            )}
            {status === "failed" && <p role="alert">Could not share this session. Check the roster and class assignments.</p>}
            {status === "capacity" && <p role="alert">Device Exports supports up to {maxExportInstructors} assigned instructors per session.</p>}
            {status === "busy" && <p role="alert">The sharing limit has been reached. Wait a minute and try again.</p>}
            {status === "expired" && <p role="status">Sharing has ended. These codes have expired.</p>}
            {status === "interrupted" && <p role="alert">Sharing was interrupted. Check your connection and try again.</p>}
            {(status === "expired" || status === "failed" || status === "busy" || status === "interrupted") && (
                <button className="min-h-11 rounded bg-primary px-4 font-semibold text-accent" onClick={() => retry(n => n + 1)}>
                    {status === "expired" ? "Refresh codes" : "Try again"}
                </button>
            )}
            {typeof status === "object" && "duplicate" in status && !workspace.isLocked && (
                <p role="alert">More than one instructor is named “{status.duplicate}”. Give each a distinct name in{" "}
                    <Link className="underline" to="/manage-sessions">Manage Session</Link> so the tablet keeps their classes separate.</p>
            )}
            {typeof status === "object" && "codes" in status && !workspace.isLocked && (
                <>
                    <p>Enter the instructor’s code in Import from Session Code. Codes expire at{" "}
                        <time dateTime={status.expiresAt}>{new Date(status.expiresAt).toLocaleTimeString()}</time> or when you leave this page.</p>
                    <ul className="divide-y rounded-card border border-control bg-accent px-4">
                        {status.codes.map(({ instructor, code }) => (
                            <li key={code} className="flex items-center justify-between gap-4 py-4">
                                <span className="min-w-0 break-words font-medium">{instructor}</span>
                                <strong className="font-mono text-2xl tracking-widest">{code}</strong>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </main>
    );
}

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { closeExports, publishExports, type Host, type Sharing } from "../../../lib/api/devices/exports";
import { getSessionSetup } from "../../../lib/api/sessions/setup";
import { fetchResultRegistry } from "../../../lib/api/results/results";
import { loadRostersFromWorkspace } from "../../../shared/rosters/privateRoster";
import { checklist } from "../Setup/checklist";
import { assignedClasses, buildPrivatePackage } from "./services/buildPrivatePackage";
import { loadPrivatePlans } from "./services/loadPrivatePlans";

type Status = "loading" | "unfinished" | "failed" | "expired" | { duplicate: string } | Sharing;

export function SupervisorExport({ sessionId }: { sessionId: string }) {
    const workspace = usePrivateWorkspace();
    const [status, setStatus] = useState<Status>("loading");
    const [attempt, retry] = useState(0);

    useEffect(() => {
        if (workspace.isLocked) return;
        const key = `device-export:${workspace.accountId}:${sessionId}`;
        const controller = new AbortController();
        let timer: number | undefined;
        let host: Host | undefined;
        let hidden = false;
        setStatus("loading");

        function stop() {
            controller.abort();
            window.clearTimeout(timer);
            if (host && !hidden) {
                void closeExports(host).catch(() => {});
                sessionStorage.removeItem(key);
                host = undefined;
            }
        }
        function expire() {
            stop();
            setStatus("expired");
        }
        function hide() {
            hidden = true;
            controller.abort();
            window.clearTimeout(timer);
            if (host) void closeExports(host, true).catch(() => {});
        }
        function restore(event: PageTransitionEvent) {
            if (event.persisted) retry(n => n + 1);
        }

        async function start() {
            const { signal } = controller;
            const { detail, record, progress } = await getSessionSetup(sessionId, signal);
            if (signal.aborted) return;
            if (detail.session.id !== sessionId || detail.session.archived_at || !progress ||
                (record && record.session_id !== sessionId)) throw new Error();
            if (!checklist({ detail, record, progress }).complete) {
                setStatus("unfinished");
                return;
            }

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
            const classes = assignedClasses(detail).filter(row => row.instructor.trim());
            const rosterNames = new Map(classes.map(row => [row.instructorId, row.instructor.trim()]));
            const instructors = [...rosterNames.keys()].sort();
            if (!instructors.length) {
                setStatus("unfinished");
                return;
            }
            const profiles = new Set<string>();
            for (const name of rosterNames.values()) {
                if (profiles.has(name)) {
                    setStatus({ duplicate: name });
                    return;
                }
                profiles.add(name);
            }
            const [registry, roster] = await Promise.all([
                fetchResultRegistry(sessionId),
                loadRostersFromWorkspace({ sessionId, workspace, requireSessionRecord: true }),
            ]);
            if (signal.aborted) return;
            if (!registry || !roster) throw new Error();
            const packages = await Promise.all(instructors.map(async instructorId => {
                const pkg = buildPrivatePackage(sessionId, instructorId, classes, roster.students, registry);
                const plans = await loadPrivatePlans(sessionId, instructorId, classes, registry);
                const courses = pkg.courses.map(course => ({
                    ...course, lessonPlans: plans.get(course.sourceId) ?? [],
                }));
                return { instructorId, package: { ...pkg, courses } };
            }));
            if (signal.aborted) return;
            // Let publication finish even on navigation so late shares can be closed.
            const result = await publishExports(sessionId, packages, host);
            if (signal.aborted) {
                void closeExports(result).catch(() => {});
                return;
            }
            const { id, hostToken, expiresAt } = result;
            host = { id, hostToken, expiresAt };
            sessionStorage.setItem(key, JSON.stringify(host));
            const remaining = Date.parse(expiresAt) - Date.now();
            if (!(remaining > 0)) return expire();
            timer = window.setTimeout(expire, remaining);
            setStatus(result);
        }
        void start().catch(() => {
            if (controller.signal.aborted) return;
            const expired = host && Date.parse(host.expiresAt) <= Date.now();
            stop();
            setStatus(expired ? "expired" : "failed");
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
            {status === "expired" && <p role="status">Sharing has ended. These codes have expired.</p>}
            {(status === "expired" || status === "failed") && (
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

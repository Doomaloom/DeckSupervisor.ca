import { recoverRegistry, registerResults, assertRegisteredRoster } from "../services/resultRegistry";
import { loadExportPlans } from "../services/loadExportPlans";
import { useEffect, useMemo, useRef, useState } from "react";
import { type SessionRecord } from "../../../../app/hooks/useCurrentSession";
import { onExtractedClassesBySessionUpdated } from "../../../../lib/storage/extractedClassesStorage";
import { closeDeviceShare, createDeviceShare, type DeviceShareStarted, heartbeatDeviceShare, } from "../../../../lib/serverApi";
import { getCurrentSessionId } from "../../../../lib/storage/sessionStorage";
import { onStudentsUpdated } from "../../../../lib/storage/storage";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import {
    currentDeviceExportEpoch,
    isSupersededDeviceExport,
    onDeviceExportIdentitySweep,
} from "../../../../state/api/devices/deviceExport";
import { isSupersededRead } from "../../../../state/api/sessions/sessionsLoader";
import { message } from "../DeviceExport.logic";
import { buildPackage, type ExportCourse, newRegistry, parseDates, } from "../services/exportPackage";
import { encryptRegistry, readBackup } from "../services/registryBackup";
import { guestSchedule, validateGuestRestore } from "../services/guestRestore";
import { bindGuestRegistry, downloadJSON, exportFilename, loadRegistry, restoreRegistry, saveRegistry, } from "../services/exportStorage";
import { loadExportCourses } from "../services/loadExportCourses";
type ShareStatus = { tone: "info" | "warning"; text: string };
// The device-share API answers 404 "shared device session not found" once a share expired, was closed or the
// backend restarted, and 403 "host token is invalid" when this page's token no longer matches. Neither can recover.
// The API client only exposes the response text, so match the backend's messages.
export function isShareGone(cause: unknown) {
    const text = cause instanceof Error ? cause.message.toLowerCase() : "";
    return text.includes("shared device session not found") ||
        text.includes("host token is invalid");
}
export function useExportSessionLogic({
    session,
    isGuest,
    scope,
    generation: storeGeneration = 0,
    userId = "",
}: {
    session: SessionRecord;
    isGuest: boolean;
    scope: string;
    generation?: number;
    userId?: string;
}) {
    const [password, setPassword] = useState("");
    const [courses, setCourses] = useState<ExportCourse[]>([]);
    const [instructor, setInstructor] = useState("");
    const [dates, setDates] = useState<Record<string, string>>({});
    const [shareSession, setShareSession] = useState<DeviceShareStarted | null>(
        null,
    );
    const [shareBusy, setShareBusy] = useState(false);
    const [shareStatus, setShareStatus] = useState<ShareStatus | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [revision, setRevision] = useState(0);
    const generation = useRef(0);
    const working = useRef(false);
    const loaderScope = { generation: storeGeneration, userId };
    useEffect(() => {
        const clear = () => {
            generation.current++;
            working.current = false;
            setCourses([]);
            setPassword("");
            setInstructor("");
            setDates({});
            setShareSession(null);
            setShareBusy(false);
            setShareStatus(null);
            setLoading(false);
            setBusy(false);
            setError("");
            setNotice("");
        };
        const off = onDeviceExportIdentitySweep(clear);
        window.addEventListener("export-ids-cleared", clear);
        return () => {
            off();
            window.removeEventListener("export-ids-cleared", clear);
        };
    }, []);
    useEffect(() => {
        const refresh = () => {
            generation.current++;
            setLoading(true);
            setRevision((value) => value + 1);
        };
        window.addEventListener("export-ids-migrated", refresh);
        const offStudents = onStudentsUpdated(refresh);
        const offClasses = onExtractedClassesBySessionUpdated((id) => {
            if (id === session.id) refresh();
        });
        return () => {
            generation.current++;
            window.removeEventListener("export-ids-migrated", refresh);
            offStudents();
            offClasses();
        };
    }, [session.id]);
    useEffect(() => {
        const current = ++generation.current;
        const startedEpoch = currentDeviceExportEpoch();
        setLoading(true);
        setError("");
        setNotice("");
        void loadExportCourses(session, isGuest, loaderScope).then(async (result) => {
            if (current !== generation.current || startedEpoch !== currentDeviceExportEpoch()) return;
            const registry = isGuest ? loadRegistry(session.id) : await recoverRegistry(session.id, result);
            if (current !== generation.current || startedEpoch !== currentDeviceExportEpoch()) return;
            setCourses(result);
            setDates(
                Object.fromEntries(
                    Object.entries(registry?.dates ?? {}).map((
                        [code, dates],
                    ) => [code, dates.join("\n")]),
                ),
            );
            setLoading(false);
        }).catch((cause) => {
            if (startedEpoch !== currentDeviceExportEpoch() || isSupersededRead(cause) || isSupersededDeviceExport(cause)) {
                if (current === generation.current) {
                    setCourses([]);
                    setLoading(false);
                }
                return;
            }
            if (current === generation.current) {
                setCourses([]);
                setError(message(cause));
                setLoading(false);
            }
        });
        return () => {
            generation.current++;
        };
    }, [session, isGuest, revision, storeGeneration, userId]);
    const instructors = useMemo(
        () =>
            [
                ...new Set(
                    courses.map((course) => course.instructor).filter(Boolean),
                ),
            ]
                .sort(),
        [courses],
    );
    const selected = courses.filter((course) =>
        course.instructor === instructor && instructor
    );
    const unassigned = courses.filter((course) => !course.instructor);
    const dateText = (course: ExportCourse) =>
        dates[course.code] ?? course.lessonDates.join("\n");
    const currentSession = () =>
        session.id === getCurrentSessionId() && scope === getStorageScope();
    const guestRegistry = () => {
        const existing = loadRegistry(session.id);
        if (existing) return existing;
        if (!window.confirm("Create new guest IDs? If you have exported this session before, cancel and restore your ID backup to keep swimmer progress. New IDs last only until reload or sign-out.")) return null;
        return newRegistry(session.id);
    };
    const exportClasses = async () => {
        if (
            working.current || loading || shareSession || shareBusy ||
            !currentSession()
        ) return;
        working.current = true;
        setBusy(true);
        setError("");
        setNotice("");
        const current = generation.current;
        const startedEpoch = currentDeviceExportEpoch();
        const isCurrent = () =>
            currentSession() &&
            current === generation.current &&
            startedEpoch === currentDeviceExportEpoch();
        try {
            if (!isGuest) await assertRegisteredRoster(session.id, selected);
            if (!isCurrent()) return;
            const reviewed = (await loadExportPlans(session.id, selected, isGuest, loaderScope)).map((course) => ({
                ...course,
                lessonDates: parseDates(dateText(course)),
            }));
            if (!isCurrent()) return;
            const registry = isGuest ? guestRegistry() : await recoverRegistry(session.id, courses);
            if (!registry) return;
            const result = await buildPackage(
                registry.sessionId,
                instructor,
                reviewed,
                registry,
            );
            if (!isCurrent()) {
                throw new Error(
                    "The session or roster changed. Review the current classes before exporting.",
                );
            }
            if (!isGuest) await registerResults(session.id, reviewed, result.registry);
            if (!isCurrent()) return;
            saveRegistry(result.registry);
            downloadJSON(
                result.package,
                exportFilename(instructor, session.id),
            );
            setNotice(
                `Downloaded ${result.package.courses.length} classes for ${instructor}. ${isGuest ? "Save an encrypted ID backup now. Reloading clears guest IDs." : "Registered IDs will recover in another browser with the same roster."}`,
            );
        } catch (cause) {
            if (isSupersededRead(cause) || isSupersededDeviceExport(cause)) return;
            if (currentSession() && startedEpoch === currentDeviceExportEpoch()) setError(message(cause));
        } finally {
            working.current = false;
            setBusy(false);
        }
    };
    const startShare = async () => {
        if (
            working.current || loading || shareBusy || shareSession ||
            !instructors.length || !currentSession()
        ) return;
        working.current = true;
        setShareBusy(true);
        setError("");
        setNotice("");
        setShareStatus(null);
        const current = generation.current;
        const startedEpoch = currentDeviceExportEpoch();
        const isCurrent = () =>
            currentSession() &&
            current === generation.current &&
            startedEpoch === currentDeviceExportEpoch();
        try {
            let registry = isGuest ? guestRegistry() : await recoverRegistry(session.id, courses);
            if (!registry) return;
            if (!isCurrent()) return;
            const packages: Array<{ instructor: string; package: unknown }> =
                [];
            if (!isGuest) await assertRegisteredRoster(session.id, courses);
            if (!isCurrent()) return;
            const plannedCourses = await loadExportPlans(session.id, courses, isGuest, loaderScope);
            if (!isCurrent()) return;
            for (const name of instructors) {
                const reviewed = plannedCourses.filter((course) =>
                    course.instructor === name
                )
                    .map((course) => ({
                        ...course,
                        lessonDates: parseDates(dateText(course)),
                    }));
                const result = await buildPackage(
                    registry.sessionId,
                    name,
                    reviewed,
                    registry,
                );
                registry = result.registry;
                packages.push({ instructor: name, package: result.package });
            }
            if (!isCurrent()) {
                throw new Error(
                    "The session or roster changed. Review the current classes before sharing.",
                );
            }
            if (!isGuest) await registerResults(session.id, plannedCourses, registry, true);
            if (!isCurrent()) return;
            saveRegistry(registry);
            const started = await createDeviceShare(packages, isGuest ? undefined : session.id);
            if (!isCurrent()) {
                void closeDeviceShare(started.id, started.hostToken).catch(() => undefined);
                throw new Error(
                    "The session changed while the share was starting. Start again from the selected session.",
                );
            }
            setShareSession(started);
            setNotice(
                "Session sharing is active. Give each instructor their code; end and restart sharing to publish roster or lesson plan changes.",
            );
        } catch (cause) {
            if (isSupersededRead(cause) || isSupersededDeviceExport(cause)) return;
            if (currentSession() && startedEpoch === currentDeviceExportEpoch()) setError(message(cause));
        } finally {
            working.current = false;
            setShareBusy(false);
        }
    };
    const endShare = async () => {
        if (!shareSession) return;
        setShareBusy(true);
        const startedEpoch = currentDeviceExportEpoch();
        try {
            try {
                await closeDeviceShare(shareSession.id, shareSession.hostToken);
            } catch (cause) {
                // A share that already expired or closed is ended, which is what was asked for.
                if (!isShareGone(cause)) throw cause;
            }
            if (startedEpoch !== currentDeviceExportEpoch()) return;
            setShareSession(null);
            setShareStatus(null);
            setNotice("Session sharing ended.");
        } catch (cause) {
            if (startedEpoch === currentDeviceExportEpoch()) setError(message(cause));
        } finally {
            setShareBusy(false);
        }
    };
    useEffect(() => {
        if (!shareSession) return;
        const id = shareSession.id;
        const token = shareSession.hostToken;
        const startedEpoch = currentDeviceExportEpoch();
        let active = true;
        let inFlight = false;
        const beat = () => {
            if (!active || inFlight || startedEpoch !== currentDeviceExportEpoch()) return;
            inFlight = true;
            void heartbeatDeviceShare(id, token).then(() => {
                if (active && startedEpoch === currentDeviceExportEpoch()) setShareStatus(null);
            }, (cause) => {
                if (!active || startedEpoch !== currentDeviceExportEpoch()) return;
                if (isShareGone(cause)) {
                    active = false;
                    setShareSession(null);
                    setNotice("");
                    setShareStatus({
                        tone: "warning",
                        text: "Sharing ended because this page lost contact with the server for too long, so the codes no longer work. Choose Start Session and Create Codes to make new ones.",
                    });
                } else {
                    setShareStatus({
                        tone: "info",
                        text: "Reconnecting to the sharing service… The codes stay active while this page keeps trying.",
                    });
                }
            }).finally(() => {
                inFlight = false;
            });
        };
        // Hidden tabs throttle timers, so check in as soon as the page is visible, focused or online again.
        const onVisible = () => {
            if (document.visibilityState === "visible") beat();
        };
        const timer = window.setInterval(beat, 15_000);
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("online", beat);
        window.addEventListener("focus", beat);
        return () => {
            const open = active;
            active = false;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", beat);
            window.removeEventListener("focus", beat);
            if (open) void closeDeviceShare(id, token).catch(() => undefined);
        };
    }, [shareSession?.id, shareSession?.hostToken]);
    const backup = async () => {
        const current = generation.current;
        try {
            if (!currentSession()) return;
            const registry = loadRegistry(session.id);
            if (!registry) {
                throw new Error(
                    "Export classes first to create this session’s saved IDs.",
                );
            }
            const backupData = isGuest
                ? { ...registry, guestSchedule: await guestSchedule(session, courses) }
                : { ...registry, accountBackup: true };
            const protectedIDs = await encryptRegistry(backupData, password);
            if (current !== generation.current || !currentSession()) return;
            setPassword("");
            downloadJSON(
                protectedIDs,
                `rec-tablet-ids-${session.id.replace(/[^a-zA-Z0-9_-]/g, "-")
                }.json`,
            );
            setNotice(
                "Downloaded export ID backup. Keep it for future exports from another browser.",
            );
            setError("");
        } catch (cause) {
            if (current === generation.current && currentSession()) setError(message(cause));
        }
    };
    const restore = async (file: File) => {
        const startedEpoch = currentDeviceExportEpoch();
        const current = generation.current;
        try {
            const incoming = await readBackup(file, password, isGuest ? undefined : session.id);
            const rebind = isGuest && incoming.sessionId !== session.id;
            if (rebind) await validateGuestRestore(incoming, session, courses);
            if (!currentSession() || current !== generation.current || startedEpoch !== currentDeviceExportEpoch()) return;
            if (rebind) {
                if (!window.confirm("Restore the original guest export IDs for this matching roster? Use this only for a re-import of the same session.")) return;
                bindGuestRegistry(incoming, session.id);
            } else {
                restoreRegistry(JSON.stringify(incoming), session.id);
            }
            setPassword("");
            const registry = loadRegistry(session.id);
            setDates(
                Object.fromEntries(
                    Object.entries(registry?.dates ?? {}).map((
                        [code, dates],
                    ) => [code, dates.join("\n")]),
                ),
            );
            setError("");
            setNotice("Export IDs restored for this session.");
        } catch (cause) {
            if (current === generation.current && currentSession() && startedEpoch === currentDeviceExportEpoch()) setError(message(cause));
        }
    };
    return {
        view: "ready" as const,
        error,
        notice,
        instructor,
        loading,
        busy,
        shareBusy,
        shareSession,
        shareStatus,
        setInstructor,
        setError,
        setNotice,
        instructors,
        setRevision,
        courses,
        unassigned,
        selected,
        dateText,
        setDates,
        exportClasses,
        endShare,
        startShare,
        password, setPassword, backup,
        restore,
    };

}


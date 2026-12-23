import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import { onExtractedClassesBySessionUpdated } from "../../../../lib/storage/extractedClassesStorage";
import { getCurrentSessionId } from "../../../../lib/storage/sessionStorage";
import { onStudentsUpdated } from "../../../../lib/storage/storage";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import {
    currentDeviceExportEpoch,
    onDeviceExportIdentitySweep,
} from "../../../../state/api/devices/deviceExport";
import {
    buildPackage,
    type ExportCourse,
    type ExportRegistry,
    newRegistry,
    parseDates,
} from "../services/exportPackage";
import { encryptRegistry, readBackup } from "../services/registryBackup";
import { guestSchedule, validateGuestRestore } from "../services/guestRestore";
import {
    bindGuestRegistry,
    downloadJSON,
    exportFilename,
    loadRegistry,
    restoreRegistry,
    saveRegistry,
} from "../services/exportStorage";
import { loadExportCourses } from "../services/loadExportCourses";

const message = (error: unknown) =>
    error instanceof Error ? error.message : "Unable to prepare the export. Please try again.";

function reviewedDates(registry: ExportRegistry | null) {
    return Object.fromEntries(
        Object.entries(registry?.dates ?? {}).map(([code, dates]) => [code, dates.join("\n")]),
    );
}

type Operation = "export" | "backup" | "restore";

export function useGuestExport({
    session,
    onClear,
}: {
    session: SessionRecord;
    onClear: (clear: () => void) => () => void;
}) {
    const [password, setPassword] = useState("");
    const [courses, setCourses] = useState<ExportCourse[]>([]);
    const [instructor, setInstructor] = useState("");
    const [dates, setDates] = useState<Record<string, string>>({});
    const [loading, setLoading] = useState(true);
    const [operation, setOperation] = useState<Operation | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [revision, setRevision] = useState(0);
    const generation = useRef(0);
    const active = useRef(false);
    const working = useRef(false);

    // The same session ID can survive a refresh. Invalidate file reads,
    // package builds and backup operations as soon as their inputs change.
    const currentOperation = useCallback(() => {
        const started = generation.current;
        const identity = currentDeviceExportEpoch();
        return () =>
            active.current &&
            started === generation.current &&
            identity === currentDeviceExportEpoch() &&
            getStorageScope() === "guest" &&
            session.id === getCurrentSessionId();
    }, [session.id]);

    useLayoutEffect(() => {
        active.current = true;
        const clear = () => {
            active.current = false;
            generation.current++;
            working.current = false;
            setCourses([]);
            setPassword("");
            setInstructor("");
            setDates({});
            setLoading(false);
            setOperation(null);
            setError("");
            setNotice("");
        };
        const offWorkspace = onClear(clear);
        const offIdentity = onDeviceExportIdentitySweep(clear);
        window.addEventListener("export-ids-cleared", clear);
        return () => {
            active.current = false;
            generation.current++;
            offWorkspace();
            offIdentity();
            window.removeEventListener("export-ids-cleared", clear);
        };
    }, [onClear]);

    const refresh = useCallback(() => {
        if (!active.current) return;
        generation.current++;
        working.current = false;
        setOperation(null);
        setLoading(true);
        setRevision((value) => value + 1);
    }, []);

    useEffect(() => {
        window.addEventListener("export-ids-migrated", refresh);
        const offStudents = onStudentsUpdated((day, id) => {
            if (day === session.session_day && (!id || id === session.id)) refresh();
        });
        const offClasses = onExtractedClassesBySessionUpdated((id) => {
            if (id === session.id) refresh();
        });
        return () => {
            window.removeEventListener("export-ids-migrated", refresh);
            offStudents();
            offClasses();
        };
    }, [session.id, session.session_day, refresh]);

    useEffect(() => {
        const isCurrent = currentOperation();
        if (!isCurrent()) return;
        setLoading(true);
        setError("");
        setNotice("");
        void loadExportCourses(session)
            .then((result) => {
                if (!isCurrent()) return;
                const registry = loadRegistry(session.id);
                setCourses(result);
                setDates(reviewedDates(registry));
                setLoading(false);
            })
            .catch((cause) => {
                if (!isCurrent()) return;
                setCourses([]);
                setDates({});
                setError(message(cause));
                setLoading(false);
            });
        return () => {
            generation.current++;
        };
    }, [session, revision, currentOperation]);

    const instructors = useMemo(
        () => [...new Set(courses.map((course) => course.instructor).filter(Boolean))].sort(),
        [courses],
    );
    const selected = courses.filter((course) => instructor && course.instructor === instructor);
    const unassigned = courses.filter((course) => !course.instructor);
    const dateText = (course: ExportCourse) => dates[course.code] ?? course.lessonDates.join("\n");

    async function run(kind: Operation, task: (isCurrent: () => boolean) => Promise<void>) {
        const isCurrent = currentOperation();
        if (working.current || loading || !courses.length || !isCurrent()) return;
        working.current = true;
        setOperation(kind);
        setError("");
        setNotice("");
        try {
            await task(isCurrent);
        } catch (cause) {
            if (isCurrent()) setError(message(cause));
        } finally {
            if (isCurrent()) {
                working.current = false;
                setOperation(null);
            }
        }
    }

    const exportClasses = () =>
        run("export", async (isCurrent) => {
            if (!selected.length) return;
            const reviewed = selected.map((course) => ({
                ...course,
                lessonDates: parseDates(dateText(course)),
            }));
            let registry = loadRegistry(session.id);
            if (!registry) {
                if (
                    !window.confirm(
                        "Create new guest IDs? If you have exported this session before, cancel and restore your ID backup to keep swimmer progress. New IDs last only until reload or sign-out.",
                    )
                )
                    return;
                registry = newRegistry(session.id);
            }
            // Restored IDs retain the original course namespace on repeat imports.
            const result = await buildPackage(registry.sessionId, instructor, reviewed, registry);
            if (!isCurrent()) return;
            saveRegistry(result.registry);
            downloadJSON(result.package, exportFilename(instructor, session.id));
            setNotice(
                `Downloaded ${result.package.courses.length} classes for ${instructor}. Save an encrypted ID backup now. Reloading clears guest IDs.`,
            );
        });

    const backup = () =>
        run("backup", async (isCurrent) => {
            const registry = loadRegistry(session.id);
            if (!registry) throw new Error("Export classes first to create this session’s saved IDs.");
            const schedule = await guestSchedule(session, courses);
            if (!isCurrent()) return;
            const protectedIDs = await encryptRegistry({ ...registry, guestSchedule: schedule }, password);
            if (!isCurrent()) return;
            setPassword("");
            const id = session.id.replace(/[^a-zA-Z0-9_-]/g, "-");
            downloadJSON(protectedIDs, `rec-tablet-ids-${id}.json`);
            setNotice("Downloaded export ID backup. Keep it for future exports from another browser.");
        });

    const restore = (file: File) =>
        run("restore", async (isCurrent) => {
            const incoming = await readBackup(file, password, undefined);
            if (!isCurrent()) return;
            if (incoming.accountBackup) throw new Error("Choose a guest ID backup for this session.");
            if (incoming.sessionId !== session.id) {
                await validateGuestRestore(incoming, session, courses);
                if (!isCurrent()) return;
                if (
                    !window.confirm(
                        "Restore the original guest export IDs for this matching roster? Use this only for a re-import of the same session.",
                    )
                )
                    return;
                bindGuestRegistry(incoming, session.id);
            } else {
                restoreRegistry(JSON.stringify(incoming), session.id);
            }
            setPassword("");
            setDates(reviewedDates(loadRegistry(session.id)));
            setNotice("Export IDs restored for this session.");
        });

    return {
        error,
        notice,
        instructor,
        loading,
        busy: operation !== null,
        exporting: operation === "export",
        setInstructor,
        setError,
        setNotice,
        instructors,
        refresh,
        courses,
        unassigned,
        selected,
        dateText,
        setDates,
        exportClasses,
        password,
        setPassword,
        backup,
        restore,
    };
}

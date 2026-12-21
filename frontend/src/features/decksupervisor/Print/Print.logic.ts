import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { applyV2LevelEditsToStudents, loadRostersFromWorkspace } from "../Rosters/v2RosterSync";
import { rosterClassIds, type PrivateStudent } from "../../../shared/rosters/privateRoster";
import { fetchInstructorClasses, rosterEditsV2Api, schematicsV2Api, type SchematicLayoutV2, type SwimmingClass, type SwimmingSessionInstructor } from "../../../lib/serverApi";
import { unwrapSchematicRecord } from "../Schematic/SwimmingSchematic";
import { privatePrintStudents, privateSchematic } from "./utils/privatePrintAdapter";
import { canPrintMasterlist } from "../masterlist/permissions";

import { useDay } from "../../../app/providers/DayContext";

import { useCurrentSession } from "../../../app/hooks/useCurrentSession";

import { useCurrentTerm } from "../../../app/hooks/useCurrentTerm";

import { getCustomRosterDayKey, getCustomRostersForDay, getFormatOptions, getMasterlistDraftOptions, getStudentsForDay, setMasterlistDraftOptions, } from "../../../lib/storage/storage";

import { ensureCachedSchematicPdf } from "../../../lib/cache/printPdfCache";

import { getStorageScope } from "../../../lib/storage/storageScope";

import { getCurrentSessionId } from "../../../lib/storage/sessionStorage";

import { applySavedLevelEditsToStoredRoster } from "../../../lib/api/rosters/rosterEdits";

import { showAppNotice } from "../../../lib/browser/appNotice";

import { openAttendancePrintWindow } from "../../../workflows/swimming/print/attendance/openAttendancePrintWindow";

import { buildAttendancePrintItems, buildCustomRosterGroups, buildRosterGroups, } from "../Rosters/utils";

import type { BooleanFormatOptionKey, FormatOptions, MasterlistAlphabeticalNameBasis, MasterlistLayout, } from "../../../types/app";

import type { PrintOptionKey } from "./types";

import { openPdfPrintDialog, openPrintWindow } from "../../../lib/browser/browserPrint";

import { useSessionInstructors } from "./hooks/useSessionInstructors";

import { useSchematicSchedule } from "../Schematic/hooks/useSchematicSchedule";

import { getCapacity } from "../Schematic/utils/capacity";

import { fetchBlankPdf, fetchMasterlistPdf, fetchMasterlistPreviewPdf, fetchSchematicPdf, } from "./services/printApi";

import { buildDateRangeLabel, buildMasterlistRequestBody, buildSessionTitle, buildWeeksLabel, } from "./utils/printPayloads";

export { SCHEMATIC_SCALE_MAX, SCHEMATIC_SCALE_MIN, SCHEMATIC_SCALE_STEP } from "./printOptionLimits";

import { clampMasterlistFontSize, clampSchematicScalePercent, MASTERLIST_FONT_SIZE_MIN } from "./printOptionLimits";

import { concatPdfs, groupRostersByInstructor } from "./printPdfHelpers";

type BlockedPrintJob = {
    jobLabel: string;
    filename?: string;
    pdfBlob?: Blob;
    retry: () => void;
};
export function usePrintLogic() {
    const { profile, isGuest, capabilities, workflowCapabilities, loading } = useAuth();
    const { selectedDay } = useDay();
    const { session: currentSession, access, detail } = useCurrentSession();
    const { currentTerm } = useCurrentTerm();
    const workspace = usePrivateWorkspace();
    const useNewSchema = loading || capabilities !== undefined;
    const authorizedMasterlist = !loading && canPrintMasterlist({ capabilities, workflowCapabilities, sessionAccessMode: access?.mode ?? null, sheetKind: "masterlist" });
    const authorizedSheets = !loading && canPrintMasterlist({ capabilities, workflowCapabilities, sessionAccessMode: access?.mode ?? null, sheetKind: "class_sheets", includeContactColumns: false });
    const scope = JSON.stringify([currentSession?.id, workspace.accountId, profile?.id, workspace.isLocked,
        workspace.state, access?.mode, authorizedMasterlist, authorizedSheets, useNewSchema, isGuest]);
    const [privateRoster, setPrivateRoster] = useState<{
        scope: string;
        students: PrivateStudent[];
        loadedClassIds: Set<string>;
        revisions: Record<string, string>;
    } | null>(null);
    const [privateLayout, setPrivateLayout] = useState<{ scope: string; sessionId: string; classes: SwimmingClass[]; instructors: SwimmingSessionInstructor[] } | null>(null);
    useEffect(() => {
        const sessionId = currentSession?.id;
        setPrivateLayout(null);
        if (!useNewSchema || !authorizedSheets || workspace.isLocked || !sessionId || detail?.session.id !== sessionId) return;
        let active = true;
        const display = (allowed?: Set<string>) => {
            if (!active) return;
            const classes = detail.classes.filter(c => c.active !== false && c.id && (!allowed || allowed.has(c.id)));
            setPrivateLayout({ scope, sessionId, classes, instructors: detail.instructors });
        };
        if (authorizedMasterlist) display();
        else void fetchInstructorClasses(sessionId)
            .then(assigned => display(new Set(assigned.classes.map(c => c.id))))
            .catch(() => { if (active) setPrivateLayout(null); });
        return () => { active = false; };
    }, [useNewSchema, authorizedSheets, authorizedMasterlist, workspace.isLocked, currentSession?.id, scope, detail]);
    useEffect(() => {
        const sessionId = currentSession?.id;
        if (!useNewSchema || !authorizedSheets || workspace.isLocked || !sessionId) { setPrivateRoster(null); return; }
        let active = true;
        setPrivateRoster(null);
        void Promise.all([
            loadRostersFromWorkspace({ sessionId, workspace }),
            rosterEditsV2Api.list(sessionId),
        ]).then(([payload, edits]) => {
            if (active) setPrivateRoster({
                scope,
                students: applyV2LevelEditsToStudents(payload?.students ?? [], edits.classes ?? [], edits.enrolments ?? []),
                loadedClassIds: rosterClassIds(payload),
                revisions: payload?.printRevisions ?? {},
            });
        }).catch(() => { if (active) setPrivateRoster(null); });
        return () => { active = false; };
    }, [useNewSchema, authorizedSheets, workspace.isLocked, workspace.state, workspace.listRosterHandles, workspace.loadRoster, currentSession?.id, scope]);
    const sessionStudents = useMemo(() => {
        if (!useNewSchema) return undefined;
        if (!authorizedSheets || workspace.isLocked || privateLayout?.scope !== scope || privateRoster?.scope !== scope) return [];
        const instructorNamesById = new Map(privateLayout.instructors.map(i => [i.id, i.display_name]));
        const names = new Map(privateLayout.classes.map(c => [c.id!, instructorNamesById.get(c.session_instructor_id) ?? ""]));
        return privatePrintStudents(privateRoster.students, privateLayout.classes, names, authorizedMasterlist);
    }, [useNewSchema, authorizedSheets, authorizedMasterlist, workspace.isLocked, scope, privateRoster, privateLayout]);
    const printStudents = useMemo(() => sessionStudents?.filter(s => s.day === selectedDay), [sessionStudents, selectedDay]);
    const missingClasses = useMemo(() => {
        if (!useNewSchema || privateLayout?.scope !== scope || privateRoster?.scope !== scope) return [];
        // A class with students from a different day cannot be rendered as empty.
        const otherDays = new Set(sessionStudents?.filter(s => s.day !== selectedDay).map(s => s.class_id));
        return privateLayout.classes.filter(cls => !privateRoster.loadedClassIds.has(cls.id!) || otherDays.has(cls.id));
    }, [useNewSchema, privateLayout, privateRoster, scope, selectedDay, sessionStudents]);
    const rosterIssue = !useNewSchema ? null : missingClasses.length
        ? `Missing local rosters for ${missingClasses.map(cls => cls.code).join(", ")}. Upload this session’s complete CSV or receive the missing classes. You can still print loaded classes in Rosters.`
        : !printStudents?.length ? "No local roster available. Upload this session’s CSV on this device before printing." : null;
    const updateSheets = useMemo(() => {
        if (!useNewSchema) return undefined;
        const sheets = new Map<string, { revision: string; items: ReturnType<typeof buildAttendancePrintItems> }>();
        if (privateRoster?.scope !== scope || privateLayout?.scope !== scope || !sessionStudents) return sheets;
        for (const [id, revision] of Object.entries(privateRoster.revisions)) {
            const cls = privateLayout.classes.find(c => c.id === id);
            if (!cls || !revision || !privateRoster.loadedClassIds.has(id)) continue;
            const group = buildRosterGroups(sessionStudents.filter(student => student.class_id === id))[0] ?? {
                code: cls.code, serviceName: cls.level, level: cls.level,
                time: `${cls.start_time.slice(0, 5)} - ${cls.end_time.slice(0, 5)}`,
                instructor: privateLayout.instructors.find(i => i.id === cls.session_instructor_id)?.display_name ?? "",
                location: "", schedule: "", students: [],
            };
            sheets.set(id, { revision, items: buildAttendancePrintItems(group) });
        }
        return sheets;
    }, [useNewSchema, scope, sessionStudents, privateLayout, privateRoster]);
    const [activeInfo, setActiveInfo] = useState<PrintOptionKey | null>(null);
    const [activeModal, setActiveModal] = useState<PrintOptionKey | null>(null);
    const legacyInstructorNames = useSessionInstructors(
        !useNewSchema && (activeModal === "instructors" || activeModal === "schematic"), currentSession,
    );
    const [day1Options, setDay1Options] = useState({
        schematicCoverPage: false,
        highlightInstructorName: false,
        customMasterlistFormat: false,
    });
    const [busyInstructors, setBusyInstructors] = useState<
        Record<string, boolean>
    >({});
    const [isPrintingAllInstructors, setIsPrintingAllInstructors] = useState(
        false,
    );
    const [instructorExtras, setInstructorExtras] = useState({
        schematicCoverPage: false,
        highlightCoverInstructor: false,
    });
    const [instructorCoverOrientation, setInstructorCoverOrientation] =
        useState<
            "portrait" | "landscape"
        >("portrait");
    const [masterlistExtras, setMasterlistExtras] = useState({
        schematicCoverPage: false,
    });
    const [coverOrientation, setCoverOrientation] = useState<
        "portrait" | "landscape"
    >("portrait");
    const [masterlistFormatOptions, setMasterlistFormatOptions] = useState<
        FormatOptions
    >(() => getMasterlistDraftOptions());
    const previewBlob = useRef<{ url: string; blob: Blob } | null>(null);
    const [masterlistPreviewUrl, setMasterlistPreviewUrl] = useState<
        string | null
    >(null);
    const [isMasterlistPreviewLoading, setIsMasterlistPreviewLoading] =
        useState(
            false,
        );
    const [masterlistPreviewError, setMasterlistPreviewError] = useState<
        string | null
    >(null);
    const jobScope = useMemo(() => ({}), [scope, activeModal, selectedDay, privateRoster, privateLayout]);
    const liveScope = useRef<object | null>(null);
    const [blockedPrintJob, saveBlockedJob] = useState<BlockedPrintJob | null>(null);
    useLayoutEffect(() => {
        liveScope.current = jobScope;
        saveBlockedJob(null);
        return () => { liveScope.current = null; };
    }, [jobScope]);
    const jobCurrent = () => liveScope.current === jobScope;
    const setBlockedPrintJob = (job: BlockedPrintJob | null) => {
        if (!jobCurrent()) return;
        saveBlockedJob(job && { ...job, retry: () => { if (jobCurrent()) job.retry(); } });
    };
    const [schematicOptions, setSchematicOptions] = useState<{
        highlightInstructor: boolean;
        selectedInstructor: string;
        orientation: "portrait" | "landscape";
    }>({
        highlightInstructor: false,
        selectedInstructor: "none",
        orientation: "portrait",
    });
    const [schematicScalePercent, setSchematicScalePercent] = useState(100);
    const [schematicPreviewUrl, setSchematicPreviewUrl] = useState<
        string | null
    >(
        null,
    );
    const [isSchematicPreviewLoading, setIsSchematicPreviewLoading] = useState(
        false,
    );
    const [schematicPreviewError, setSchematicPreviewError] = useState<
        string | null
    >(null);
    // A plain masterlist or instructor packet must work even if the layout read fails.
    const needsSchematic = !useNewSchema || activeModal === null || activeModal === "schematic" ||
        activeModal === "day1" ||
        (activeModal === "instructors" && instructorExtras.schematicCoverPage) ||
        (activeModal === "masterlist" && masterlistExtras.schematicCoverPage);
    // Keep one layout for the authorized session snapshot, including an
    // in-flight read when the user opens a document without a cover.
    const layoutScope = useMemo(() => ({}), [scope, detail]);
    const [savedLayout, setSavedLayout] = useState<{ scope: object; layout: SchematicLayoutV2 | null; failed?: boolean }>();
    useEffect(() => {
        let active = true;
        setSavedLayout(undefined);
        const sessionId = currentSession?.id;
        if (!useNewSchema || workspace.isLocked || !sessionId || detail?.session.id !== sessionId || !authorizedMasterlist) return;
        void schematicsV2Api.get(sessionId).catch(error => {
            if (error?.status === 404) return null;
            throw error;
        }).then(response => {
            if (!active) return;
            const record = unwrapSchematicRecord(response);
            if (record && record.session_id !== sessionId) throw new Error("Session changed.");
            setSavedLayout({ scope: layoutScope, layout: record?.data ?? null });
        }).catch(() => {
            if (active) setSavedLayout({ scope: layoutScope, layout: null, failed: true });
        });
        return () => { active = false; };
    }, [useNewSchema, authorizedMasterlist, workspace.isLocked, currentSession?.id, detail, layoutScope]);
    const schematicFailed = savedLayout?.scope === layoutScope && savedLayout.failed;
    const layoutReady = !workspace.isLocked && privateLayout?.scope === scope && savedLayout?.scope === layoutScope && !schematicFailed;
    const schematicReady = !useNewSchema || !needsSchematic || layoutReady;
    const schematicIssue = needsSchematic && schematicFailed ? "Could not load this session’s schematic. Reopen the print centre to retry."
        : !schematicReady ? "Loading the session schematic…" : null;
    const legacySchematicPreview = useSchematicSchedule(selectedDay ?? null, !useNewSchema && needsSchematic);
    const privatePreview = useMemo(() => layoutReady && privateLayout && savedLayout
        ? privateSchematic(privateLayout.classes, privateLayout.instructors, printStudents ?? [], savedLayout.layout)
        : { columns: [], instructors: [] },
        [layoutReady, savedLayout, privateLayout, printStudents]);
    const schematicPreview = useNewSchema ? privatePreview : legacySchematicPreview;
    const instructorNames = useNewSchema ? [...new Set((printStudents ?? []).map(s => s.instructor).filter(Boolean))].sort() : legacyInstructorNames;
    const sessionInfo = currentSession;
    const sessionTitle = buildSessionTitle(
        sessionInfo,
        selectedDay,
        currentTerm,
    );
    const dateRange = buildDateRangeLabel(sessionInfo);
    const weeksLabel = buildWeeksLabel(sessionInfo);
    const deckSupervisorName = profile?.first_name?.trim() ?? "";

    useEffect(() => {
        if (!activeModal) {
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                setActiveModal(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => {
            window.removeEventListener("keydown", handleKeyDown);
        };
    }, [activeModal]);

    useEffect(() => {
        if (activeModal !== "masterlist") {
            return;
        }
        setMasterlistFormatOptions(getMasterlistDraftOptions());
    }, [activeModal]);

    // Saved level edits are otherwise applied only when Rosters loads; apply
    // them here too so sheets printed straight after an upload match Rosters.
    const rosterSessionId = currentSession?.id ?? getCurrentSessionId();
    useEffect(() => {
        if (!selectedDay || !rosterSessionId || isGuest || useNewSchema) {
            return;
        }
        let active = true;
        applySavedLevelEditsToStoredRoster(
            selectedDay,
            rosterSessionId,
            () => active,
        ).catch((error) => {
            console.error("Failed to apply saved roster level edits", error);
        });
        return () => {
            active = false;
        };
    }, [isGuest, rosterSessionId, selectedDay, useNewSchema]);

    useEffect(() => {
        // The previous effect has revoked its URL. Never expose it while the next render debounces.
        setMasterlistPreviewUrl(null);
        setMasterlistPreviewError(null);
        setIsMasterlistPreviewLoading(false);
        if (rosterIssue || activeModal !== "masterlist" || !authorizedMasterlist || (useNewSchema && workspace.isLocked)) return;
        if (masterlistExtras.schematicCoverPage && !schematicReady) return;
        if (!selectedDay) {
            setMasterlistPreviewError("Select a day to preview the masterlist.");
            return;
        }

        const body = buildMasterlistRequestBody({
            day: selectedDay,
            sessionId: useNewSchema ? currentSession?.id : getCurrentSessionId(),
            session: currentSession,
            term: currentTerm,
            options: masterlistFormatOptions,
            studentsOverride: printStudents,
            customRostersOverride: useNewSchema ? [] : undefined,
        });

        if (!body) {
            setMasterlistPreviewUrl((current) => {
                if (current) URL.revokeObjectURL(current);
                return null;
            });
            setMasterlistPreviewError(
                "No roster data found for the selected day.",
            );
            setIsMasterlistPreviewLoading(false);
            return;
        }

        let active = true;
        let objectUrl: string | null = null;
        const timeoutId = window.setTimeout(() => {
            setIsMasterlistPreviewLoading(true);
            setMasterlistPreviewError(null);

            fetchMasterlistPreviewPdf(body)
                .then(blob => withMasterlistCover(blob, masterlistExtras.schematicCoverPage))
                .then((blob) => {
                    objectUrl = URL.createObjectURL(blob);
                    if (!active) {
                        URL.revokeObjectURL(objectUrl);
                        return;
                    }
                    previewBlob.current = { url: objectUrl, blob };
                    setMasterlistPreviewUrl(objectUrl);
                    setMasterlistPreviewError(null);
                })
                .catch((error) => {
                    if (!active) {
                        return;
                    }
                    console.error(error);
                    const message = error instanceof Error && error.message
                        ? error.message
                        : "Unable to load the masterlist preview.";
                    setMasterlistPreviewError(message);
                })
                .finally(() => {
                    if (active) {
                        setIsMasterlistPreviewLoading(false);
                    }
                });
        }, 250);

        return () => {
            active = false;
            window.clearTimeout(timeoutId);
            if (previewBlob.current?.url === objectUrl) previewBlob.current = null;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [
        activeModal,
        currentSession,
        currentTerm,
        masterlistFormatOptions, masterlistExtras, coverOrientation, schematicScalePercent, schematicReady, rosterIssue,
        selectedDay,
        authorizedMasterlist, useNewSchema, workspace.isLocked, printStudents,
    ]);

    useEffect(() => {
        if (!schematicOptions.highlightInstructor) {
            if (schematicOptions.selectedInstructor !== "none") {
                setSchematicOptions((current) => ({
                    ...current,
                    selectedInstructor: "none",
                }));
            }
            return;
        }
        if (!instructorNames.length) {
            if (schematicOptions.selectedInstructor !== "one-each") {
                setSchematicOptions((current) => ({
                    ...current,
                    selectedInstructor: "one-each",
                }));
            }
            return;
        }
        if (
            schematicOptions.selectedInstructor === "one-each" ||
            instructorNames.includes(schematicOptions.selectedInstructor)
        ) {
            return;
        }
        setSchematicOptions((current) => ({
            ...current,
            selectedInstructor: "one-each",
        }));
    }, [
        instructorNames,
        schematicOptions.highlightInstructor,
        schematicOptions.selectedInstructor,
    ]);

    const clearBlockedPrintJob = () => {
        setBlockedPrintJob(null);
    };

    const handleToggleInfo = (key: PrintOptionKey) => {
        setActiveInfo((current) => (current === key ? null : key));
    };

    const handleToggleDay1Option = (key: keyof typeof day1Options) => {
        setDay1Options((current) => {
            if (key === "schematicCoverPage") {
                const nextCoverPage = !current.schematicCoverPage;
                return {
                    ...current,
                    schematicCoverPage: nextCoverPage,
                    highlightInstructorName: nextCoverPage
                        ? current.highlightInstructorName
                        : false,
                };
            }
            if (
                key === "highlightInstructorName" && !current.schematicCoverPage
            ) {
                return current;
            }
            return {
                ...current,
                [key]: !current[key],
            };
        });
    };

    const handleToggleMasterlistExtra = (
        key: keyof typeof masterlistExtras,
    ) => {
        setMasterlistExtras((current) => ({
            ...current,
            [key]: !current[key],
        }));
    };

    const handleToggleInstructorCover = () => {
        setInstructorExtras((current) => ({
            ...current,
            schematicCoverPage: !current.schematicCoverPage,
        }));
    };

    const handleToggleInstructorCoverHighlight = () => {
        setInstructorExtras((current) => ({
            ...current,
            highlightCoverInstructor: !current.highlightCoverInstructor,
        }));
    };

    const handleToggleMasterlistOption = (key: BooleanFormatOptionKey) => {
        setMasterlistFormatOptions((current) => {
            const next = {
                ...current,
                [key]: !current[key],
            };
            setMasterlistDraftOptions(next);
            return next;
        });
    };

    const handleChangeMasterlistFontSize = (value: string) => {
        const parsed = Number(value);
        const nextFontSize = Number.isFinite(parsed)
            ? clampMasterlistFontSize(parsed)
            : MASTERLIST_FONT_SIZE_MIN;

        setMasterlistFormatOptions((current) => {
            const next = {
                ...current,
                font_size: nextFontSize,
            };
            setMasterlistDraftOptions(next);
            return next;
        });
    };

    const handleChangeMasterlistLayout = (layout: MasterlistLayout) => {
        setMasterlistFormatOptions((current) => {
            const next = { ...current, layout };
            setMasterlistDraftOptions(next);
            return next;
        });
    };

    const handleChangeMasterlistAlphabeticalNameBasis = (
        alphabeticalNameBasis: MasterlistAlphabeticalNameBasis,
    ) => {
        setMasterlistFormatOptions((current) => {
            const next = {
                ...current,
                alphabetical_name_basis: alphabeticalNameBasis,
            };
            setMasterlistDraftOptions(next);
            return next;
        });
    };

    const handleChangeSchematicScale = (value: number) => {
        setSchematicScalePercent(clampSchematicScalePercent(value));
    };

    const handleResetSchematicScale = () => {
        setSchematicScalePercent(100);
    };

    const handleToggleSchematicHighlight = () => {
        setSchematicOptions((current) => {
            const nextHighlight = !current.highlightInstructor;
            let nextSelected = current.selectedInstructor;
            if (!nextHighlight) {
                nextSelected = "none";
            } else if (nextSelected === "none") {
                nextSelected = "one-each";
            }
            return {
                ...current,
                highlightInstructor: nextHighlight,
                selectedInstructor: nextSelected,
            };
        });
    };

    const handleSelectSchematicOrientation = (
        value: "portrait" | "landscape",
    ) => {
        setSchematicOptions((current) => ({
            ...current,
            orientation: value,
        }));
    };

    const buildSchematicPayload = (
        orientation: "portrait" | "landscape",
        highlightOptions: {
            highlightInstructor: boolean;
            selectedInstructor: string;
        } = {
                highlightInstructor: false,
                selectedInstructor: "none",
            },
        instructorsOverride?: string[],
    ) => ({
        orientation,
        scalePercent: schematicScalePercent,
        title: sessionTitle,
        dateRange,
        weeksLabel,
        deckSupervisorName,
        highlightInstructor: highlightOptions.highlightInstructor,
        selectedInstructor: highlightOptions.selectedInstructor,
        instructors: instructorsOverride ?? schematicPreview.instructors,
        columns: schematicPreview.columns.map((column) =>
            column.map((course) => ({
                code: course.code,
                level: course.level,
                startMinutes: course.startMinutes,
                durationMinutes: course.runningTime ||
                    course.endMinutes - course.startMinutes,
                studentCount: course.studentCount,
                capacity: getCapacity(course),
            }))
        ),
    });

    const getCachedSchematicPdf = async (
        payload: ReturnType<typeof buildSchematicPayload> & {
            rotateCounterClockwise90?: boolean;
        },
    ) => {
        if (!selectedDay) {
            throw new Error(
                "Please select a day before printing the schematic.",
            );
        }
        const sessionId = useNewSchema ? currentSession?.id : getCurrentSessionId();
        if (!sessionId) {
            throw new Error("Please select a session before printing.");
        }
        const requestKey = JSON.stringify(payload);
        return ensureCachedSchematicPdf(
            sessionId,
            selectedDay,
            requestKey,
            () => fetchSchematicPdf(payload),
        );
    };

    const renderSchematic = async () => {
        const highlightOptions = {
            highlightInstructor: schematicOptions.highlightInstructor,
            selectedInstructor: schematicOptions.selectedInstructor,
        };
        if (
            highlightOptions.highlightInstructor &&
            highlightOptions.selectedInstructor === "one-each"
        ) {
            const columnCount = Math.max(
                schematicPreview.columns.length,
                schematicPreview.instructors.length,
                1,
            );
            const instructorLabels = Array.from({ length: columnCount })
                .map(
                    (_, index) => {
                        const name = schematicPreview.instructors[index]
                            ?.trim();
                        return name || `Instructor ${index + 1}`;
                    },
                );
            const pdfs: Blob[] = [];
            for (const name of instructorLabels) {
                const payload = buildSchematicPayload(
                    schematicOptions.orientation,
                    { highlightInstructor: true, selectedInstructor: name },
                    instructorLabels,
                );
                pdfs.push(await getCachedSchematicPdf(payload));
            }
            return concatPdfs(
                pdfs.map((pdf, index) => ({
                    blob: pdf,
                    filename: `schematic-${index + 1}.pdf`,
                })),
                { filename: "schematic", title: "Schematic" },
            );
        }
        return getCachedSchematicPdf(buildSchematicPayload(schematicOptions.orientation, highlightOptions));
    };

    useEffect(() => {
        if (rosterIssue || activeModal !== "schematic") {
            setIsSchematicPreviewLoading(false);
            setSchematicPreviewError(null);
            setSchematicPreviewUrl((current) => {
                if (current) {
                    URL.revokeObjectURL(current);
                }
                return null;
            });
            return;
        }

        setSchematicPreviewUrl((current) => {
            if (current) {
                URL.revokeObjectURL(current);
            }
            return null;
        });

        setSchematicPreviewError(null);
        if (!selectedDay) {
            setSchematicPreviewError("Select a day to preview the schematic.");
            setIsSchematicPreviewLoading(false);
            return;
        }

        if (schematicPreview.columns.length === 0) {
            setSchematicPreviewError(
                schematicIssue ?? "No schematic data found for the selected day.",
            );
            setIsSchematicPreviewLoading(false);
            return;
        }

        let active = true;
        let objectUrl: string | null = null;
        const timeoutId = window.setTimeout(() => {
            setIsSchematicPreviewLoading(true);
            setSchematicPreviewError(null);

            renderSchematic()
                .then((blob) => {
                    objectUrl = URL.createObjectURL(blob);
                    if (!active) {
                        URL.revokeObjectURL(objectUrl);
                        return;
                    }
                    previewBlob.current = { url: objectUrl, blob };
                    setSchematicPreviewUrl(objectUrl);
                    setSchematicPreviewError(null);
                })
                .catch((error) => {
                    if (!active) {
                        return;
                    }
                    console.error(error);
                    const message = error instanceof Error && error.message
                        ? error.message
                        : "Unable to load the schematic preview.";
                    setSchematicPreviewError(message);
                })
                .finally(() => {
                    if (active) {
                        setIsSchematicPreviewLoading(false);
                    }
                });
        }, 300);

        return () => {
            active = false;
            window.clearTimeout(timeoutId);
            if (previewBlob.current?.url === objectUrl) previewBlob.current = null;
            if (objectUrl) {
                URL.revokeObjectURL(objectUrl);
            }
        };
    }, [
        activeModal,
        dateRange,
        deckSupervisorName,
        schematicOptions.highlightInstructor,
        schematicOptions.orientation,
        schematicOptions.selectedInstructor,
        schematicIssue, rosterIssue,
        schematicPreview.columns,
        schematicPreview.instructors,
        schematicScalePercent,
        selectedDay,
        sessionTitle,
        weeksLabel,
    ]);

    const fetchSchematicCoverWithBlank = async (
        orientation: "portrait" | "landscape",
        highlightOptions?: {
            highlightInstructor: boolean;
            selectedInstructor: string;
        },
        rotateForInstructorSheets = false,
    ) => {
        if (schematicPreview.columns.length === 0) {
            throw new Error("No schematic data found for the selected day.");
        }

        const shouldRotateCounterClockwise90 = rotateForInstructorSheets &&
            orientation === "portrait";
        const schematicCover = await getCachedSchematicPdf({
            ...buildSchematicPayload(
                orientation,
                highlightOptions ??
                { highlightInstructor: false, selectedInstructor: "none" },
            ),
            rotateCounterClockwise90: shouldRotateCounterClockwise90,
        });
        const blankPage = await fetchBlankPdf({
            orientation,
            rotateCounterClockwise90: shouldRotateCounterClockwise90,
        });

        return { schematicCover, blankPage };
    };

    const handlePrintSchematic = async () => {
        if (rosterIssue) {
            showAppNotice(rosterIssue, "error");
            return;
        }
        if (schematicIssue) {
            showAppNotice(schematicIssue, "error");
            return;
        }
        if (!selectedDay) {
            showAppNotice(
                "Please select a day before printing the schematic.",
                "error",
            );
            return;
        }
        if (schematicPreview.columns.length === 0) {
            showAppNotice(
                "No schematic data found for the selected day.",
                "error",
            );
            return;
        }

        clearBlockedPrintJob();
        const printWindow = openPrintWindow("Schematic");

        try {
            const pdfBlob = await renderSchematic();
            if (!jobCurrent()) return printWindow?.close();
            if (
                !printWindow ||
                !openPdfPrintDialog(pdfBlob, printWindow, {
                    title: "Schematic",
                    filename: "schematic.pdf",
                })
            ) {
                setBlockedPrintJob({
                    jobLabel: "Schematic",
                    filename: "schematic.pdf",
                    pdfBlob,
                    retry: () => {
                        void handlePrintSchematic();
                    },
                });
            }
        } catch (error) {
            console.error(error);
            const message = error instanceof Error && error.message
                ? error.message
                : "Unable to generate the schematic PDF. Please try again.";
            showAppNotice(message, "error");
            printWindow?.close();
        }
    };

    const buildRosterGroupsForDay = (day: string) => {
        const students = printStudents ?? getStudentsForDay(
            day,
            currentSession?.id ?? getCurrentSessionId(),
        );
        const rosterGroups = buildRosterGroups(students);
        if (!day || useNewSchema) {
            return rosterGroups;
        }
        const customDayKey = getCustomRosterDayKey(
            day,
            currentSession?.id ?? getCurrentSessionId(),
            getStorageScope() === "guest",
        );
        const customRosters = getCustomRostersForDay(customDayKey);
        if (customRosters.length === 0) {
            return rosterGroups;
        }
        const rosterByCode = new Map(
            rosterGroups.map((roster) => [roster.code, roster]),
        );
        const studentsById = new Map(
            students.map((student) => [student.id, student]),
        );
        const customGroups = buildCustomRosterGroups(
            customRosters,
            rosterByCode,
            studentsById,
        );
        return [...rosterGroups, ...customGroups];
    };


    const handlePrintAllInstructorSheets = async () => {
        if (rosterIssue) {
            showAppNotice(rosterIssue, "error");
            return;
        }
        if (instructorExtras.schematicCoverPage && schematicIssue) {
            showAppNotice(schematicIssue, "error");
            return;
        }
        if (!selectedDay) {
            showAppNotice(
                "Please select a day before printing instructor sheets.",
                "error",
            );
            return;
        }

        const rosterGroups = buildRosterGroupsForDay(selectedDay);
        if (rosterGroups.length === 0) {
            showAppNotice(
                "No roster data found for the selected day.",
                "error",
            );
            return;
        }

        clearBlockedPrintJob();
        const printWindow = openAttendancePrintWindow("Instructor Sheets");
        if (!printWindow) {
            setBlockedPrintJob({
                jobLabel: "Instructor Sheets",
                retry: () => {
                    void handlePrintAllInstructorSheets();
                },
            });
            return;
        }

        setIsPrintingAllInstructors(true);

        try {
            const grouped = groupRostersByInstructor(rosterGroups);
            const orderedNames = instructorNames.length > 0
                ? instructorNames.filter((name) => grouped.has(name))
                : Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));

            if (orderedNames.length === 0) {
                showAppNotice(
                    "No instructor sheets available to print.",
                    "error",
                );
                printWindow?.close();
                return;
            }

            const rosters = orderedNames.flatMap((name) =>
                (grouped.get(name) ?? []).flatMap((roster) =>
                    buildAttendancePrintItems(roster)
                )
            );
            const { printAttendanceHtml } = await import(
                "../../../workflows/swimming/print/attendance/printAttendanceHtml"
            );
            const result = await printAttendanceHtml(
                { session: sessionTitle, title: "Instructor Sheets", rosters },
                printWindow,
                {
                    ...(instructorExtras.schematicCoverPage
                        ? {
                            schematicCover: {
                                request: buildSchematicPayload(
                                    instructorCoverOrientation,
                                    {
                                        highlightInstructor: false,
                                        selectedInstructor: "none",
                                    },
                                ),
                                highlightEachInstructor:
                                    instructorExtras.highlightCoverInstructor,
                                blankBack: true,
                            },
                        }
                        : {}),
                },
            );
            if (result.status === "failed") throw result.error;
        } catch (error) {
            console.error(error);
            const message = error instanceof Error && error.message
                ? error.message
                : "Unable to generate instructor sheets. Please try again.";
            showAppNotice(message, "error");
            printWindow?.close();
        } finally {
            setIsPrintingAllInstructors(false);
        }
    };

    const handlePrintInstructorSheet = async (name: string) => {
        if (rosterIssue && (instructorExtras.schematicCoverPage || !printStudents?.length ||
            missingClasses.some(cls => privateLayout?.instructors.find(i => i.id === cls.session_instructor_id)?.display_name === name))) {
            showAppNotice(rosterIssue, "error");
            return;
        }
        if (instructorExtras.schematicCoverPage && schematicIssue) {
            showAppNotice(schematicIssue, "error");
            return;
        }
        if (!selectedDay) {
            showAppNotice(
                "Please select a day before printing instructor sheets.",
                "error",
            );
            return;
        }

        if (!name) {
            showAppNotice("Select an instructor to print.", "error");
            return;
        }

        const rosterGroups = buildRosterGroupsForDay(selectedDay);
        if (rosterGroups.length === 0) {
            showAppNotice(
                "No roster data found for the selected day.",
                "error",
            );
            return;
        }

        clearBlockedPrintJob();
        const printWindow = openAttendancePrintWindow(`Instructor - ${name}`);
        if (!printWindow) {
            setBlockedPrintJob({
                jobLabel: `Instructor - ${name}`,
                retry: () => {
                    void handlePrintInstructorSheet(name);
                },
            });
            return;
        }

        setBusyInstructors((current) => ({
            ...current,
            [name]: true,
        }));

        try {
            const grouped = groupRostersByInstructor(rosterGroups);
            const rosters = (grouped.get(name) ?? []).flatMap((roster) =>
                buildAttendancePrintItems(roster)
            );
            const { printAttendanceHtml } = await import(
                "../../../workflows/swimming/print/attendance/printAttendanceHtml"
            );
            const result = await printAttendanceHtml(
                {
                    session: sessionTitle,
                    title: `Instructor - ${name}`,
                    rosters,
                },
                printWindow,
                {
                    ...(instructorExtras.schematicCoverPage
                        ? {
                            schematicCover: {
                                request: buildSchematicPayload(
                                    instructorCoverOrientation,
                                    {
                                        highlightInstructor: instructorExtras
                                            .highlightCoverInstructor,
                                        selectedInstructor: instructorExtras
                                            .highlightCoverInstructor
                                            ? name
                                            : "none",
                                    },
                                ),
                                highlightEachInstructor:
                                    instructorExtras.highlightCoverInstructor,
                                blankBack: true,
                            },
                        }
                        : {}),
                },
            );
            if (result.status === "failed") throw result.error;
        } catch (error) {
            console.error(error);
            const message = error instanceof Error && error.message
                ? error.message
                : "Unable to generate instructor sheets. Please try again.";
            showAppNotice(message, "error");
            printWindow?.close();
        } finally {
            setBusyInstructors((current) => ({
                ...current,
                [name]: false,
            }));
        }
    };

    const handlePrintMasterlist = async () => {
        if (rosterIssue) {
            showAppNotice(rosterIssue, "error");
            return;
        }
        if (masterlistExtras.schematicCoverPage && schematicIssue) {
            showAppNotice(schematicIssue, "error");
            return;
        }
        if (
            !authorizedMasterlist
        ) {
            showAppNotice(
                "Masterlist printing is restricted to supervisors and programmers.",
                "error",
            );
            return;
        }
        if (!selectedDay) {
            showAppNotice(
                "Please select a day before printing the masterlist.",
                "error",
            );
            return;
        }

        const rosterGroups = buildRosterGroupsForDay(selectedDay);
        if (rosterGroups.length === 0) {
            showAppNotice(
                "No roster data found for the selected day.",
                "error",
            );
            return;
        }

        clearBlockedPrintJob();
        const printWindow = openPrintWindow("Masterlist");

        try {
            const masterlistBody = buildMasterlistRequestBody({
                day: selectedDay,
                sessionId: useNewSchema ? currentSession?.id : getCurrentSessionId(),
                session: currentSession,
                term: currentTerm,
                options: masterlistFormatOptions,
                studentsOverride: printStudents,
                customRostersOverride: useNewSchema ? [] : undefined,
            });
            if (!masterlistBody) {
                throw new Error("No roster data found for the selected day.");
            }
            let schematicCover: Blob | null = null;
            let schematicBlank: Blob | null = null;
            if (masterlistExtras.schematicCoverPage) {
                const result = await fetchSchematicCoverWithBlank(
                    coverOrientation,
                );
                schematicCover = result.schematicCover;
                schematicBlank = result.blankPage;
            }

            const masterlistBlob = await fetchMasterlistPdf(masterlistBody);

            if (schematicCover) {
                const combined = await concatPdfs(
                    [
                        {
                            blob: schematicCover,
                            filename: "schematic-cover.pdf",
                        },
                        ...(schematicBlank
                            ? [{
                                blob: schematicBlank,
                                filename: "schematic-blank.pdf",
                            }]
                            : []),
                        { blob: masterlistBlob, filename: "masterlist.pdf" },
                    ],
                    { filename: "masterlist", title: "Masterlist" },
                );
                if (!jobCurrent()) return printWindow?.close();
                if (
                    !printWindow ||
                    !openPdfPrintDialog(combined, printWindow, {
                        title: "Masterlist",
                        filename: "masterlist.pdf",
                    })
                ) {
                    setBlockedPrintJob({
                        jobLabel: "Masterlist",
                        filename: "masterlist.pdf",
                        pdfBlob: combined,
                        retry: () => {
                            void handlePrintMasterlist();
                        },
                    });
                }
            } else {
                if (!jobCurrent()) return printWindow?.close();
                if (
                    !printWindow ||
                    !openPdfPrintDialog(masterlistBlob, printWindow, {
                        title: "Masterlist",
                        filename: "masterlist.pdf",
                    })
                ) {
                    setBlockedPrintJob({
                        jobLabel: "Masterlist",
                        filename: "masterlist.pdf",
                        pdfBlob: masterlistBlob,
                        retry: () => {
                            void handlePrintMasterlist();
                        },
                    });
                }
            }
        } catch (error) {
            console.error(error);
            const message = error instanceof Error && error.message
                ? error.message
                : "Unable to generate masterlist. Please try again.";
            showAppNotice(message, "error");
            printWindow?.close();
        }
    };

    const buildDay1MasterlistBlob = async () => {
        if (
            !authorizedMasterlist
        ) {
            throw new Error(
                "Masterlist printing is restricted to supervisors and programmers.",
            );
        }
        if (!selectedDay) {
            throw new Error(
                "Please select a day before printing Day 1 materials.",
            );
        }

        const body = buildMasterlistRequestBody({
            day: selectedDay,
            sessionId: useNewSchema ? currentSession?.id : getCurrentSessionId(),
            session: currentSession,
            term: currentTerm,
            studentsOverride: printStudents,
            customRostersOverride: useNewSchema ? [] : undefined,
            options: day1Options.customMasterlistFormat
                ? masterlistFormatOptions
                : getFormatOptions(),
        });
        if (!body) {
            throw new Error("No roster data found for the selected day.");
        }

        const masterlistBlob = await fetchMasterlistPdf(body);
        return withMasterlistCover(masterlistBlob, day1Options.schematicCoverPage);
    };

    const withMasterlistCover = async (masterlistBlob: Blob, cover: boolean) => {
        const pdfs: Array<{ blob: Blob; filename: string }> = [];

        if (cover) {
            const result = await fetchSchematicCoverWithBlank(coverOrientation);
            pdfs.push({
                blob: result.schematicCover,
                filename: "schematic-cover.pdf",
            });
            pdfs.push({
                blob: result.blankPage,
                filename: "schematic-blank.pdf",
            });
        }

        pdfs.push({ blob: masterlistBlob, filename: "masterlist.pdf" });

        if (pdfs.length === 1) {
            return masterlistBlob;
        }

        return concatPdfs(pdfs, {
            filename: "day1-masterlist",
            title: "Masterlist",
        });
    };

    const buildSheets = async (pack: boolean) => {
        if (!authorizedSheets || !selectedDay) throw new Error("Select an available session to print.");
        const grouped = groupRostersByInstructor(buildRosterGroupsForDay(selectedDay));
        const names = instructorNames.length ? instructorNames : Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));
        const rosters = names.flatMap(name => (grouped.get(name) ?? []).flatMap(roster => buildAttendancePrintItems(roster)));
        if (!rosters.length) throw new Error("No instructor sheets available. Check the roster and instructor assignments.");
        const { buildAttendancePrintDocument } = await import("../../../workflows/swimming/print/attendance/buildAttendancePrintDocument");
        return buildAttendancePrintDocument({
            title: pack ? "Day 1 pack" : "Instructor sheets", session: sessionTitle, rosters,
        }, {
            schematicCover: (pack ? day1Options : instructorExtras).schematicCoverPage ? {
                request: buildSchematicPayload(pack ? coverOrientation : instructorCoverOrientation),
                highlightEachInstructor: pack ? day1Options.highlightInstructorName : instructorExtras.highlightCoverInstructor,
                blankBack: true,
            } : undefined,
        });
    };

    const loadPreview = async () => {
        if (!jobCurrent() || !authorizedMasterlist || !authorizedSheets) throw new Error("Print access unavailable.");
        if (rosterIssue) throw new Error(rosterIssue);
        if (schematicIssue) throw new Error(schematicIssue);
        if (activeModal === "instructors") return [await buildSheets(false)];
        if (activeModal === "masterlist" || activeModal === "schematic") {
            const url = activeModal === "masterlist" ? masterlistPreviewUrl : schematicPreviewUrl;
            return url && previewBlob.current?.url === url ? [previewBlob.current.blob] : [];
        }
        if (!schematicPreview.columns.length) throw new Error("No schematic available. Check the session layout.");
        return [
            await getCachedSchematicPdf(buildSchematicPayload(schematicOptions.orientation)),
            await buildDay1MasterlistBlob(),
            await buildSheets(true),
        ];
    };

    const handlePrintDay1 = async (combined = false) => {
        if (rosterIssue) {
            showAppNotice(rosterIssue, "error");
            return;
        }
        if (schematicIssue) {
            showAppNotice(schematicIssue, "error");
            return;
        }
        if (!authorizedMasterlist) {
            showAppNotice("Day 1 materials are restricted to supervisors and programmers.", "error");
            return;
        }
        if (!selectedDay) {
            showAppNotice(
                "Please select a day before printing Day 1 materials.",
                "error",
            );
            return;
        }

        if (schematicPreview.columns.length === 0) {
            showAppNotice(
                "No schematic data found for the selected day.",
                "error",
            );
            return;
        }

        const rosterGroups = buildRosterGroupsForDay(selectedDay);
        if (rosterGroups.length === 0) {
            showAppNotice(
                "No roster data found for the selected day.",
                "error",
            );
            return;
        }

        const grouped = groupRostersByInstructor(rosterGroups);
        const orderedNames = instructorNames.length > 0
            ? instructorNames.filter((name) => grouped.has(name))
            : Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));

        if (orderedNames.length === 0) {
            showAppNotice("No instructor sheets available to print.", "error");
            return;
        }

        clearBlockedPrintJob();
        if (combined) {
            const popup = openAttendancePrintWindow("Day 1 pack");
            if (!popup) {
                setBlockedPrintJob({ jobLabel: "Day 1 pack", retry: () => void handlePrintDay1(true) });
                return;
            }
            try {
                const { printPack } = await import("./packPages");
                const schematic = await getCachedSchematicPdf(buildSchematicPayload(schematicOptions.orientation));
                const masterlist = await buildDay1MasterlistBlob();
                await printPack([schematic, masterlist], await buildSheets(true), popup, jobCurrent);
            } catch (error) {
                popup.close();
                if (jobCurrent()) showAppNotice(error instanceof Error ? error.message : "Unable to prepare the pack. Try separate jobs.", "error");
            }
            return;
        }
        const printWindows = [
            openPrintWindow("Schematic"),
            openPrintWindow("Masterlist"),
            openAttendancePrintWindow("Day 1 Instructor Sheets"),
        ];
        const popupBlocked = printWindows.some((windowRef) => !windowRef);

        if (popupBlocked) {
            printWindows.forEach((windowRef) => windowRef?.close());
            setBlockedPrintJob({
                jobLabel: "Day 1 Materials",
                retry: () => {
                    void handlePrintDay1();
                },
            });
            return;
        }

        try {
            const schematicBlob = await getCachedSchematicPdf(
                buildSchematicPayload(schematicOptions.orientation, {
                    highlightInstructor: false,
                    selectedInstructor: "none",
                }),
            );
            const masterlistBlob = await buildDay1MasterlistBlob();
            const attendanceRosters = orderedNames.flatMap((name) =>
                (grouped.get(name) ?? []).flatMap((roster) =>
                    buildAttendancePrintItems(roster)
                )
            );

            if (!jobCurrent()) return printWindows.forEach(popup => popup?.close());
            openPdfPrintDialog(schematicBlob, printWindows[0], {
                title: "Schematic",
                filename: "schematic.pdf",
            });
            openPdfPrintDialog(masterlistBlob, printWindows[1], {
                title: "Masterlist",
                filename: "masterlist.pdf",
            });
            const { printAttendanceHtml } = await import(
                "../../../workflows/swimming/print/attendance/printAttendanceHtml"
            );
            const attendanceResult = await printAttendanceHtml(
                {
                    session: sessionTitle,
                    title: "Day 1 Instructor Sheets",
                    rosters: attendanceRosters,
                },
                printWindows[2]!,
                {
                    ...(day1Options.schematicCoverPage
                        ? {
                            schematicCover: {
                                request: buildSchematicPayload(
                                    coverOrientation,
                                    {
                                        highlightInstructor: false,
                                        selectedInstructor: "none",
                                    },
                                ),
                                highlightEachInstructor:
                                    day1Options.highlightInstructorName,
                                blankBack: true,
                            },
                        }
                        : {}),
                },
            );
            if (attendanceResult.status === "failed") {
                throw attendanceResult.error;
            }
        } catch (error) {
            console.error(error);
            printWindows.forEach((windowRef) => windowRef?.close());
            showAppNotice(
                error instanceof Error && error.message
                    ? error.message
                    : "Unable to generate Day 1 print materials.",
                "error",
            );
        }
    };

    const handlePrint = () => {
        if (activeModal === "day1") {
            void handlePrintDay1();
            return;
        }
        if (activeModal === "schematic") {
            void handlePrintSchematic();
        }
    };

    return {
        view: "ready" as const,
        handlePrintDay1,
        jobScope,
        loadPreview,
        previewKey: JSON.stringify([sessionTitle, schematicIssue, schematicReady, schematicScalePercent, schematicOptions,
            day1Options, coverOrientation, masterlistFormatOptions, instructorExtras, instructorCoverOrientation,
            masterlistPreviewUrl, schematicPreviewUrl, schematicPreview.columns, schematicPreview.instructors]),
        canPreview: authorizedMasterlist && authorizedSheets && (!useNewSchema || !workspace.isLocked),
        rosterIssue,
        activeInfo,
        updateSheets,
        updateScope: scope,
        setActiveModal,
        handleToggleInfo,
        setActiveInfo,
        activeModal,
        currentSession,
        sessionTitle,
        isGuest,
        day1Options,
        masterlistFormatOptions,
        schematicScalePercent,
        blockedPrintJob,
        clearBlockedPrintJob,
        handleToggleDay1Option,
        handleToggleMasterlistOption,
        handleChangeMasterlistLayout,
        handleChangeMasterlistAlphabeticalNameBasis,
        handleChangeMasterlistFontSize,
        handleChangeSchematicScale,
        handleResetSchematicScale,
        handlePrint,
        instructorNames,
        busyInstructors,
        isPrintingAllInstructors,
        instructorExtras,
        coverOrientation,
        instructorCoverOrientation,
        handlePrintAllInstructorSheets,
        handlePrintInstructorSheet,
        handleToggleInstructorCover,
        handleToggleInstructorCoverHighlight,
        setInstructorCoverOrientation,
        masterlistExtras,
        masterlistPreviewUrl,
        capabilities,
        workflowCapabilities,
        sessionAccessMode: access?.mode ?? null,
        isMasterlistPreviewLoading,
        masterlistPreviewError,
        handleToggleMasterlistExtra,
        setCoverOrientation,
        handlePrintMasterlist,
        schematicOptions,
        schematicPreviewUrl,
        isSchematicPreviewLoading,
        schematicPreviewError,
        handleToggleSchematicHighlight,
        handleSelectSchematicOrientation,
        setSchematicOptions,
    };

}

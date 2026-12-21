import { useContext, useEffect, useMemo, useRef, useState } from "react";

import { formatSessionDisplayName } from "../../../shared/session/sessionLabels";
import { getSessionRole, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { useDay } from "../../../app/providers/DayContext";

import { useCurrentTeam } from "../../../app/hooks/useCurrentTeam";

import { useCurrentTerm } from "../../../app/hooks/useCurrentTerm";

import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";

import { getStoredItem } from "../../../lib/storage/browserStorage";

import { extractStartTime } from "../../../lib/time";

import type { ClassRoster } from "../../../types/app";

import { SLOT_HEIGHT_REM, SLOT_MINUTES } from "../../../shared/schedule/constants";

import { buildCourses } from "../Schematic/utils/courses";

import { buildTimeLabels } from "../../../shared/schedule/time";

import { useSchematicBoard } from "../Schematic/hooks/useSchematicBoard";

import {
    applyMatchedRequestCounts,
    attemptAutoAssignFullTimeRequests,
    buildAutoAssignedFullTimeRequestEntries,
    buildColumnsForDay,
    createEmptyInstructorDayAssignments,
    createRequestId,
    getInstructorPeriodsForDay,
    parseFullTimeRequestCsv,
    sortDayKeys,
    syncFullTimeRostersWithRequests,
} from "./fullTimePlanning";

import {
    getFullTimeRostersStorageKey,
    loadFullTimeInstructorAssignments,
    loadFullTimeRequestEntries,
    saveFullTimeInstructorAssignments,
    saveFullTimeRequestEntries,
    saveStoredFullTimeRosters,
    type StoredFullTimeRosters,
} from "./fullTimeStorage";

import { useCustomRosters } from "./hooks/useCustomRosters";

import { useRosterData } from "./hooks/useRosterData";

import { useRosterEdits } from "./hooks/useRosterEdits";

import { useRosterFilters } from "./hooks/useRosterFilters";

import { useRosterPrint } from "./hooks/useRosterPrint";

import { buildCustomRosterGroups, getEmptyMessage } from "./utils";

import type {
    EnrolmentReviewBannerItem,
    FullTimeInstructorAssignments,
    FullTimeInstructorPeriod,
    FullTimeRequestEntry,
    RosterListItem,
    V2RosterStudent,
} from "./types";

import { useAuth } from "../../../app/providers/AuthContext";

import { useCurrentSession } from "../../../app/hooks/useCurrentSession";

import { importSchedules, matchImportBlocks } from "../../../shared/csv/importSelection";
import { prepareSessionImport } from "../../../shared/csv/sessionImport";
import { fetchCsvAnalyze, rosterEditsV2Api, sessionsApi, type SwimmingSessionDetail } from "../../../lib/serverApi";

import { showAppNotice } from "../../../lib/browser/appNotice";

import { trackMatchedSessionRosters } from "../../../lib/api/rosters/rosterPrintUpdates";

import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";

import {
    parseRosterCsvLocal,
    validateRosterReplacement,
    normalizeEventId,
} from "../../../shared/csv/csvUtils";

import { convertClassRosterToItem, emptyFullTimeRequestDraft, type FullTimeRequestDraft } from "./fullTimeRosterItems";

import type { HandoffPayload } from "./HandoffPanel";

import {
    loadRostersFromWorkspace,
    applyV2LevelEditsToStudents,
    commitCsvImport,
} from "./v2RosterSync";

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

// Only the selected sessions need details. Overlap independent reads while
// keeping validation, prompts, live key checks and writes in selection order.
async function readSelectedSessions(selected: { id: string }[], signal: AbortSignal, isCurrent: () => boolean) {
    const details: SwimmingSessionDetail[] = [];
    let next = 0;
    async function read() {
        while (next < selected.length && isCurrent()) {
            const index = next++;
            details[index] = await sessionsApi.current(selected[index].id, signal);
        }
    }
    await Promise.all(Array.from({ length: Math.min(4, selected.length) }, read));
    return details;
}

export function useRostersLogic() {
    const { selectedDay } = useDay();
    const auth = useOptionalAuth();
    const accountType = auth?.accountType ?? null;
    const isGuest = auth?.isGuest ?? true;
    const user = auth?.user ?? null;
    const useNewSchema = auth?.capabilities !== undefined;
    const workspace = usePrivateWorkspace();
    const { access, sessionId, session, detail: current, loading } = useCurrentSession({ include: "rosters" });
    const navigation = useContext(NavigationSessionContext);
    // The verified session route uses its private classes even for staff who
    // also manage teams. Outside that route, keep the team planning workflow.
    const supervisingSession = useNewSchema && !isGuest && !navigation.loading &&
        navigation.session?.role === "Supervisor" && !!sessionId && navigation.session.id === sessionId;
    // A former supervisor can still receive a successful detail as an
    // instructor. That does not authorize the supervisor's roster view.
    const now = useSessionAccessTime(current ? [current.access] : undefined);
    const detail = supervisingSession && current &&
        getSessionRole({ ...current.session, ...current.access, access: current.access.mode }, now) !== "Supervisor"
        ? null : current;
    const isFullTimeView = !supervisingSession && (
        accountType === "full_time" ||
        (useNewSchema && managesSwimming(auth?.capabilities))
    );
    const { currentTeam, currentTeamId } = useCurrentTeam(!useNewSchema || isFullTimeView);
    const { currentTerm } = useCurrentTerm();
    const fullTimeTermKey = currentTerm?.key ?? "no-term";
    const identity = user?.id ?? auth?.capabilities?.accountId;
    const legacyTerm = useNewSchema ? null : fullTimeTermKey;
    const importTerm = isFullTimeView ? fullTimeTermKey : null;
    const locked = workspace.isLocked || (supervisingSession && detail === null);
    const scope = { teamId: currentTeamId, sessionId, locked, identity, importTerm, isFullTimeView };
    const scopeRef = useRef({ ...scope, epoch: 0 });
    const previous = scopeRef.current;
    if (previous.teamId !== currentTeamId || previous.sessionId !== sessionId ||
        previous.locked !== locked || previous.identity !== identity ||
        previous.importTerm !== importTerm || previous.isFullTimeView !== isFullTimeView) {
        scopeRef.current = { ...scope, epoch: previous.epoch + 1 };
    }
    const scopeIsCurrent = (epoch: number) => scopeRef.current.epoch === epoch && !scopeRef.current.locked;
    const activeUpload = useRef<AbortController | null>(null);
    useEffect(() => () => activeUpload.current?.abort(),
        [currentTeamId, sessionId, locked, identity, importTerm, isFullTimeView]);

    const [activeTab, setActiveTab] = useState<"default" | "custom">("default");
    const [showHandoffPanel, setShowHandoffPanel] = useState(false);
    const [localUploadBusy, setLocalUploadBusy] = useState(false);
    const [fullTimeDayFilter, setFullTimeDayFilter] = useState("");
    const [fullTimeLevelFilter, setFullTimeLevelFilter] = useState("");
    const [fullTimeSearchQuery, setFullTimeSearchQuery] = useState("");
    const [fullTimeViewTab, setFullTimeViewTab] = useState<
        "rosters" | "schematic" | "instructors" | "requests"
    >("rosters");
    const [fullTimeRosterFileName, setFullTimeRosterFileName] = useState("");
    const [fullTimeRosterClasses, setFullTimeRosterClasses] = useState<
        ClassRoster[]
    >([]);
    const [fullTimeInstructorAssignments, setFullTimeInstructorAssignments] =
        useState<FullTimeInstructorAssignments>({});
    const [fullTimeRequestEntries, setFullTimeRequestEntries] = useState<
        FullTimeRequestEntry[]
    >([]);
    const [fullTimeRequestDraft, setFullTimeRequestDraft] = useState<
        FullTimeRequestDraft
    >(emptyFullTimeRequestDraft);
    useEffect(() => {
        const unsubscribe = workspace.onClear(() => {
            activeUpload.current?.abort();
            scopeRef.current.epoch += 1;
            setFullTimeRequestDraft(emptyFullTimeRequestDraft);
            setFullTimeRequestEntries([]);
        });
        return () => { activeUpload.current?.abort(); scopeRef.current.epoch += 1; unsubscribe(); };
    }, [workspace.onClear, workspace.workspace]);
    const [fullTimeUploadError, setFullTimeUploadError] = useState("");
    const [fullTimeUploading, setFullTimeUploading] = useState(false);
    const [fullTimeReviewItems, setFullTimeReviewItems] = useState<EnrolmentReviewBannerItem[]>([]);
    const fullTimeUploadInputRef = useRef<HTMLInputElement | null>(null);
    const {
        verified,
        openingFailed,
        students,
        setStudents,
        rosters,
        instructorOptions,
        reviewItems,
        setReviewItems,
        serverClasses,
        metadataSessionId,
        v2Instructors,
        v2Access,
    } = useRosterData(
        selectedDay ?? "",
        sessionId ?? undefined,
        isGuest,
        detail,
    );
    const { customRosters, saveCustomRosters, updateCustomRosterLevel } =
        useCustomRosters(
            selectedDay ?? "",
            students,
            sessionId ?? undefined,
            undefined,
            useNewSchema ? {
                instructors: v2Instructors,
                // null waits for session verification, undefined is a bare
                // detail from a server without the additional projection.
                groups: workspace.isLocked || detail === null || (detail && detail.session.id !== sessionId)
                    ? null : detail?.groups,
            } : undefined,
        );
    const customRosterGroups = useMemo(() => {
        const rosterByCode = new Map(
            rosters.map((roster) => [roster.code, roster]),
        );
        const studentsById = new Map(
            students.map((student) => [student.id, student]),
        );
        return buildCustomRosterGroups(
            customRosters,
            rosterByCode,
            studentsById,
        );
    }, [customRosters, rosters, students]);
    const rosterItems = useMemo<RosterListItem[]>(
        () => [
            ...rosters.map((roster) => ({ roster, isCustom: false })),
            ...customRosterGroups.map((roster) => ({ roster, isCustom: true })),
        ],
        [rosters, customRosterGroups],
    );
    const sortedRosterItems = useMemo(() => {
        return [...rosterItems].sort((a, b) => {
            const timeA = extractStartTime(a.roster.time);
            const timeB = extractStartTime(b.roster.time);
            if (timeA !== timeB) {
                return timeA.localeCompare(timeB);
            }
            return a.roster.serviceName.localeCompare(
                b.roster.serviceName,
                "en",
                {
                    sensitivity: "base",
                },
            );
        });
    }, [rosterItems]);
    const levelOptions = useMemo(() => {
        const levels = new Set<string>();
        rosterItems.forEach((item) => {
            if (item.roster.serviceName) {
                levels.add(item.roster.serviceName);
            }
        });
        return Array.from(levels).sort((a, b) =>
            a.localeCompare(b, "en", { sensitivity: "base" })
        );
    }, [rosterItems]);
    const {
        instructorFilter,
        setInstructorFilter,
        levelFilter,
        setLevelFilter,
        searchQuery,
        setSearchQuery,
        filteredRosters,
    } = useRosterFilters(sortedRosterItems);
    const effectiveAccessMode = useNewSchema
        ? (v2Access?.mode ?? (access.mode as string))
        : access.mode;
    const canEditRosters = useNewSchema
        ? verified && Boolean(
            isGuest ||
                effectiveAccessMode === "responsible" ||
                effectiveAccessMode === "oversight" ||
                effectiveAccessMode === "owner" ||
                (effectiveAccessMode === "covering" &&
                    (v2Access
                        ? Boolean(v2Access.supervisorWindowEnd)
                        : Boolean(
                            access.allowRosterEdits ||
                                auth?.workflowCapabilities?.supervisor,
                        ))) ||
                (effectiveAccessMode !== "linked" &&
                    effectiveAccessMode !== "covering" &&
                    access.allowRosterEdits),
        )
        : isGuest || access.mode === "owner" || Boolean(access.allowRosterEdits);
    const {
        handleClassLevelChange,
        handleSetAllToLevel,
        handleStudentLevelChange,
        saveStates,
        retrySave,
    } = useRosterEdits({
        selectedDay: selectedDay ?? "",
        students,
        setStudents,
        sessionId: sessionId ?? undefined,
        currentUserId: user?.id,
        canEdit: canEditRosters,
    });
    const {
        blockedPrintJob,
        clearBlockedPrintJob,
        handlePrintRoster,
        retryBlockedPrint,
    } = useRosterPrint(session);
    const emptyMessage = getEmptyMessage(students.length);

    // Local imports are held only in this tab and cleared on scope changes.
    const fullTimeSessionRef = useRef(sessionId);
    useEffect(() => {
        setFullTimeReviewItems([]);
        const sessionChanged = fullTimeSessionRef.current !== sessionId;
        fullTimeSessionRef.current = sessionId;
        if (sessionChanged && useNewSchema) workspace.setLocalTeamRoster(null);
        if (!isFullTimeView || !currentTeamId || (useNewSchema && workspace.isLocked)) {
            setFullTimeRosterClasses([]);
            setFullTimeRosterFileName("");
            setFullTimeInstructorAssignments({});
            setFullTimeRequestEntries([]);
            return;
        }
        if (useNewSchema) {
            if (workspace.localTeamRoster && (workspace.localTeamRoster.teamId !== currentTeamId || workspace.localTeamRoster.sessionId !== (sessionId ?? ""))) workspace.setLocalTeamRoster(null);
            setFullTimeRosterClasses(!sessionChanged && workspace.localTeamRoster?.teamId === currentTeamId && workspace.localTeamRoster.sessionId === (sessionId ?? "") ? workspace.localTeamRoster.classes : []);
            setFullTimeRosterFileName("");
            setFullTimeInstructorAssignments({});
            return;
        }
        try {
            const stored = getStoredItem(
                getFullTimeRostersStorageKey(currentTeamId),
            );
            if (!stored) {
                setFullTimeRosterClasses([]);
                setFullTimeRosterFileName("");
                return;
            }
            const parsed = JSON.parse(stored) as StoredFullTimeRosters;
            const classes = parsed.classes ?? [];
            setFullTimeRosterClasses(classes);
            setFullTimeRosterFileName(parsed.fileName ?? "");
        } catch (error) {
            console.error("Failed to load stored full-time rosters", error);
            setFullTimeRosterClasses([]);
            setFullTimeRosterFileName("");
        }
    }, [currentTeamId, sessionId, isFullTimeView, useNewSchema, workspace.isLocked]);

    useEffect(() => {
        setFullTimeRequestDraft(emptyFullTimeRequestDraft);
        if (useNewSchema) setFullTimeRequestEntries([]);
    }, [currentTeamId, sessionId, isFullTimeView, useNewSchema, workspace.isLocked, identity, workspace.workspace, legacyTerm]);

    useEffect(() => {
        if (!isFullTimeView || !currentTeamId || useNewSchema) return;
        setFullTimeInstructorAssignments(loadFullTimeInstructorAssignments(currentTeamId, fullTimeTermKey));
        setFullTimeRequestEntries(loadFullTimeRequestEntries(currentTeamId, fullTimeTermKey));
    }, [currentTeamId, fullTimeTermKey, isFullTimeView, useNewSchema, identity]);

    const fullTimeRosterItems = useMemo(
        () => fullTimeRosterClasses.map(convertClassRosterToItem),
        [fullTimeRosterClasses],
    );

    const fullTimeRosterDayOptions = useMemo(() => {
        return Array.from(new Set(fullTimeRosterItems.map((item) => item.day)))
            .sort((left, right) => {
                const order = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
                return order.indexOf(left) - order.indexOf(right);
            });
    }, [fullTimeRosterItems]);

    const fullTimeRosterLevelOptions = useMemo(() => {
        const levels = new Set<string>();
        fullTimeRosterItems.forEach((item) => {
            if (item.roster.serviceName) {
                levels.add(item.roster.serviceName);
            }
        });
        return Array.from(levels).sort((left, right) =>
            left.localeCompare(right, "en", { sensitivity: "base" })
        );
    }, [fullTimeRosterItems]);

    useEffect(() => {
        if (
            !fullTimeDayFilter ||
            fullTimeRosterDayOptions.includes(fullTimeDayFilter)
        ) {
            return;
        }
        setFullTimeDayFilter("");
    }, [fullTimeDayFilter, fullTimeRosterDayOptions]);

    const filteredFullTimeRosters = useMemo(() => {
        const normalizedQuery = fullTimeSearchQuery.trim().toLowerCase();
        return fullTimeRosterItems.filter((item) => {
            if (fullTimeDayFilter && item.day !== fullTimeDayFilter) {
                return false;
            }
            if (
                fullTimeLevelFilter &&
                item.roster.serviceName !== fullTimeLevelFilter
            ) {
                return false;
            }
            if (!normalizedQuery) {
                return true;
            }
            if (item.roster.code.toLowerCase().includes(normalizedQuery)) {
                return true;
            }
            return item.roster.students.some((student) =>
                student.name.toLowerCase().includes(normalizedQuery) ||
                student.phone.toLowerCase().includes(normalizedQuery)
            );
        });
    }, [
        fullTimeDayFilter,
        fullTimeLevelFilter,
        fullTimeRosterItems,
        fullTimeSearchQuery,
    ]);

    const fullTimeInstructorDayKeys = useMemo(
        () => sortDayKeys(fullTimeRosterDayOptions),
        [fullTimeRosterDayOptions],
    );

    const fullTimeInstructorPeriodsByDay = useMemo(
        () =>
            Object.fromEntries(
                fullTimeInstructorDayKeys.map((day) => [
                    day,
                    getInstructorPeriodsForDay(
                        buildColumnsForDay(fullTimeRosterClasses, day),
                    ),
                ]),
            ) as Record<string, ReturnType<typeof getInstructorPeriodsForDay>>,
        [fullTimeInstructorDayKeys, fullTimeRosterClasses],
    );

    const fullTimeSchematicDay = fullTimeDayFilter ||
        fullTimeRosterDayOptions[0] || "";
    const fullTimeSchematicStudents = useMemo(() => {
        return fullTimeRosterClasses
            .filter((roster) => roster.day === fullTimeSchematicDay)
            .flatMap((roster) =>
                roster.students.map((student, index) => ({
                    id: `${roster.code}-${roster.day}-${index}-${student.name}`
                        .replace(
                            /\s+/g,
                            "-",
                        ),
                    service_name: roster.serviceName,
                    code: roster.code,
                    day: roster.day,
                    time: roster.time,
                    location: roster.location,
                    schedule: roster.schedule,
                    name: student.name,
                    phone: student.phone,
                    instructor: student.instructor || roster.instructor,
                    level: student.level || roster.serviceName,
                    waitlist: Boolean(student.waitlist),
                }))
            );
    }, [fullTimeRosterClasses, fullTimeSchematicDay]);

    const fullTimeSchematicCourses = useMemo(() => {
        const instructorByCode = new Map<string, string>();
        fullTimeRosterClasses
            .filter((roster) => roster.day === fullTimeSchematicDay)
            .forEach((roster) => {
                const instructor = roster.instructor.trim();
                if (instructor) {
                    instructorByCode.set(roster.code, instructor);
                }
            });
        return buildCourses(fullTimeSchematicStudents, instructorByCode);
    }, [
        fullTimeRosterClasses,
        fullTimeSchematicDay,
        fullTimeSchematicStudents,
    ]);
    const fullTimeInstructorOptions = useMemo(() => {
        const names = new Set<string>();
        fullTimeRosterClasses
            .filter((roster) => roster.day === fullTimeSchematicDay)
            .forEach((roster) => {
                const instructor = roster.instructor.trim();
                if (instructor) {
                    names.add(instructor);
                }
            });
        return Array.from(names).sort((left, right) =>
            left.localeCompare(right, "en", { sensitivity: "base" })
        );
    }, [fullTimeRosterClasses, fullTimeSchematicDay]);
    const {
        columns: fullTimeColumns,
        instructors: fullTimeInstructors,
        lockedInstructors: fullTimeLockedInstructors,
        selectedCourseCodes: fullTimeSelectedCourseCodes,
        toggleCourseSelection: toggleFullTimeCourseSelection,
        handleDragStart: handleFullTimeDragStart,
        handleDrop: handleFullTimeDrop,
        handleDropOnCourse: handleFullTimeDropOnCourse,
        addTemporaryColumn: addFullTimeTemporaryColumn,
        removeEmptyColumn: removeFullTimeEmptyColumn,
        setInstructorAt: setFullTimeInstructorAt,
    } = useSchematicBoard({
        courses: fullTimeSchematicCourses,
        storedLayout: null,
        allowStoredEmptyColumns: false,
    });

    const fullTimeSchematicStartMinutes = useMemo(() => {
        if (fullTimeSchematicCourses.length === 0) {
            return 0;
        }
        const earliest = Math.min(
            ...fullTimeSchematicCourses.map((course) => course.startMinutes),
        );
        return earliest - (earliest % SLOT_MINUTES);
    }, [fullTimeSchematicCourses]);

    const fullTimeSchematicTimeLabels = useMemo(() => {
        if (fullTimeSchematicCourses.length === 0) {
            return [];
        }
        const earliest = fullTimeSchematicCourses[0]?.startTime ?? "";
        const latest = fullTimeSchematicCourses.reduce((current, course) => {
            return course.endTime > current ? course.endTime : current;
        }, "00:00");
        return buildTimeLabels(earliest, latest);
    }, [fullTimeSchematicCourses]);

    const fullTimeSchematicHeight = Math.max(
        fullTimeSchematicTimeLabels.length * SLOT_HEIGHT_REM,
        SLOT_HEIGHT_REM,
    );

    const selectedFullTimeCourse = useMemo(() => {
        if (fullTimeSelectedCourseCodes.length !== 1) {
            return null;
        }
        const selectedCode = fullTimeSelectedCourseCodes[0];
        return fullTimeColumns
            .flat()
            .find((course) => course.code === selectedCode) ?? null;
    }, [fullTimeColumns, fullTimeSelectedCourseCodes]);

    const selectedFullTimeCourseRequests = useMemo(() => {
        if (!selectedFullTimeCourse) {
            return [];
        }
        return fullTimeRequestEntries.filter((entry) => {
            return entry.matchedDay === fullTimeSchematicDay &&
                entry.matchedCode === selectedFullTimeCourse.code;
        });
    }, [fullTimeRequestEntries, fullTimeSchematicDay, selectedFullTimeCourse]);

    // Cancel superseded reads. An in-flight write is allowed to settle, and
    // the operation guard stops it from advancing to the next import step.
    const startRosterUpload = () => {
        activeUpload.current?.abort();
        const controller = new AbortController();
        activeUpload.current = controller;
        const epoch = scopeRef.current.epoch;
        return {
            signal: controller.signal,
            isCurrent: () => !controller.signal.aborted && scopeIsCurrent(epoch),
            finish() {
                controller.abort();
                if (activeUpload.current !== controller) return;
                activeUpload.current = null;
                setFullTimeUploading(false);
                setLocalUploadBusy(false);
            },
        };
    };

    const handleFullTimeRosterUpload = async (file: File | null) => {
        if (!file || !currentTeamId) {
            return;
        }
        setFullTimeUploadError("");
        setFullTimeUploading(true);
        const { signal, isCurrent, finish } = startRosterUpload();
        try {
            if (!isCurrent()) throw new Error("The session or account changed. Start the import again.");
            if (useNewSchema) {
                const text = await file.text();
                if (!isCurrent()) return;
                const parsed = parseRosterCsvLocal(text);
                const { sessions, centres } = await importSchedules(parsed.candidates, isCurrent, signal);
                const managed = sessions.filter(row => (row.access === "responsible" || row.access === "oversight") &&
                    (!currentTerm || (row.season?.trim().toLowerCase() === currentTerm.season.trim().toLowerCase() && row.year === currentTerm.year)));
                const candidates = matchImportBlocks(parsed.candidates, managed, centres);
                const bySession = new Map<string, typeof candidates>();
                for (const candidate of candidates) {
                    const id = candidate.matchedSession?.id;
                    if (!id) continue;
                    const group = bySession.get(id) ?? [];
                    group.push(candidate);
                    bySession.set(id, group);
                }
                const accepted: ClassRoster[] = [];
                const reviews: EnrolmentReviewBannerItem[] = [];
                const selected = [];
                for (const [id, group] of bySession) {
                    if (!isCurrent()) return;
                    if (!window.confirm(`Import the matched roster for ${group[0].matchedSession?.label ?? "this session"}?`)) continue;
                    const metadata = managed.find((item) => item.id === id);
                    const rosters = group.flatMap((candidate) => parsed.rostersByCandidateKey[candidate.sessionKey] ?? []);
                    if (!rosters.length || !metadata) throw new Error("Reopen the latest CSV to reload this session.");
                    validateRosterReplacement(rosters);
                    selected.push({ id, rosters, metadata, group });
                }
                const details = await readSelectedSessions(selected, signal, isCurrent);
                const imports = [];
                for (const [index, { id, rosters, metadata, group }] of selected.entries()) {
                    if (!isCurrent()) return;
                    const prepared = await prepareSessionImport(id, rosters, isCurrent, {
                        blocks: group, centres, snapshot: metadata, verifiedDetail: details[index], signal,
                        canSupervise: auth?.workflowCapabilities?.supervisor,
                        canTeach: auth?.workflowCapabilities?.instructor,
                    });
                    imports.push({ prepared, metadata, label: group[0].matchedSession?.label });
                }
                for (const { prepared, metadata } of imports) {
                    prepared.check();
                    if (prepared.shared && metadata.classes?.length) {
                        await workspace.prepareSessionRosterKey(prepared.sessionId);
                        prepared.check();
                    }
                }
                const completed: string[] = [];
                for (const { prepared, label } of imports) {
                    if (!isCurrent()) return;
                    try {
                        const registration = await commitCsvImport(prepared, workspace);
                        if (!isCurrent()) return;
                        accepted.push(...prepared.rosters);
                        reviews.push(...registration.reviewItems);
                        completed.push(label || prepared.sessionId);
                    } catch (error) {
                        if (!isCurrent()) return;
                        workspace.setLocalTeamRoster(null);
                        setFullTimeRosterClasses([]);
                        setFullTimeReviewItems([]);
                        const message = error instanceof Error ? error.message : "Upload the latest complete CSV again.";
                        setFullTimeUploadError((completed.length ? "Already saved " + completed.join(", ") + ". " : "") +
                            "Could not finish " + (label || prepared.sessionId) + ". " + message);
                        return;
                    }
                }
                if (!isCurrent()) return;
                if (!accepted.length) {
                    setFullTimeUploadError("No authorized matched sessions were selected.");
                    return;
                }
                const classes = accepted.map((roster) => ({ ...roster, instructor: "", students: roster.students.map((student) => ({ ...student, instructor: "" })) }));
                setFullTimeReviewItems(reviews);
                setFullTimeRosterClasses(classes);
                setFullTimeRosterFileName(file.name);
                workspace.setLocalTeamRoster({ teamId: currentTeamId, sessionId: sessionId ?? "", classes });
                showAppNotice("Selected rosters loaded for this tab and saved under their authorized sessions.", "success");
                setFullTimeDayFilter("");
                setFullTimeLevelFilter("");
                setFullTimeSearchQuery("");
                return;
            }

            const analyzed = await fetchCsvAnalyze(
                file,
                currentTerm
                    ? {
                        teamId: currentTeamId,
                        termSeason: currentTerm.season,
                        termYear: currentTerm.year,
                    }
                    : {
                        teamId: currentTeamId,
                    },
            );
            if (!isCurrent()) return;
            const classes = (analyzed.rosters ?? []).map((roster) => ({
                ...roster,
                instructor: "",
                students: roster.students.map((student) => ({
                    ...student,
                    instructor: "",
                })),
            }));
            await trackMatchedSessionRosters(
                analyzed.candidates ?? [],
                analyzed.rostersByCandidateKey ?? {},
            );
            if (!isCurrent()) return;
            setFullTimeRosterClasses(classes);
            setFullTimeRosterFileName(file.name);
            saveStoredFullTimeRosters(currentTeamId, file.name, classes);
            setFullTimeDayFilter("");
            setFullTimeLevelFilter("");
            setFullTimeSearchQuery("");
        } catch (error) {
            if (!isCurrent()) return;
            setFullTimeUploadError(
                error instanceof Error
                    ? error.message
                    : "Failed to process roster CSV.",
            );
        } finally {
            finish();
        }
    };

    const handleLocalRosterUpload = async (file: File | null) => {
        if (!file || !sessionId || !useNewSchema || !verified || metadataSessionId !== sessionId || locked) {
            return;
        }
        setLocalUploadBusy(true);
        const { signal, isCurrent, finish } = startRosterUpload();
        try {
            if (!isCurrent()) return;
            const text = await file.text();
            if (!isCurrent()) return;
            const parsed = parseRosterCsvLocal(text, {
                fallbackDay: selectedDay ?? undefined,
            });
            const classCodes = new Set(serverClasses.map(cls => normalizeEventId(cls.code)));
            const candidates = parsed.candidates.filter(c => c.courseCodes.some(code => classCodes.has(normalizeEventId(code))));
            if (!candidates.length) throw new Error("No classes in this file match the current session.");
            const { sessions: schedules, centres } = await importSchedules(candidates, isCurrent, signal);
            const snapshot = schedules.find(s => s.id === sessionId);
            if (!snapshot) throw new Error("Check your access to the selected session and try again.");
            const blocks = matchImportBlocks(candidates, schedules, centres)
                .filter(c => c.matchedSession?.id === sessionId);
            if (blocks.length > 1) throw new Error("Multiple CSV blocks match this session. Upload a single block.");
            if (!blocks.length) {
                showAppNotice("No classes in this file match the current session.", "error");
                return;
            }
            const prepared = await prepareSessionImport(
                sessionId, parsed.rostersByCandidateKey[blocks[0].sessionKey], isCurrent,
                { canSupervise: auth?.workflowCapabilities?.supervisor, canTeach: auth?.workflowCapabilities?.instructor,
                    blocks, centres, snapshot, signal },
            );
            const reg = await commitCsvImport(prepared, workspace);
            if (!isCurrent()) return;
            setStudents(reg.students);
            setReviewItems(reg.reviewItems);
            showAppNotice(
                `Loaded ${reg.students.length} swimmers locally into your private workspace.`,
                "success",
            );
        } catch (error) {
            if (!isCurrent()) return;
            showAppNotice(
                error instanceof Error
                    ? error.message
                    : "Failed to import roster CSV.",
                "error",
            );
        } finally {
            finish();
        }
    };

    const handleHandoffClaimed = (payload: HandoffPayload) => {
        const epoch = scopeRef.current.epoch;
        if (!scopeIsCurrent(epoch) || payload.session_id !== scopeRef.current.sessionId) return;
        void Promise.all([
            loadRostersFromWorkspace({ sessionId: payload.session_id, workspace }),
            rosterEditsV2Api.list(payload.session_id),
        ]).then(([roster, edits]) => {
            if (scopeIsCurrent(epoch) && payload.session_id === scopeRef.current.sessionId) {
                setStudents(applyV2LevelEditsToStudents(roster?.students ?? [], edits.classes ?? [], edits.enrolments ?? []));
                setReviewItems(roster?.reviewItems ?? []);
            }
        }).catch(() => {
            if (scopeIsCurrent(epoch)) showAppNotice("Could not reload the claimed roster.", "error");
        });
    };

    const dismissReviewItem = (matchKey: string) => {
        setReviewItems((current) =>
            current.filter((item) => item.matchKey !== matchKey)
        );
        setFullTimeReviewItems((current) =>
            current.filter((item) => item.matchKey !== matchKey)
        );
    };

    const saveFtRequests = (next: FullTimeRequestEntry[]) => {
        if (!currentTeamId) return;
        if (!useNewSchema) {
            saveFullTimeRequestEntries(currentTeamId, fullTimeTermKey, next);
        }
    };

    const saveFtRosters = (next: ClassRoster[]) => {
        if (!currentTeamId) return;
        if (useNewSchema) {
            workspace.setLocalTeamRoster({ teamId: currentTeamId, sessionId: sessionId ?? "", classes: next });
        } else {
            saveStoredFullTimeRosters(
                currentTeamId,
                fullTimeRosterFileName,
                next,
            );
        }
    };

    const saveFtInstructors = (next: FullTimeInstructorAssignments) => {
        if (!currentTeamId) return;
        if (!useNewSchema) {
            saveFullTimeInstructorAssignments(
                currentTeamId,
                fullTimeTermKey,
                next,
            );
        }
    };

    const handleFullTimeInstructorChange = (
        day: string,
        code: string,
        value: string,
    ) => {
        if (!currentTeamId) {
            return;
        }
        const normalizedValue = value;
        {
            const next = fullTimeRosterClasses.map((roster) => {
                if (roster.day !== day || roster.code !== code) {
                    return roster;
                }
                return {
                    ...roster,
                    instructor: normalizedValue,
                    students: roster.students.map((student) => ({
                        ...student,
                        instructor: normalizedValue,
                    })),
                };
            });
            setFullTimeRosterClasses(next);
            saveFtRosters(next);
        }
    };

    const handleClearFullTimeRosterAssignments = () => {
        if (!currentTeamId || fullTimeRosterClasses.length === 0) {
            return;
        }
        if (
            !window.confirm(
                "Clear all instructor assignments from the uploaded full-time rosters?",
            )
        ) {
            return;
        }
        {
            const next = fullTimeRosterClasses.map((roster) => ({
                ...roster,
                instructor: "",
                students: roster.students.map((student) => ({
                    ...student,
                    instructor: "",
                })),
            }));
            setFullTimeRosterClasses(next);
            saveFtRosters(next);
        }
    };

    const updateFullTimeInstructorAssignments = (
        day: string,
        period: FullTimeInstructorPeriod,
        updater: (current: string[]) => string[],
    ) => {
        if (!currentTeamId) {
            return;
        }
        setFullTimeInstructorAssignments((current) => {
            const currentDayAssignments = current[day] ??
                createEmptyInstructorDayAssignments();
            const nextDayAssignments = {
                ...currentDayAssignments,
                [period]: updater(currentDayAssignments[period]),
            };
            const next = {
                ...current,
                [day]: nextDayAssignments,
            };
            saveFtInstructors(next);
            return next;
        });
    };

    const handleFullTimeInstructorAssignmentChange = (
        day: string,
        period: FullTimeInstructorPeriod,
        index: number,
        value: string,
    ) => {
        updateFullTimeInstructorAssignments(day, period, (current) => {
            const next = [...current];
            next[index] = value;
            return next;
        });
    };

    const handleAddFullTimeInstructorAssignment = (
        day: string,
        period: FullTimeInstructorPeriod,
    ) => {
        updateFullTimeInstructorAssignments(
            day,
            period,
            (current) => [...current, ""],
        );
    };

    const handleRemoveFullTimeInstructorAssignment = (
        day: string,
        period: FullTimeInstructorPeriod,
        index: number,
    ) => {
        updateFullTimeInstructorAssignments(day, period, (current) => {
            if (current.length <= 1) {
                return [""];
            }
            return current.filter((_, itemIndex) => itemIndex !== index);
        });
    };

    const handleFullTimeRequestDraftChange = <
        K extends keyof FullTimeRequestDraft,
    >(
        field: K,
        value: FullTimeRequestDraft[K],
    ) => {
        setFullTimeRequestDraft((current) => ({ ...current, [field]: value }));
    };

    const handleAddFullTimeRequest = () => {
        if (!currentTeamId) {
            return;
        }
        const firstName = fullTimeRequestDraft.firstName.trim();
        const lastName = fullTimeRequestDraft.lastName.trim();
        const phone = fullTimeRequestDraft.phone.trim();
        const instructor = fullTimeRequestDraft.instructor.trim();
        if (!firstName || !lastName || !phone || !instructor) {
            showAppNotice(
                "Enter first name, last name, phone number, and requested instructor.",
                "error",
            );
            return;
        }
        const entry: FullTimeRequestEntry = {
            id: createRequestId(),
            firstName,
            lastName,
            phone,
            instructor,
            accommodated: false,
            reason: "",
            reasonNote: "",
            matchedDay: "",
            matchedCode: "",
            matchedServiceName: "",
            matchedTime: "",
            matchedBy: "",
            matchedRequestCount: 0,
            requiresManualReview: false,
            manualReviewNote: "",
        };
        setFullTimeRequestEntries((current) => {
            const next = [...current, entry];
            saveFtRequests(next);
            return next;
        });
        setFullTimeRequestDraft(emptyFullTimeRequestDraft);
    };

    const handleFullTimeRequestEntryChange = <
        K extends keyof FullTimeRequestEntry,
    >(
        id: string,
        field: K,
        value: FullTimeRequestEntry[K],
    ) => {
        if (!currentTeamId) {
            return;
        }
        setFullTimeRequestEntries((current) => {
            const next = current.map((entry): FullTimeRequestEntry => {
                if (entry.id !== id) {
                    return entry;
                }
                if (field === "accommodated") {
                    const accommodated = Boolean(value);
                    return {
                        ...entry,
                        accommodated,
                        reason: accommodated ? "" : entry.reason,
                        reasonNote: accommodated ? "" : entry.reasonNote,
                    };
                }
                if (field === "reason" && entry.accommodated) {
                    return { ...entry, reason: "", reasonNote: "" };
                }
                if (field === "reason") {
                    const reason = value as FullTimeRequestEntry["reason"];
                    return {
                        ...entry,
                        reason,
                        reasonNote: reason === "other" ? entry.reasonNote : "",
                    };
                }
                return {
                    ...entry,
                    [field]: value,
                };
            });
            saveFtRequests(next);
            return next;
        });
    };

    const handleDeleteFullTimeRequest = (id: string) => {
        if (!currentTeamId) {
            return;
        }
        setFullTimeRequestEntries((current) => {
            const next = current.filter((entry) => entry.id !== id);
            saveFtRequests(next);
            return next;
        });
    };

    const handleImportFullTimeRequests = async (file: File | null) => {
        if (!currentTeamId || !file) {
            return;
        }

        const epoch = scopeRef.current.epoch;
        if (!scopeIsCurrent(epoch)) return;
        try {
            const text = await file.text();
            if (!scopeIsCurrent(epoch)) return;
            const imported = parseFullTimeRequestCsv(text).map(
                (entry) => ({
                    id: createRequestId(),
                    firstName: entry.firstName,
                    lastName: entry.lastName,
                    phone: entry.phone,
                    instructor: entry.instructor,
                    accommodated: false,
                    reason: "",
                    reasonNote: "",
                    matchedDay: "",
                    matchedCode: "",
                    matchedServiceName: "",
                    matchedTime: "",
                    matchedBy: "",
                    matchedRequestCount: 0,
                    requiresManualReview: false,
                    manualReviewNote: "",
                } satisfies FullTimeRequestEntry),
            );

            if (imported.length === 0) {
                showAppNotice(
                    "The CSV did not contain any request rows to import.",
                    "error",
                );
                return;
            }

            setFullTimeRequestEntries((current) => {
                if (!scopeIsCurrent(epoch)) return current;
                const next = [...current, ...imported];
                saveFtRequests(next);
                return next;
            });
        } catch (error) {
            if (!scopeIsCurrent(epoch)) return;
            showAppNotice(
                error instanceof Error
                    ? error.message
                    : "Failed to import the requests CSV.",
                "error",
            );
        }
    };

    const handleAutoAssignFullTimeRequests = () => {
        if (!currentTeamId) {
            return;
        }
        const next = attemptAutoAssignFullTimeRequests(
            fullTimeRequestEntries,
            fullTimeRosterClasses,
        );
        setFullTimeRequestEntries(next.entries);
        setFullTimeRosterClasses(next.rosters);
        saveFtRequests(next.entries);
        saveFtRosters(next.rosters);
    };

    const handleReattemptFullTimeRequestAssignment = (id: string) => {
        if (!currentTeamId) {
            return;
        }

        const targetEntry = fullTimeRequestEntries.find((entry) =>
            entry.id === id
        );
        if (!targetEntry) {
            return;
        }

        const [updatedEntry] = buildAutoAssignedFullTimeRequestEntries([
            targetEntry,
        ], fullTimeRosterClasses);
        if (!updatedEntry) {
            return;
        }

        const nextEntries = applyMatchedRequestCounts(
            fullTimeRequestEntries.map(
                (entry) => (entry.id === id ? updatedEntry : entry),
            ),
        );
        const nextRosters = syncFullTimeRostersWithRequests(
            nextEntries,
            fullTimeRosterClasses,
        );

        setFullTimeRequestEntries(nextEntries);
        setFullTimeRosterClasses(nextRosters);
        saveFtRequests(nextEntries);
        saveFtRosters(nextRosters);
    };

    const handleMarkFullTimeRequestsConflicting = (requestIds: string[]) => {
        if (!currentTeamId || requestIds.length === 0) {
            return;
        }
        setFullTimeRequestEntries((current) => {
            const requestIdSet = new Set(requestIds);
            const next = current.map((entry): FullTimeRequestEntry => {
                if (!requestIdSet.has(entry.id)) {
                    return entry;
                }
                return {
                    ...entry,
                    accommodated: false,
                    reason: "conflicting_request",
                    reasonNote: "",
                };
            });
            saveFtRequests(next);
            return next;
        });
    };

    const handoffClasses = useMemo(() => {
        const byClass = new Map<
            string,
            {
                class_id: string;
                code: string;
                level: string;
                time: string;
                day: string;
                students: Array<{
                    enrolment_id?: string;
                    name: string;
                    level: string;
                    waitlist?: boolean;
                }>;
            }
        >();
        for (const s of students as V2RosterStudent[]) {
            if (!s.class_id) continue;
            const existing = byClass.get(s.class_id) ?? {
                class_id: s.class_id,
                code: s.code,
                level: s.level || s.service_name,
                time: s.time,
                day: s.day,
                students: [],
            };
            existing.students.push({
                enrolment_id: s.enrolment_id,
                name: s.name,
                level: s.level || s.service_name,
                waitlist: s.waitlist,
            });
            byClass.set(s.class_id, existing);
        }
        return Array.from(byClass.values());
    }, [students]);

    if (isFullTimeView) {
        return {
            view: "fullTime" as const,
            useNewSchema,
            workspace,
            enrolmentReviewItems: fullTimeReviewItems,
            dismissReviewItem,
            fullTimeUploadInputRef,
            handleFullTimeRosterUpload,
            fullTimeViewTab,
            setFullTimeViewTab,
            currentTeamId,
            fullTimeRosterFileName,
            currentTerm,
            fullTimeUploadError,
            fullTimeRosterDayOptions,
            levelOptions,
            fullTimeRosterLevelOptions,
            fullTimeDayFilter,
            levelFilter,
            fullTimeLevelFilter,
            searchQuery,
            fullTimeSearchQuery,
            handleClearFullTimeRosterAssignments,
            handleFullTimeInstructorChange,
            setFullTimeDayFilter,
            setFullTimeLevelFilter,
            setFullTimeSearchQuery,
            rosters,
            filteredFullTimeRosters,
            fullTimeInstructorDayKeys,
            fullTimeInstructorPeriodsByDay,
            fullTimeInstructorAssignments,
            handleFullTimeInstructorAssignmentChange,
            handleAddFullTimeInstructorAssignment,
            handleRemoveFullTimeInstructorAssignment,
            fullTimeRequestDraft,
            fullTimeRequestEntries,
            handleFullTimeRequestDraftChange,
            handleAddFullTimeRequest,
            handleImportFullTimeRequests,
            handleAutoAssignFullTimeRequests,
            handleReattemptFullTimeRequestAssignment,
            handleFullTimeRequestEntryChange,
            handleDeleteFullTimeRequest,
            fullTimeSchematicDay,
            fullTimeSchematicCourses,
            selectedFullTimeCourse,
            selectedFullTimeCourseRequests,
            handleMarkFullTimeRequestsConflicting,
            fullTimeColumns,
            fullTimeInstructors,
            fullTimeLockedInstructors,
            fullTimeSelectedCourseCodes,
            fullTimeSchematicTimeLabels,
            fullTimeSchematicHeight,
            fullTimeSchematicStartMinutes,
            instructorOptions,
            fullTimeInstructorOptions,
            currentTeam,
            setFullTimeInstructorAt,
            toggleFullTimeCourseSelection,
            handleFullTimeDrop,
            handleFullTimeDropOnCourse,
            handleFullTimeDragStart,
            addFullTimeTemporaryColumn,
            removeFullTimeEmptyColumn,
            fullTimeUploading,
        };
    }

    return {
        view: "partTime" as const,
        opening: useNewSchema && !isGuest && sessionId && !verified
            ? openingFailed || (!loading && detail === null) ? "unavailable" : "loading"
            : undefined,
        sortedRosterItems,
        canViewContacts: verified && (isGuest || ["owner", "responsible", "oversight"].includes(effectiveAccessMode) ||
            (effectiveAccessMode === "covering" && canEditRosters && Boolean(auth?.workflowCapabilities?.supervisor))),
        sessionLabel: [session?.location, formatSessionDisplayName({
            sessionDay: selectedDay || session?.session_day,
            sessionSeason: session?.session_season,
            sessionYear: session?.session_year,
            startDate: session?.start_date,
            fallback: "Rosters",
        })].filter(Boolean).join(" · "),
        useNewSchema,
        workspace,
        selectedDay: selectedDay ?? "",
        sessionId: sessionId ?? "",
        enrolmentReviewItems: reviewItems,
        dismissReviewItem,
        showHandoffPanel,
        setShowHandoffPanel,
        handoffClasses,
        handleHandoffClaimed,
        handleLocalRosterUpload,
        localUploadBusy,
        localUploadReady: verified && !workspace.isLocked && metadataSessionId === sessionId && Boolean(sessionId),
        activeTab,
        setActiveTab,
        blockedPrintJob,
        retryBlockedPrint,
        clearBlockedPrintJob,
        rosters,
        instructorOptions,
        customRosters,
        handlePrintRoster,
        saveCustomRosters,
        levelOptions,
        instructorFilter,
        levelFilter,
        searchQuery,
        setInstructorFilter,
        setLevelFilter,
        setSearchQuery,
        filteredRosters,
        emptyMessage,
        handleClassLevelChange,
        handleSetAllToLevel,
        updateCustomRosterLevel,
        handleStudentLevelChange,
        canEditRosters,
        saveStates,
        retrySave,
    };
}

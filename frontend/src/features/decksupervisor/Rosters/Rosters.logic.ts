import { useEffect, useMemo, useRef, useState } from "react";

import { useDay } from "../../../app/DayContext";

import { useCurrentTeam } from "../../../app/useCurrentTeam";

import { useCurrentTerm } from "../../../app/useCurrentTerm";

import { usePrivateWorkspace } from "../../../app/PrivateWorkspaceContext";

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

import { useAuth } from "../../../app/AuthContext";

import { useCurrentSession } from "../../../app/useCurrentSession";

import { fetchCsvAnalyze } from "../../../lib/serverApi";

import { sessionMatchApi } from "../../../lib/api/rosters";

import { showAppNotice } from "../../../lib/browser/appNotice";

import { trackMatchedSessionRosters } from "../../../lib/api/rosterPrintUpdates";

import { managesSwimming, SWIMMING } from "../../../state/api/accountCapabilities";

import {
    matchLocalCsvToSessions,
    parseRosterCsvLocal,
    sha256Hex,
} from "../../../shared/csv/csvUtils";

import { convertClassRosterToItem, emptyFullTimeRequestDraft, type FullTimeRequestDraft } from "./fullTimeRosterItems";

import type { HandoffPayload } from "./HandoffPanel";

import {
    handoffClassesToStudents,
    loadRostersFromWorkspace,
    registerRostersInWorkspace,
    type V2StoredRosterPayload,
} from "./v2RosterSync";

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

type FullTimeWorkspaceState = {
    updatedAt: number;
    fileName?: string;
    classes?: ClassRoster[];
    requestEntries?: FullTimeRequestEntry[];
    instructorAssignments?: FullTimeInstructorAssignments;
};

export function useRostersLogic() {
    const { selectedDay } = useDay();
    const auth = useOptionalAuth();
    const accountType = auth?.accountType ?? null;
    const isGuest = auth?.isGuest ?? true;
    const user = auth?.user ?? null;
    const useNewSchema = auth?.capabilities !== undefined;
    const isFullTimeView =
        accountType === "full_time" ||
        (useNewSchema && managesSwimming(auth?.capabilities));
    const workspace = usePrivateWorkspace();
    const { access, sessionId } = useCurrentSession();
    const { currentTeam, currentTeamId } = useCurrentTeam();
    const { currentTerm } = useCurrentTerm();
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
    const [fullTimeUploadError, setFullTimeUploadError] = useState("");
    const [fullTimeUploading, setFullTimeUploading] = useState(false);
    const [fullTimeReviewItems, setFullTimeReviewItems] = useState<EnrolmentReviewBannerItem[]>([]);
    const fullTimeUploadInputRef = useRef<HTMLInputElement | null>(null);
    const fullTimeTermKey = currentTerm?.key ?? "no-term";
    const {
        students,
        setStudents,
        rosters,
        instructorOptions,
        reviewItems,
        setReviewItems,
        serverClasses,
        v2Instructors,
        v2Access,
    } = useRosterData(
        selectedDay ?? "",
        sessionId ?? undefined,
        isGuest,
    );
    const { customRosters, saveCustomRosters, updateCustomRosterLevel } =
        useCustomRosters(
            selectedDay ?? "",
            students,
            sessionId ?? undefined,
            undefined,
            useNewSchema ? { instructors: v2Instructors } : undefined,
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
        ? Boolean(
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
    } = useRosterPrint();
    const emptyMessage = getEmptyMessage(students.length);

    const resolveFullTimeWorkId = async (teamId: string) => {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(teamId)) {
            return teamId;
        }
        return sha256Hex(`full-time:${teamId}`);
    };

    const persistFullTimeToWorkspace = async (
        teamId: string,
        patch: Partial<FullTimeWorkspaceState>,
    ) => {
        if (!useNewSchema || workspace.isLocked) {
            return;
        }
        try {
            const workId = await resolveFullTimeWorkId(teamId);
            const existing = await loadRostersFromWorkspace({
                sessionId: workId,
                workspace,
            }) as (V2StoredRosterPayload & FullTimeWorkspaceState) | null;
            await workspace.putRoster(workId, {
                sessionId: workId,
                updatedAt: Date.now(),
                students: existing?.students ?? [],
                fileName: patch.fileName ?? existing?.fileName ?? fullTimeRosterFileName,
                classes: patch.classes ?? existing?.classes ?? fullTimeRosterClasses,
                requestEntries:
                    patch.requestEntries ?? existing?.requestEntries ?? fullTimeRequestEntries,
                instructorAssignments:
                    patch.instructorAssignments ??
                    existing?.instructorAssignments ??
                    fullTimeInstructorAssignments,
            });
        } catch {
            // PrivateWorkspace persistence error is surfaced via storageFailureWarning.
        }
    };

    // Load full-time rosters: PrivateWorkspace in new-schema mode, fullTimeStorage in legacy mode
    useEffect(() => {
        if (!isFullTimeView || !currentTeamId) {
            setFullTimeRosterClasses([]);
            setFullTimeRosterFileName("");
            return;
        }
        if (useNewSchema) {
            if (workspace.isLocked) {
                setFullTimeRosterClasses([]);
                setFullTimeRosterFileName("");
                return;
            }
            let active = true;
            void resolveFullTimeWorkId(currentTeamId)
                .then((workId) => loadRostersFromWorkspace({ sessionId: workId, workspace }))
                .then((payload) => {
                    if (!active) return;
                    const ft = payload as (V2StoredRosterPayload & FullTimeWorkspaceState) | null;
                    setFullTimeRosterClasses(ft?.classes ?? []);
                    setFullTimeRosterFileName(ft?.fileName ?? "");
                })
                .catch(() => {
                    if (active) {
                        setFullTimeRosterClasses([]);
                        setFullTimeRosterFileName("");
                    }
                });
            return () => {
                active = false;
            };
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
    }, [currentTeamId, isFullTimeView, useNewSchema, workspace.isLocked, workspace.listRosterHandles, workspace.loadRoster]);

    useEffect(() => {
        if (!isFullTimeView || !currentTeamId) {
            setFullTimeInstructorAssignments({});
            setFullTimeRequestEntries([]);
            return;
        }
        if (useNewSchema) {
            if (workspace.isLocked) {
                setFullTimeInstructorAssignments({});
                setFullTimeRequestEntries([]);
                return;
            }
            let active = true;
            void resolveFullTimeWorkId(currentTeamId)
                .then((workId) => loadRostersFromWorkspace({ sessionId: workId, workspace }))
                .then((payload) => {
                    if (!active) return;
                    const ft = payload as (V2StoredRosterPayload & FullTimeWorkspaceState) | null;
                    setFullTimeInstructorAssignments(ft?.instructorAssignments ?? {});
                    setFullTimeRequestEntries(ft?.requestEntries ?? []);
                })
                .catch(() => {
                    if (active) {
                        setFullTimeInstructorAssignments({});
                        setFullTimeRequestEntries([]);
                    }
                });
            return () => {
                active = false;
            };
        }

        setFullTimeInstructorAssignments(
            loadFullTimeInstructorAssignments(currentTeamId, fullTimeTermKey),
        );
        setFullTimeRequestEntries(
            loadFullTimeRequestEntries(currentTeamId, fullTimeTermKey),
        );
    }, [currentTeamId, fullTimeTermKey, isFullTimeView, useNewSchema, workspace.isLocked, workspace.listRosterHandles, workspace.loadRoster]);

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

    const handleFullTimeRosterUpload = async (file: File | null) => {
        if (!file || !currentTeamId) {
            return;
        }
        setFullTimeUploadError("");
        setFullTimeUploading(true);
        try {
            if (useNewSchema) {
                const parsed = parseRosterCsvLocal(await file.text());
                const matchedSessions = await sessionMatchApi.match({
                    programId: SWIMMING,
                    season: currentTerm?.season,
                    year: currentTerm?.year,
                });
                const candidates = matchLocalCsvToSessions(
                    parsed.candidates,
                    matchedSessions.sessions ?? [],
                );
                const collectedReviews: EnrolmentReviewBannerItem[] = [];
                const sessionById = new Map(
                    (matchedSessions.sessions ?? []).map((s) => [s.id, s]),
                );
                for (const candidate of candidates) {
                    const matchedId = candidate.matchedSession?.id;
                    if (!matchedId) continue;
                    const candidateRosters =
                        parsed.rostersByCandidateKey[candidate.sessionKey] ?? [];
                    const serverMeta = sessionById.get(matchedId);
                    const reg = await registerRostersInWorkspace({
                        sessionId: matchedId,
                        rosters: candidateRosters,
                        serverClasses: (serverMeta?.classes ?? []).map((c) => ({
                            id: c.id,
                            code: c.code,
                            level: c.level,
                            start_time: c.start_time,
                            end_time: c.end_time,
                        })),
                        workspace,
                    });
                    collectedReviews.push(...reg.reviewItems);
                }
                const classes = parsed.rosters.map((roster) => ({
                    ...roster,
                    instructor: "",
                    students: roster.students.map((student) => ({
                        ...student,
                        instructor: "",
                    })),
                }));
                setFullTimeReviewItems(collectedReviews);
                setFullTimeRosterClasses(classes);
                setFullTimeRosterFileName(file.name);
                await persistFullTimeToWorkspace(currentTeamId, {
                    fileName: file.name,
                    classes,
                });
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
            setFullTimeRosterClasses(classes);
            setFullTimeRosterFileName(file.name);
            saveStoredFullTimeRosters(currentTeamId, file.name, classes);
            setFullTimeDayFilter("");
            setFullTimeLevelFilter("");
            setFullTimeSearchQuery("");
        } catch (error) {
            console.error(error);
            setFullTimeUploadError(
                error instanceof Error
                    ? error.message
                    : "Failed to process roster CSV.",
            );
        } finally {
            setFullTimeUploading(false);
        }
    };

    const handleLocalRosterUpload = async (file: File | null) => {
        if (!file || !sessionId || !useNewSchema) {
            return;
        }
        setLocalUploadBusy(true);
        try {
            const parsed = parseRosterCsvLocal(await file.text(), {
                fallbackDay: selectedDay ?? undefined,
            });
            const reg = await registerRostersInWorkspace({
                sessionId,
                rosters: parsed.rosters,
                serverClasses,
                workspace,
            });
            setStudents(reg.students);
            setReviewItems(reg.reviewItems);
            showAppNotice(
                `Loaded ${reg.students.length} swimmers locally into your private workspace.`,
                "success",
            );
        } catch (error) {
            showAppNotice(
                error instanceof Error
                    ? error.message
                    : "Failed to import roster CSV.",
                "error",
            );
        } finally {
            setLocalUploadBusy(false);
        }
    };

    const handleHandoffClaimed = (payload: HandoffPayload) => {
        const claimedStudents = handoffClassesToStudents(
            payload.classes,
            selectedDay ?? "",
        );
        if (claimedStudents.length > 0) {
            setStudents(claimedStudents);
        }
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
        if (useNewSchema) {
            void persistFullTimeToWorkspace(currentTeamId, {
                requestEntries: next,
            });
        } else {
            saveFullTimeRequestEntries(currentTeamId, fullTimeTermKey, next);
        }
    };

    const saveFtRosters = (next: ClassRoster[]) => {
        if (!currentTeamId) return;
        if (useNewSchema) {
            void persistFullTimeToWorkspace(currentTeamId, { classes: next });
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
        if (useNewSchema) {
            void persistFullTimeToWorkspace(currentTeamId, {
                instructorAssignments: next,
            });
        } else {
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
        setFullTimeRosterClasses((current) => {
            const next = current.map((roster) => {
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
            saveFtRosters(next);
            return next;
        });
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
        setFullTimeRosterClasses((current) => {
            const next = current.map((roster) => ({
                ...roster,
                instructor: "",
                students: roster.students.map((student) => ({
                    ...student,
                    instructor: "",
                })),
            }));
            saveFtRosters(next);
            return next;
        });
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

        try {
            const imported = parseFullTimeRequestCsv(await file.text()).map(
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
                const next = [...current, ...imported];
                saveFtRequests(next);
                return next;
            });
        } catch (error) {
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

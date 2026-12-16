import { useEffect, useMemo, useRef, useState } from "react";

import { useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";

import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";

import type { PlannerCallRecordUpdate, PlannerCallStatus, PlannerClass, PlannerClassStatus, PlannerDataset, PlannerParticipant, PlannerParticipantCallRecord, PlannerShareSession } from "../../../types/planner";

import {
    analyzeSessionPlannerCsvFiles,
    applyPlannerSaveState,
    buildPlannerSaveState,
    getPlannerMoveTargetLabel,
    loadPlannerDataset,
    mergePlannerDatasets,
    mergePlannerDatasetsV2,
    parsePlannerSaveState,
    plannerSaveStateToSharePayload,
    plannerSaveStateToText,
    savePlannerDataset,
    updatePlannerCallRecord,
    updatePlannerClassLanes,
    updatePlannerClassMetadata,
    updatePlannerClassMove,
    updatePlannerClassStatus,
} from "./planner";

import { applyPlannerShareSaveState, fetchSessionPlannerAnalyze, plannerSharesV2Api, type PlannerShareV2MutationResponse, updatePlannerShareCallRecord, updatePlannerShareClassLanes, updatePlannerShareClassMetadata, updatePlannerShareClassMove, updatePlannerShareClassStatus, } from "../../../lib/serverApi";

import { isConflictError } from "../session-management/utils/swimmingSessions";

import { usePlannerShareSession } from "./hooks/usePlannerShareSession";

import { usePlannerViewModel } from "./hooks/usePlannerViewModel";

import { openPlannerEmailDraft } from "./utils/plannerEmailDraft";

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return null;
    }
}

export function useSessionPlanningLogic() {
    const navigate = useNavigate();
    const location = useLocation();
    const auth = useOptionalAuth();
    const capabilities = auth?.capabilities;
    const legacy = !auth || Boolean(auth.user && auth.profile?.id === auth.user.id && !capabilities);
    const isV2 = !legacy;
    const workspace = usePrivateWorkspace();
    const importGeneration = useRef(0);
    const identity = useRef(auth?.user?.id);
    const canManageCallRecords =
        !isV2 ||
        managesSwimming(capabilities) ||
        Boolean(auth?.workflowCapabilities?.supervisor);

    const [dataset, setDataset] = useState<PlannerDataset | null>(null);
    const [error, setError] = useState("");
    const [statusMessage, setStatusMessage] = useState("");
    const [isInfoPanelOpen, setIsInfoPanelOpen] = useState(true);
    const [activeCallParticipantId, setActiveCallParticipantId] = useState("");
    const [callScriptMode, setCallScriptMode] = useState<"live" | "voicemail">(
        "live",
    );
    const [isPlannedChangesOpen, setIsPlannedChangesOpen] = useState(false);
    const [selectedDay, setSelectedDay] = useState("");
    const [selectedLocation, setSelectedLocation] = useState("");
    const [selectedClassKey, setSelectedClassKey] = useState("");

    const {
        applySharedSession,
        applySharedV2Response,
        clearPrivateShare,
        captureShareGeneration,
        runSharedWrite,
        currentShareVersion,
        isPopout,
        isSharedMode,
        isShareHost,
        isSharingBusy,
        shareConflict,
        markShareConflict,
        syncSharedPlanner,
        joinSharedPlanner,
        leaveSharedPlannerSession,
        shareAllowedAccountIds,
        setShareAllowedAccountIds,
        shareCode,
        shareDisplayName,
        shareLocationOverrides,
        shareNotice,
        shareParticipantId,
        sharePhoneNumber,
        shareCcEmail,
        shareSession,
        saveSharedDetails,
        startSharing,
        stopSharing,
        syncQueryParams,
        setShareDisplayName,
        setShareLocationOverrides,
        setSharePhoneNumber,
        setShareCcEmail,
    } = usePlannerShareSession({
        location,
        navigate,
        dataset,
        setDataset,
        setError,
        loadLocalDataset: () => legacy ? loadPlannerDataset() : null,
        capabilities,
        isV2,
        privateLocked: workspace.isLocked,
    });

    useEffect(() => {
        if (shareCode) {
            return;
        }
        setDataset(legacy ? loadPlannerDataset() : null);
    }, [shareCode, legacy]);

    const {
        activeCallParticipant,
        activeCallRecord,
        alternatives,
        availableDays,
        availableLocations,
        boardColumns,
        bookedParticipants,
        scheduleHeightRem,
        scheduleStartMinutes,
        selectedClass,
        timeLabels,
        visibleClasses,
        waitingParticipants,
    } = usePlannerViewModel(dataset, activeCallParticipantId, {
        selectedDay,
        selectedLocation,
        selectedClassKey,
        setSelectedDay,
        setSelectedLocation,
        setSelectedClassKey,
    });

    useEffect(() => {
        const changedIdentity = identity.current !== auth?.user?.id;
        identity.current = auth?.user?.id;
        if (changedIdentity || (!legacy && workspace.isLocked)) {
            if (changedIdentity) clearPrivateShare();
            importGeneration.current += 1;
            setDataset(null);
            setActiveCallParticipantId("");
            setShareDisplayName("");
            setShareLocationOverrides({});
            setSharePhoneNumber("");
            setShareCcEmail("");
        }
    }, [auth?.user?.id, workspace.isLocked, legacy]);

    useEffect(() => workspace.onClear(() => {
        clearPrivateShare();
        importGeneration.current += 1;
        setDataset(null);
        setActiveCallParticipantId("");
        setShareDisplayName("");
        setShareLocationOverrides({});
        setSharePhoneNumber("");
        setShareCcEmail("");
    }), [workspace.onClear, workspace.workspace, clearPrivateShare]);

    const persistLocalDataset = (nextDataset: PlannerDataset) => {
        setDataset(nextDataset);
        if (legacy) savePlannerDataset(nextDataset);
    };

    const handlePlannerImport = async (
        activitySummaryFile: File,
        rosterFile: File,
        mergeWithCurrent: boolean,
    ) => {
        const generation = importGeneration.current;
        if (!legacy && workspace.isLocked) { setError("Unlock workspace before importing."); return; }
        try {
            setStatusMessage("Analyzing activity summary and roster...");
            const response = isV2
                ? await analyzeSessionPlannerCsvFiles(activitySummaryFile, rosterFile)
                : await fetchSessionPlannerAnalyze(activitySummaryFile, rosterFile);
            if (generation !== importGeneration.current) return;
            const nextDataset = mergeWithCurrent && dataset
                ? (isV2
                    ? mergePlannerDatasetsV2(dataset, response.dataset)
                    : mergePlannerDatasets(dataset, response.dataset))
                : response.dataset;
            persistLocalDataset(nextDataset);
            setError("");
            const summary =
                `Loaded ${response.meta.classCount} classes and ${response.meta.participantCount} participants.`;
            setStatusMessage([summary, ...response.meta.warnings].join(" "));
            setIsInfoPanelOpen(true);
            if (!mergeWithCurrent) {
                setActiveCallParticipantId("");
            }
            if (shareCode) {
                syncQueryParams("");
            }
        } catch (uploadError) {
            if (generation !== importGeneration.current) return;
            setStatusMessage("");
            setError(
                uploadError instanceof Error
                    ? uploadError.message
                    : "Failed to import the session planner CSVs.",
            );
        }
    };

    const applySharedMutation = async (
        task: () => Promise<
            { session: PlannerShareSession } | PlannerShareV2MutationResponse
        >,
        fallbackError: string,
    ) => {
        try {
            const outcome = await runSharedWrite(task);
            if (!outcome.applied) {
                return;
            }
            if ("session" in outcome.value) {
                applySharedSession(outcome.value.session);
            } else {
                applySharedV2Response(outcome.value);
            }
            setError("");
            setStatusMessage("");
        } catch (mutationError) {
            if (isV2 && isConflictError(mutationError)) {
                markShareConflict();
                setError(
                    "Shared planner changed elsewhere (409). Sync latest changes and try again.",
                );
                return;
            }
            setError(
                mutationError instanceof Error
                    ? mutationError.message
                    : fallbackError,
            );
        }
    };

    const setClassStatus = async (
        classKey: string,
        status: PlannerClassStatus,
    ) => {
        if (!dataset) {
            return;
        }
        if (shareCode && shareParticipantId) {
            await applySharedMutation(
                () =>
                    isV2
                        ? plannerSharesV2Api.classStatus(shareCode, {
                            participantId: shareParticipantId,
                            version: currentShareVersion,
                            classKey,
                            status,
                        })
                        : updatePlannerShareClassStatus(shareCode, {
                            participantId: shareParticipantId,
                            classKey,
                            status,
                        }),
                "Failed to update class status.",
            );
            return;
        }
        persistLocalDataset(
            updatePlannerClassStatus(dataset, classKey, status),
        );
        setError("");
        setStatusMessage("");
    };

    const setClassLanes = async (laneIndexes: Record<string, number>) => {
        if (!dataset) {
            return;
        }
        if (shareCode && shareParticipantId) {
            await applySharedMutation(
                () =>
                    isV2
                        ? plannerSharesV2Api.classLanes(shareCode, {
                            participantId: shareParticipantId,
                            version: currentShareVersion,
                            classLaneIndexes: laneIndexes,
                        })
                        : updatePlannerShareClassLanes(shareCode, {
                            participantId: shareParticipantId,
                            classLaneIndexes: laneIndexes,
                        }),
                "Failed to update planner columns.",
            );
            return;
        }
        persistLocalDataset(
            updatePlannerClassLanes(dataset, laneIndexes),
        );
        setError("");
        setStatusMessage("");
    };

    const setClassMove = async (
        classKey: string,
        update: {
            plannedMoveType?: "new_time" | "target_class" | "";
            plannedMoveTime?: string;
            plannedMoveTargetClassKey?: string;
        },
    ) => {
        if (!dataset) {
            return;
        }
        if (shareCode && shareParticipantId) {
            await applySharedMutation(
                () =>
                    isV2
                        ? plannerSharesV2Api.classMove(shareCode, {
                            participantId: shareParticipantId,
                            version: currentShareVersion,
                            classKey,
                            plannedMoveType: update.plannedMoveType ?? "",
                            plannedMoveTime: update.plannedMoveTime ?? "",
                            plannedMoveTargetClassKey:
                                update.plannedMoveTargetClassKey ?? "",
                        })
                        : updatePlannerShareClassMove(shareCode, {
                            participantId: shareParticipantId,
                            classKey,
                            plannedMoveType: update.plannedMoveType ?? "",
                            plannedMoveTime: update.plannedMoveTime ?? "",
                            plannedMoveTargetClassKey:
                                update.plannedMoveTargetClassKey ?? "",
                        }),
                "Failed to update planned move.",
            );
            return;
        }
        persistLocalDataset(
            updatePlannerClassMove(dataset, classKey, update),
        );
        setError("");
        setStatusMessage("");
    };

    const setClassMetadata = async (
        classKey: string,
        update: { barcodeCancelledAt?: string },
    ) => {
        if (!dataset) {
            return;
        }
        if (shareCode && shareParticipantId) {
            await applySharedMutation(
                () =>
                    isV2
                        ? plannerSharesV2Api.classMetadata(shareCode, {
                            participantId: shareParticipantId,
                            version: currentShareVersion,
                            classKey,
                            barcodeCancelledAt: update.barcodeCancelledAt ?? "",
                        })
                        : updatePlannerShareClassMetadata(shareCode, {
                            participantId: shareParticipantId,
                            classKey,
                            barcodeCancelledAt: update.barcodeCancelledAt ?? "",
                        }),
                "Failed to update class metadata.",
            );
            return;
        }
        persistLocalDataset(
            updatePlannerClassMetadata(dataset, classKey, update),
        );
        setError("");
        setStatusMessage("");
    };

    const setCallRecord = async (
        participantId: string,
        update: PlannerCallRecordUpdate,
    ) => {
        if (!dataset || !canManageCallRecords) {
            return;
        }
        if (shareCode && shareParticipantId) {
            await applySharedMutation(
                () =>
                    isV2
                        ? plannerSharesV2Api.callRecord(shareCode, {
                            participantId: shareParticipantId,
                            version: currentShareVersion,
                            participantRecordId: participantId,
                            update,
                        })
                        : updatePlannerShareCallRecord(shareCode, {
                            participantId: shareParticipantId,
                            participantRecordId: participantId,
                            update,
                        }),
                "Failed to update call record.",
            );
            return;
        }
        persistLocalDataset(
            updatePlannerCallRecord(dataset, participantId, update),
        );
        setError("");
        setStatusMessage("");
    };

    const startCall = async (participantId: string) => {
        if (!canManageCallRecords) {
            return;
        }
        setCallScriptMode("live");
        setActiveCallParticipantId(participantId);
        await setCallRecord(participantId, { status: "called" });
    };

    const closeCallModal = () => {
        setActiveCallParticipantId("");
        setCallScriptMode("live");
    };

    const finishCall = async () => {
        if (!activeCallParticipant || !activeCallRecord) {
            return;
        }

        let nextStatus: PlannerCallStatus = activeCallRecord.status;
        if (activeCallRecord.status === "voicemail") {
            nextStatus = "voicemail";
        } else if (activeCallRecord.acceptedAlternativeClassKey) {
            nextStatus = "accepted_alternative";
        } else if (activeCallRecord.offeredAlternativeClassKey) {
            nextStatus = "declined_alternatives";
        } else if (nextStatus === "called" || nextStatus === "not_started") {
            nextStatus = "reached";
        }

        await setCallRecord(activeCallParticipant.id, { status: nextStatus });
        closeCallModal();
    };

    const openPopout = () => {
        const url = new URL(window.location.href);
        url.searchParams.set("popout", "1");
        window.open(
            url.toString(),
            "_blank",
            "popup=yes,width=1600,height=980",
        );
    };

    const downloadPlannerState = () => {
        if (!dataset) {
            setError("Load the planner CSVs before saving planner state.");
            return;
        }

        const state = buildPlannerSaveState({
            dataset,
            shareDisplayName,
            locationOverrides: shareLocationOverrides,
            callbackPhoneNumber: sharePhoneNumber,
            selectedDay,
            selectedLocation,
            selectedClassKey,
        });
        const blob = new Blob([plannerSaveStateToText(state)], {
            type: "text/plain;charset=utf-8",
        });
        const link = document.createElement("a");
        const timestamp = state.exportedAt.replace(/[:.]/g, "-");
        link.href = URL.createObjectURL(blob);
        link.download = `session-planner-state-${timestamp}.txt`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);
        setError("");
        setStatusMessage(
            "Planner state downloaded. Re-add the matching CSVs before loading it later.",
        );
    };

    const loadPlannerState = async (file: File | null) => {
        if (!file) {
            return;
        }
        if (!dataset) {
            setError(
                "Load the planner CSVs before importing a planner state file.",
            );
            return;
        }

        const isCurrent = captureShareGeneration();
        const generation = importGeneration.current;
        try {
            const text = await file.text();
            if (!isCurrent() || generation !== importGeneration.current) {
                return;
            }
            const importedState = parsePlannerSaveState(text);
            const localRestoreResult = applyPlannerSaveState(
                dataset,
                importedState,
            );
            setShareDisplayName(importedState.shareDisplayName);
            setSelectedDay(importedState.selection.selectedDay);
            setSelectedLocation(importedState.selection.selectedLocation);
            setSelectedClassKey(importedState.selection.selectedClassKey);

            if (shareCode && shareParticipantId) {
                if (isV2) {
                    const outcome = await runSharedWrite(() =>
                        plannerSharesV2Api.saveState(shareCode, {
                            participantId: shareParticipantId,
                            version: currentShareVersion,
                            ...plannerSaveStateToSharePayload(importedState),
                        })
                    );
                    if (!outcome.applied || generation !== importGeneration.current) {
                        return;
                    }
                    applySharedV2Response(outcome.value);
                } else {
                    const outcome = await runSharedWrite(() =>
                        applyPlannerShareSaveState(shareCode, {
                            participantId: shareParticipantId,
                            ...plannerSaveStateToSharePayload(importedState),
                        })
                    );
                    if (!outcome.applied || generation !== importGeneration.current) {
                        return;
                    }
                    applySharedSession(outcome.value.session);
                }
            } else {
                persistLocalDataset(localRestoreResult.dataset);
            }

            if (!shareCode || isShareHost) {
                setShareLocationOverrides(importedState.locationOverrides);
                setSharePhoneNumber(importedState.callbackPhoneNumber);
            }

            const summary = shareCode && shareParticipantId
                ? `Planner state loaded. Shared planner metadata was applied to the live session${isShareHost ? "." : ", except host-only call details."
                }`
                : `Planner state loaded. Restored ${localRestoreResult.matchedClasses} class updates and ${localRestoreResult.matchedCallRecords} call records. Skipped ${localRestoreResult.skippedClasses +
                localRestoreResult.skippedCallRecords
                } unmatched items.`;

            setError("");
            setStatusMessage(summary);
            setIsInfoPanelOpen(true);
        } catch (loadError) {
            if (!isCurrent() || generation !== importGeneration.current) {
                return;
            }
            setStatusMessage("");
            if (isV2 && isConflictError(loadError)) {
                markShareConflict();
                setError(
                    "Shared planner changed elsewhere (409). Sync latest changes and try again.",
                );
                return;
            }
            setError(
                loadError instanceof Error
                    ? loadError.message
                    : "Failed to load planner state.",
            );
        }
    };

    const callerName = shareDisplayName.trim() || "Deck Supervisor";
    const callerLocationName =
        (selectedClass?.facility
            ? shareLocationOverrides[selectedClass.facility]?.trim()
            : "") ||
        selectedClass?.facility ||
        "the recreation centre";
    const callerPhoneNumber = sharePhoneNumber.trim() ||
        "our main office number";
    const plannedMoveLabel = dataset && selectedClass
        ? getPlannerMoveTargetLabel(dataset, selectedClass)
        : "";
    const shouldShowPlanner = Boolean(dataset && (!shareCode || isSharedMode));
    const plannedChangeGroups = useMemo(() => {
        if (!dataset) {
            return [];
        }

        return dataset.classes
            .map((plannerClass) => {
                const rows = plannerClass.participantIds
                    .map((participantId) => {
                        const participant = dataset.participants.find((entry) =>
                            entry.id === participantId
                        );
                        const callRecord = dataset.callRecords[participantId];
                        if (
                            !participant || !callRecord ||
                            callRecord.status === "not_started"
                        ) {
                            return null;
                        }
                        return { participant, callRecord };
                    })
                    .filter(
                        (
                            row,
                        ): row is {
                            participant: (typeof dataset.participants)[number];
                            callRecord: (typeof dataset.callRecords)[string];
                        } => Boolean(row),
                    )
                    .sort((left, right) => {
                        if (
                            left.callRecord.completedAt &&
                            !right.callRecord.completedAt
                        ) {
                            return 1;
                        }
                        if (
                            !left.callRecord.completedAt &&
                            right.callRecord.completedAt
                        ) {
                            return -1;
                        }
                        return left.participant.name.localeCompare(
                            right.participant.name,
                        );
                    });

                return rows.length > 0 ? { plannerClass, rows } : null;
            })
            .filter((group): group is NonNullable<typeof group> =>
                Boolean(group)
            )
            .sort((left, right) => {
                if (
                    left.plannerClass.dayOfWeek !== right.plannerClass.dayOfWeek
                ) {
                    return left.plannerClass.dayOfWeek.localeCompare(
                        right.plannerClass.dayOfWeek,
                    );
                }
                if (
                    left.plannerClass.eventTime !== right.plannerClass.eventTime
                ) {
                    return left.plannerClass.eventTime.localeCompare(
                        right.plannerClass.eventTime,
                    );
                }
                return left.plannerClass.serviceName.localeCompare(
                    right.plannerClass.serviceName,
                );
            });
    }, [dataset]);

    const togglePlannedChangeComplete = async (
        participantId: string,
        isComplete: boolean,
    ) => {
        await setCallRecord(participantId, {
            completedAt: isComplete ? new Date().toISOString() : "",
        });
    };

    const togglePlannedChangeEmailSent = async (
        participantId: string,
        isSent: boolean,
    ) => {
        await setCallRecord(participantId, {
            emailSentAt: isSent ? new Date().toISOString() : "",
        });
    };

    const toggleAcceptedChecklistItem = async (
        participantId: string,
        field:
            | "withdrawRefundAt"
            | "refundReceiptSentAt"
            | "reRegisteredAt"
            | "registrationConfirmationSentAt",
        isDone: boolean,
    ) => {
        await setCallRecord(participantId, {
            [field]: isDone ? new Date().toISOString() : "",
        });
    };

    const toggleBarcodeCancelled = async (
        classKey: string,
        isDone: boolean,
    ) => {
        await setClassMetadata(classKey, {
            barcodeCancelledAt: isDone ? new Date().toISOString() : "",
        });
    };

    const openPlannedChangeEmailDraft = (
        participant: PlannerParticipant,
        plannerClass: PlannerClass,
        callRecord: PlannerParticipantCallRecord,
    ) => {
        if (!dataset) {
            return;
        }
        const locationName =
            shareLocationOverrides[plannerClass.facility]?.trim() ||
            plannerClass.facility || "the recreation centre";
        openPlannerEmailDraft({
            participant,
            plannerClass,
            callRecord,
            dataset,
            senderName: callerName,
            locationName,
            callbackPhoneNumber: sharePhoneNumber.trim(),
            ccEmail: shareCcEmail.trim(),
        });
    };

    return {
        view: "ready" as const,
        privateInputKey: `${auth?.user?.id ?? "guest"}:${workspace.isLocked}`,
        isV2,
        canManageCallRecords,
        dataset,
        error,
        isPopout,
        isSharedMode,
        isShareHost,
        isSharingBusy,
        shareConflict,
        syncSharedPlanner,
        shareAllowedAccountIds,
        setShareAllowedAccountIds,
        shareCode,
        shareDisplayName,
        shareLocationOverrides,
        shareNotice,
        sharePhoneNumber,
        shareCcEmail,
        shareSession,
        statusMessage,
        plannedChangeGroups,
        handlePlannerImport,
        joinSharedPlanner,
        leaveSharedPlannerSession,
        loadPlannerState,
        openPopout,
        setIsPlannedChangesOpen,
        downloadPlannerState,
        setShareDisplayName,
        setShareLocationOverrides,
        setSharePhoneNumber,
        setShareCcEmail,
        saveSharedDetails,
        startSharing,
        stopSharing,
        shouldShowPlanner,
        isInfoPanelOpen,
        availableDays,
        availableLocations,
        boardColumns,
        scheduleHeightRem,
        scheduleStartMinutes,
        selectedClassKey,
        selectedDay,
        selectedLocation,
        setClassLanes,
        setIsInfoPanelOpen,
        setSelectedClassKey,
        setSelectedDay,
        setSelectedLocation,
        timeLabels,
        visibleClasses,
        alternatives,
        bookedParticipants,
        selectedClass,
        setCallRecord,
        setClassMove,
        setClassStatus,
        startCall,
        waitingParticipants,
        activeCallParticipant,
        activeCallRecord,
        callScriptMode,
        callerLocationName,
        callerName,
        callerPhoneNumber,
        plannedMoveLabel,
        closeCallModal,
        finishCall,
        setCallScriptMode,
        isPlannedChangesOpen,
        openPlannedChangeEmailDraft,
        toggleAcceptedChecklistItem,
        toggleBarcodeCancelled,
        togglePlannedChangeComplete,
        togglePlannedChangeEmailSent,
    };

}

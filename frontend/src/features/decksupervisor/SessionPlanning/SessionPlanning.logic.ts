import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../../../app/providers/AuthContext";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";

import { managesSwimming } from "../../../state/api/accounts/accountCapabilities";

import type { PlannerCallRecordUpdate, PlannerCallStatus, PlannerClass, PlannerClassStatus, PlannerDataset, PlannerParticipant, PlannerParticipantCallRecord } from "../../../types/planner";

import {
    analyzeSessionPlannerCsvFiles,
    applyPlannerSaveState,
    buildPlannerSaveState,
    getPlannerMoveTargetLabel,
    mergePlannerDatasets,
    parsePlannerSaveState,
    plannerSaveStateToSharePayload,
    plannerSaveStateToText,
    updatePlannerCallRecord,
    updatePlannerClassLanes,
    updatePlannerClassMetadata,
    updatePlannerClassMove,
    updatePlannerClassStatus,
} from "./planner";

import { plannerSharesApi } from "../../../lib/serverApi";

import { usePlannerShareSession } from "./hooks/usePlannerShareSession";

import { usePlannerViewModel } from "./hooks/usePlannerViewModel";

import { openPlannerEmailDraft } from "./utils/plannerEmailDraft";

export function useSessionPlanningLogic() {
    const navigate = useNavigate();
    const location = useLocation();
    const auth = useAuth();
    const workspace = usePrivateWorkspace();
    const { user, profile, capabilities } = auth;
    // Local planning works without an account. A room needs capabilities for the active account.
    const accountId = !workspace.isLocked && !auth.loading && !auth.isGuest && user?.id &&
        profile?.id === user.id && capabilities?.accountId === user.id &&
        capabilities.emailConfirmed === true &&
        Array.isArray(capabilities.roles) && Array.isArray(capabilities.designations)
        ? user.id : null;
    const canShare = Boolean(accountId);
    const canManageCallRecords = canShare && (
        managesSwimming(capabilities) || auth.workflowCapabilities.supervisor
    );
    const importGeneration = useRef(0);
    const identity = useRef(user?.id);
    const [localDataset, setLocalDataset] = useState<PlannerDataset | null>(null);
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
        clearPrivateShare,
        captureShareGeneration,
        runSharedWrite,
        isPopout,
        isSharedMode,
        isShareHost,
        isSharingBusy,
        shareConflict,
        syncSharedPlanner,
        joinSharedPlanner,
        leaveSharedPlannerSession,
        shareAllowedAccountIds,
        setShareAllowedAccountIds,
        shareCode,
        shareDisplayName,
        shareLocationOverrides,
        shareNotice,
        sharePhoneNumber,
        shareCcEmail,
        shareSession,
        saveSharedDetails,
        startSharing,
        stopSharing,
        setShareDisplayName,
        setShareLocationOverrides,
        setSharePhoneNumber,
        setShareCcEmail,
    } = usePlannerShareSession({
        location,
        navigate,
        localDataset,
        accountId,
        setError,
    });

    // Shared snapshots are scoped to the room. Leaving it never copies a roster into a local planner.
    const dataset = workspace.isLocked || identity.current !== user?.id
        ? null
        : shareCode ? shareSession?.dataset ?? null : localDataset;

    useEffect(() => {
        if (shareCode) setLocalDataset(null);
    }, [shareCode]);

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

    const clearPrivatePlanner = useCallback(() => {
        clearPrivateShare();
        importGeneration.current += 1;
        setLocalDataset(null);
        setActiveCallParticipantId("");
        setError("");
        setStatusMessage("");
    }, [clearPrivateShare]);

    useEffect(() => {
        const changedIdentity = identity.current !== user?.id;
        identity.current = user?.id;
        if (changedIdentity || workspace.isLocked) clearPrivatePlanner();
    }, [user?.id, workspace.isLocked, clearPrivatePlanner]);

    useEffect(() => workspace.onClear(clearPrivatePlanner), [
        workspace.onClear, workspace.workspace, clearPrivatePlanner,
    ]);

    const handlePlannerImport = async (
        activitySummaryFile: File,
        rosterFile: File,
        mergeWithCurrent: boolean,
    ) => {
        if (shareCode) return;
        if (workspace.isLocked) {
            setError("Import is unavailable until participant data is ready.");
            return;
        }
        const generation = ++importGeneration.current;
        const isCurrent = captureShareGeneration();
        try {
            setStatusMessage("Analyzing activity summary and roster...");
            const response = await analyzeSessionPlannerCsvFiles(activitySummaryFile, rosterFile);
            if (!isCurrent() || generation !== importGeneration.current) return;
            const nextDataset = mergeWithCurrent && dataset
                ? mergePlannerDatasets(dataset, response.dataset)
                : response.dataset;
            setLocalDataset(nextDataset);
            setError("");
            const summary =
                `Loaded ${response.meta.classCount} classes and ${response.meta.participantCount} participants.`;
            setStatusMessage([summary, ...response.meta.warnings].join(" "));
            setIsInfoPanelOpen(true);
            if (!mergeWithCurrent) setActiveCallParticipantId("");
        } catch (uploadError) {
            if (!isCurrent() || generation !== importGeneration.current) return;
            setStatusMessage("");
            setError(
                uploadError instanceof Error
                    ? uploadError.message
                    : "Failed to import the session planner CSVs.",
            );
        }
    };

    const applyPlannerEdit = async (
        updateLocal: (current: PlannerDataset) => PlannerDataset,
        updateShared: Parameters<typeof runSharedWrite>[0],
        fallbackError: string,
    ) => {
        if (!dataset) return;
        if (shareCode) {
            if (!await runSharedWrite(updateShared, fallbackError)) return;
        } else {
            setLocalDataset(updateLocal(dataset));
            setError("");
        }
        setStatusMessage("");
    };

    const setClassStatus = (classKey: string, status: PlannerClassStatus) =>
        applyPlannerEdit(
            (current) => updatePlannerClassStatus(current, classKey, status),
            (code, base) => plannerSharesApi.classStatus(code, { ...base, classKey, status }),
            "Failed to update class status.",
        );

    const setClassLanes = (classLaneIndexes: Record<string, number>) =>
        applyPlannerEdit(
            (current) => updatePlannerClassLanes(current, classLaneIndexes),
            (code, base) => plannerSharesApi.classLanes(code, { ...base, classLaneIndexes }),
            "Failed to update planner columns.",
        );

    const setClassMove = (
        classKey: string,
        update: {
            plannedMoveType?: "new_time" | "target_class" | "";
            plannedMoveTime?: string;
            plannedMoveTargetClassKey?: string;
        },
    ) => applyPlannerEdit(
        (current) => updatePlannerClassMove(current, classKey, update),
        (code, base) => plannerSharesApi.classMove(code, {
            ...base,
            classKey,
            plannedMoveType: update.plannedMoveType ?? "",
            plannedMoveTime: update.plannedMoveTime ?? "",
            plannedMoveTargetClassKey: update.plannedMoveTargetClassKey ?? "",
        }),
        "Failed to update planned move.",
    );

    const setClassMetadata = (classKey: string, update: { barcodeCancelledAt?: string }) =>
        applyPlannerEdit(
            (current) => updatePlannerClassMetadata(current, classKey, update),
            (code, base) => plannerSharesApi.classMetadata(code, {
                ...base,
                classKey,
                barcodeCancelledAt: update.barcodeCancelledAt ?? "",
            }),
            "Failed to update class metadata.",
        );

    const setCallRecord = async (participantId: string, update: PlannerCallRecordUpdate) => {
        if (!canManageCallRecords) return;
        await applyPlannerEdit(
            (current) => updatePlannerCallRecord(current, participantId, update),
            (code, base) => plannerSharesApi.callRecord(code, {
                ...base,
                participantRecordId: participantId,
                update,
            }),
            "Failed to update call record.",
        );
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
            if (shareCode) {
                const applied = await runSharedWrite(
                    (code, base) => plannerSharesApi.saveState(code, {
                        ...base,
                        ...plannerSaveStateToSharePayload(localRestoreResult.matchedState),
                    }),
                    "Failed to load planner state.",
                );
                if (!applied || generation !== importGeneration.current) return;
            } else {
                setLocalDataset(localRestoreResult.dataset);
            }

            setShareDisplayName(importedState.shareDisplayName);
            setSelectedDay(importedState.selection.selectedDay);
            setSelectedLocation(importedState.selection.selectedLocation);
            setSelectedClassKey(importedState.selection.selectedClassKey);
            if (!shareCode || isShareHost) {
                setShareLocationOverrides(importedState.locationOverrides);
                setSharePhoneNumber(importedState.callbackPhoneNumber);
            }

            const summary = shareCode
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
        privateInputKey: `${user?.id ?? "guest"}:${workspace.isLocked}:${canShare}`,
        canShare,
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

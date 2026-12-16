import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Location, NavigateFunction } from "react-router-dom";
import { getStoredItem, removeStoredItem, setStoredItem, } from "../../../../lib/storage/browserStorage";
import {
    type AccountCapabilities,
    closePlannerShare,
    createPlannerShare,
    fetchPlannerShare,
    joinPlannerShare,
    leavePlannerShare,
    plannerSharesV2Api,
    type PlannerShareV2Meta,
    updatePlannerShareDetails,
} from "../../../../lib/serverApi";
import { createRoomSyncCoordinator, getRoomIdentityEpoch, isTransientRoomFailure, readWithHttpStatus, startRoomPoll, subscribeRoomIdentityEpoch } from "../../../../state/api/planning/plannerRoom";
import type { PlannerDataset, PlannerShareSession } from "../../../../types/planner";
import { isConflictError } from "../../session-management/utils/swimmingSessions";

const SHARE_NAME_STORAGE_KEY = "plannerShareDisplayName";
const SHARE_LOCATION_OVERRIDES_STORAGE_KEY = "plannerShareLocationOverrides";
const SHARE_PHONE_STORAGE_KEY = "plannerSharePhoneNumber";
const SHARE_CC_EMAIL_STORAGE_KEY = "plannerShareCcEmail";

type UsePlannerShareSessionArgs = {
    location: Location;
    navigate: NavigateFunction;
    dataset: PlannerDataset | null;
    setDataset: (dataset: PlannerDataset | null) => void;
    setError: (error: string) => void;
    loadLocalDataset: () => PlannerDataset | null;
    capabilities?: AccountCapabilities;
    isV2?: boolean;
    privateLocked?: boolean;
};

type PlannerShareV2Payload = PlannerShareV2Meta & {
    version: number;
    dataset?: PlannerDataset;
    unchanged?: boolean;
    participantId?: string;
};

function isTransientShareV2Failure(error: unknown): boolean {
    if (isTransientRoomFailure(error)) {
        return true;
    }
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === "number") {
        return status === 429 || (status >= 500 && status < 600);
    }
    if (error instanceof TypeError) {
        return true;
    }
    if (error instanceof Error) {
        return /network|fetch|timeout|abort|connection/i.test(error.message);
    }
    return false;
}

export function usePlannerShareSession({
    location,
    navigate,
    dataset,
    setDataset,
    setError,
    loadLocalDataset,
    capabilities,
    isV2 = capabilities !== undefined,
    privateLocked = false,
}: UsePlannerShareSessionArgs) {
    const searchParams = useMemo(() => new URLSearchParams(location.search), [
        location.search,
    ]);
    const shareCode = searchParams.get("share")?.trim().toUpperCase() ?? "";
    const isPopout = searchParams.get("popout") === "1";

    const [shareSession, setShareSession] = useState<
        PlannerShareSession | null
    >(
        null,
    );
    // The participant id belongs to the room it was issued for: another code never inherits it.
    const [participant, setParticipant] = useState({ code: "", id: "" });
    const shareParticipantId = participant.code === shareCode ? participant.id : "";
    const setShareParticipantId = (id: string, code: string = shareCode) => {
        setParticipant({ code, id });
    };
    const generations = useRef(createRoomSyncCoordinator()).current;
    const latestVersionRef = useRef(0);
    const pollTokenRef = useRef(0);
    const shareSessionRef = useRef<PlannerShareSession | null>(null);
    shareSessionRef.current = shareSession;
    const datasetRef = useRef<PlannerDataset | null>(null);
    datasetRef.current = dataset;

    const identityEpoch = useSyncExternalStore(
        subscribeRoomIdentityEpoch,
        getRoomIdentityEpoch,
    );
    const [shareDisplayName, setShareDisplayName] = useState("");
    const [shareLocationOverrides, setShareLocationOverrides] = useState<
        Record<string, string>
    >({});
    const [sharePhoneNumber, setSharePhoneNumber] = useState("");
    const [shareCcEmail, setShareCcEmail] = useState("");
    const [shareAllowedAccountIds, setShareAllowedAccountIds] = useState<string[]>([]);
    const [shareNotice, setShareNotice] = useState("");
    const [isReconnecting, setIsReconnecting] = useState(false);
    const [isSharingBusy, setIsSharingBusy] = useState(false);
    const [shareConflict, setShareConflict] = useState(false);

    const isSharedMode = Boolean(
        shareCode && shareParticipantId && shareSession,
    );
    const isShareHost = Boolean(
        isSharedMode && shareSession?.hostParticipantId === shareParticipantId,
    );
    const shareStorageKey = shareCode
        ? `plannerShareParticipant:${shareCode}`
        : "";

    const applySharedSession = (session: PlannerShareSession) => {
        generations.recordAppliedVersion(session.version);
        latestVersionRef.current = Math.max(latestVersionRef.current, session.version);
        setShareConflict(false);
        setShareSession(session);
        setDataset(session.dataset);
        if (session.hostParticipantId !== shareParticipantId) {
            setShareLocationOverrides(session.locationOverrides);
            setSharePhoneNumber(session.callbackPhoneNumber);
            setShareCcEmail(session.ccEmail);
        }
    };

    const applySharedV2Response = (
        response: PlannerShareV2Payload,
        fallbackCode: string = shareCode,
        fallbackParticipantId: string = shareParticipantId,
        isCreator = false,
    ) => {
        const previous = shareSessionRef.current;
        const resolvedDataset = response.dataset ?? previous?.dataset ?? datasetRef.current;
        if (!resolvedDataset) {
            return;
        }
        const resolvedCode = (response.code ?? previous?.code ?? fallbackCode).trim().toUpperCase();
        const resolvedSession: PlannerShareSession = {
            code: resolvedCode,
            shareUrl:
                response.shareUrl ??
                previous?.shareUrl ??
                `${typeof window !== "undefined" ? window.location.origin : ""}${location.pathname}?share=${encodeURIComponent(resolvedCode)}`,
            hostParticipantId:
                response.hostParticipantId ??
                previous?.hostParticipantId ??
                (isCreator ? fallbackParticipantId : ""),
            locationOverrides:
                response.locationOverrides ??
                previous?.locationOverrides ??
                shareLocationOverrides,
            callbackPhoneNumber:
                response.callbackPhoneNumber ??
                previous?.callbackPhoneNumber ??
                sharePhoneNumber,
            ccEmail:
                response.ccEmail ??
                previous?.ccEmail ??
                shareCcEmail,
            expiresAt:
                response.expiresAt ??
                previous?.expiresAt ??
                new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
            participants: response.participants ?? previous?.participants ?? [],
            dataset: resolvedDataset,
            version: response.version,
        };
        generations.recordAppliedVersion(response.version);
        latestVersionRef.current = response.version;
        setShareConflict(false);
        setShareSession(resolvedSession);
        if (!response.unchanged && response.dataset) {
            setDataset(response.dataset);
        }
        if (
            resolvedSession.hostParticipantId &&
            resolvedSession.hostParticipantId !== fallbackParticipantId
        ) {
            setShareLocationOverrides(resolvedSession.locationOverrides);
            setSharePhoneNumber(resolvedSession.callbackPhoneNumber);
            setShareCcEmail(resolvedSession.ccEmail);
        }
    };

    const clearPrivateShare = useCallback(() => {
        generations.next();
        pollTokenRef.current += 1;
        latestVersionRef.current = 0;
        if (shareStorageKey) removeStoredItem(shareStorageKey);
        setParticipant({ code: "", id: "" });
        setShareSession(null);
        setShareNotice("");
        setIsReconnecting(false);
        setShareConflict(false);
        setShareAllowedAccountIds([]);
    }, [generations, shareStorageKey]);

    useEffect(() => {
        if (isV2 && privateLocked) clearPrivateShare();
    }, [isV2, privateLocked, clearPrivateShare]);

    useEffect(() => {
        if (isV2) return;
        const storedName = getStoredItem(SHARE_NAME_STORAGE_KEY);
        if (storedName) {
            setShareDisplayName(storedName);
        }
        const storedLocationOverrides = getStoredItem(
            SHARE_LOCATION_OVERRIDES_STORAGE_KEY,
        );
        if (storedLocationOverrides) {
            try {
                setShareLocationOverrides(
                    JSON.parse(storedLocationOverrides) as Record<
                        string,
                        string
                    >,
                );
            } catch (error) {
                console.error(
                    "Failed to parse planner location overrides",
                    error,
                );
            }
        }
        const storedPhoneNumber = getStoredItem(SHARE_PHONE_STORAGE_KEY);
        if (storedPhoneNumber) {
            setSharePhoneNumber(storedPhoneNumber);
        }
        const storedCcEmail = getStoredItem(SHARE_CC_EMAIL_STORAGE_KEY);
        if (storedCcEmail) {
            setShareCcEmail(storedCcEmail);
        }
    }, [isV2]);

    useEffect(() => {
        if (isV2) return;
        if (shareDisplayName.trim()) {
            setStoredItem(SHARE_NAME_STORAGE_KEY, shareDisplayName.trim());
        }
    }, [isV2, shareDisplayName]);

    useEffect(() => {
        if (isV2) return;
        setStoredItem(
            SHARE_LOCATION_OVERRIDES_STORAGE_KEY,
            JSON.stringify(shareLocationOverrides),
        );
    }, [isV2, shareLocationOverrides]);

    useEffect(() => {
        if (isV2) return;
        if (sharePhoneNumber.trim()) {
            setStoredItem(SHARE_PHONE_STORAGE_KEY, sharePhoneNumber.trim());
        }
    }, [isV2, sharePhoneNumber]);

    useEffect(() => {
        if (isV2) return;
        if (shareCcEmail.trim()) {
            setStoredItem(SHARE_CC_EMAIL_STORAGE_KEY, shareCcEmail.trim());
        }
    }, [isV2, shareCcEmail]);

    useEffect(() => {
        if (!shareSession || !shareParticipantId) {
            setShareNotice("");
            return;
        }
        const hostNotice = shareSession.hostParticipantId === shareParticipantId
            ? "You are hosting this shared planner."
            : `${shareSession.participants.find((participant) =>
                participant.isHost
            )
                ?.displayName ?? "Someone"
            } is hosting this shared planner.`;
        setShareNotice(
            isReconnecting
                ? `${hostNotice} Reconnecting...`
                : hostNotice,
        );
    }, [isReconnecting, shareParticipantId, shareSession]);

    useEffect(() => {
        if (!shareStorageKey || (isV2 && privateLocked)) {
            setShareParticipantId("");
            setShareSession(null);
            setIsReconnecting(false);
            return;
        }
        // The session in memory belongs to the room it was loaded for, never to the next code.
        setShareSession((current) =>
            current?.code === shareCode ? current : null
        );
        setIsReconnecting(false);
        const storedParticipantId = getStoredItem(shareStorageKey);
        if (storedParticipantId) {
            setShareParticipantId(storedParticipantId);
        }
    }, [shareStorageKey, shareCode, isV2, privateLocked]);

    // A new generation for every (room, participant, identity): completions of an older one change nothing.
    useEffect(() => {
        generations.next();
        latestVersionRef.current = 0;
        pollTokenRef.current += 1;
        setShareConflict(false);
    }, [shareCode, shareParticipantId, identityEpoch, generations]);

    const seenIdentityEpoch = useRef(identityEpoch);
    useEffect(() => {
        if (seenIdentityEpoch.current === identityEpoch) {
            return;
        }
        seenIdentityEpoch.current = identityEpoch;
        // The account changed: the room, the participant and the shared dataset belong to the previous one.
        const wasInRoom = Boolean(shareParticipantId);
        setParticipant({ code: "", id: "" });
        setShareSession(null);
        setShareNotice("");
        setIsReconnecting(false);
        setShareConflict(false);
        setShareAllowedAccountIds([]);
        latestVersionRef.current = 0;
        if (wasInRoom) {
            setDataset(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [identityEpoch]);

    useEffect(() => {
        if (!shareCode || !shareParticipantId || (isV2 && privateLocked)) {
            return;
        }
        if (isV2) {
            return startRoomPoll({
                read: async () => {
                    const token = ++pollTokenRef.current;
                    const response = await readWithHttpStatus(() =>
                        plannerSharesV2Api.poll(
                            shareCode,
                            shareParticipantId,
                            latestVersionRef.current,
                        )
                    );
                    return { token, response };
                },
                versionOf: (entry) => entry.response?.version,
                epoch: generations.currentEpoch(),
                isTransientFailure: isTransientShareV2Failure,
                onResult: ({ token, response }) => {
                    if (token !== pollTokenRef.current) {
                        return;
                    }
                    if (response.version < latestVersionRef.current) {
                        return;
                    }
                    setIsReconnecting(false);
                    applySharedV2Response(response, shareCode, shareParticipantId);
                    setError("");
                },
                onFailure: (shareError, { transient }) => {
                    if (transient) {
                        setIsReconnecting(true);
                        const detail = shareError instanceof Error && shareError.message
                            ? ` (${shareError.message})`
                            : "";
                        setError(
                            `Connection interrupted — reconnecting to shared planner...${detail}`,
                        );
                        return;
                    }
                    setIsReconnecting(false);
                    setShareSession(null);
                    removeStoredItem(shareStorageKey);
                    setShareParticipantId("");
                    setError(
                        shareError instanceof Error
                            ? shareError.message
                            : "Failed to load shared planner.",
                    );
                },
            });
        }
        return startRoomPoll({
            read: () => readWithHttpStatus(() => fetchPlannerShare(shareCode, shareParticipantId)),
            versionOf: (response) => (response as { session?: { version: number } }).session?.version,
            epoch: generations.currentEpoch(),
            isTransientFailure: isTransientRoomFailure,
            onResult: (response) => {
                setIsReconnecting(false);
                applySharedSession(response.session);
                setError("");
            },
            onFailure: (shareError, { transient }) => {
                if (transient) {
                    setIsReconnecting(true);
                    const detail = shareError instanceof Error && shareError.message
                        ? ` (${shareError.message})`
                        : "";
                    setError(
                        `Connection interrupted — reconnecting to shared planner...${detail}`,
                    );
                    return;
                }
                setIsReconnecting(false);
                setShareSession(null);
                removeStoredItem(shareStorageKey);
                setShareParticipantId("");
                setError(
                    shareError instanceof Error
                        ? shareError.message
                        : "Failed to load shared planner.",
                );
            },
        });
    }, [isV2, privateLocked, shareCode, shareParticipantId, shareStorageKey, setError]);

    const syncQueryParams = (nextShareCode: string) => {
        const nextParams = new URLSearchParams(location.search);
        if (nextShareCode) {
            nextParams.set("share", nextShareCode);
        } else {
            nextParams.delete("share");
        }
        const nextSearch = nextParams.toString();
        navigate(
            {
                pathname: location.pathname,
                search: nextSearch ? `?${nextSearch}` : "",
            },
            { replace: true },
        );
    };

    const startSharing = async () => {
        if (!dataset || (isV2 && privateLocked)) {
            return;
        }
        setIsSharingBusy(true);
        const isCurrent = generations.capture();
        const epochAtCall = getRoomIdentityEpoch();
        try {
            const nextDisplayName = shareDisplayName.trim() || "Host";
            if (isV2) {
                const response = await plannerSharesV2Api.create({
                    dataset,
                    displayName: nextDisplayName,
                    allowedAccountIds: shareAllowedAccountIds,
                    locationOverrides: shareLocationOverrides,
                    callbackPhoneNumber: sharePhoneNumber.trim(),
                    ccEmail: shareCcEmail.trim(),
                });
                if (!isCurrent()) {
                    return;
                }
                setStoredItem(
                    `plannerShareParticipant:${response.code}`,
                    response.participantId,
                );
                setShareParticipantId(response.participantId, response.code);
                applySharedV2Response(
                    response,
                    response.code,
                    response.participantId,
                    true,
                );
                syncQueryParams(response.code);
                setError("");
                return;
            }
            const response = await createPlannerShare({
                dataset,
                displayName: nextDisplayName,
                locationOverrides: shareLocationOverrides,
                callbackPhoneNumber: sharePhoneNumber.trim(),
                ccEmail: shareCcEmail.trim(),
            });
            if (!isCurrent()) {
                if (epochAtCall === getRoomIdentityEpoch()) {
                    setStoredItem(
                        `plannerShareParticipant:${response.session.code}`,
                        response.participantId,
                    );
                }
                return;
            }
            setStoredItem(SHARE_NAME_STORAGE_KEY, nextDisplayName);
            setStoredItem(
                `plannerShareParticipant:${response.session.code}`,
                response.participantId,
            );
            setShareParticipantId(response.participantId, response.session.code);
            applySharedSession(response.session);
            syncQueryParams(response.session.code);
            setError("");
        } catch (shareError) {
            if (!isCurrent()) {
                return;
            }
            setError(
                shareError instanceof Error
                    ? shareError.message
                    : "Failed to start shared planner.",
            );
        } finally {
            setIsSharingBusy(false);
        }
    };

    const joinSharedPlanner = async () => {
        if (!shareCode || (isV2 && privateLocked)) {
            return;
        }
        setIsSharingBusy(true);
        const isCurrent = generations.capture();
        const joiningCode = shareCode;
        const epochAtCall = getRoomIdentityEpoch();
        try {
            const nextDisplayName = shareDisplayName.trim() || "Guest";
            if (isV2) {
                const response = await plannerSharesV2Api.join(joiningCode, {
                    displayName: nextDisplayName,
                });
                if (!isCurrent()) {
                    return;
                }
                setStoredItem(
                    `plannerShareParticipant:${joiningCode}`,
                    response.participantId,
                );
                setShareParticipantId(response.participantId);
                applySharedV2Response(
                    response,
                    joiningCode,
                    response.participantId,
                );
                setError("");
                return;
            }
            const response = await joinPlannerShare(joiningCode, {
                displayName: nextDisplayName,
            });
            if (!isCurrent()) {
                // The room view moved on while the join was in flight. The membership is real for its own
                // code (kept in storage unless the account changed); it must not touch the current view.
                if (epochAtCall === getRoomIdentityEpoch()) {
                    setStoredItem(
                        `plannerShareParticipant:${joiningCode}`,
                        response.participantId,
                    );
                }
                return;
            }
            setStoredItem(SHARE_NAME_STORAGE_KEY, nextDisplayName);
            setStoredItem(
                `plannerShareParticipant:${joiningCode}`,
                response.participantId,
            );
            setShareParticipantId(response.participantId);
            applySharedSession(response.session);
            setError("");
        } catch (shareError) {
            if (!isCurrent()) {
                return;
            }
            setError(
                shareError instanceof Error
                    ? shareError.message
                    : "Failed to join shared planner.",
            );
        } finally {
            setIsSharingBusy(false);
        }
    };

    const leaveSharedPlannerSession = async () => {
        if (!shareCode || !shareParticipantId) {
            syncQueryParams("");
            return;
        }
        setIsSharingBusy(true);
        generations.next();
        try {
            if (isV2) {
                await plannerSharesV2Api.leave(shareCode, shareParticipantId);
            } else {
                await leavePlannerShare(shareCode, {
                    participantId: shareParticipantId,
                });
            }
        } catch (shareError) {
            console.error("Failed to leave shared planner", shareError);
        } finally {
            removeStoredItem(`plannerShareParticipant:${shareCode}`);
            setShareParticipantId("");
            setShareSession(null);
            setShareNotice("");
            setIsReconnecting(false);
            setShareConflict(false);
            latestVersionRef.current = 0;
            syncQueryParams("");
            setDataset(loadLocalDataset());
            setIsSharingBusy(false);
        }
    };

    const stopSharing = async () => {
        if (!shareCode || !shareParticipantId) {
            return;
        }
        setIsSharingBusy(true);
        const isCurrent = generations.capture();
        try {
            if (isV2) {
                await plannerSharesV2Api.close(shareCode, shareParticipantId);
            } else {
                await closePlannerShare(shareCode, {
                    participantId: shareParticipantId,
                });
            }
            if (!isCurrent()) {
                return;
            }
            generations.next();
            removeStoredItem(`plannerShareParticipant:${shareCode}`);
            setShareParticipantId("");
            setShareSession(null);
            setShareNotice("");
            setIsReconnecting(false);
            setShareConflict(false);
            latestVersionRef.current = 0;
            syncQueryParams("");
            setDataset(loadLocalDataset());
        } catch (shareError) {
            if (!isCurrent()) {
                return;
            }
            setError(
                shareError instanceof Error
                    ? shareError.message
                    : "Failed to stop shared planner.",
            );
        } finally {
            setIsSharingBusy(false);
        }
    };

    const saveSharedDetails = async () => {
        if (
            !shareCode || !shareParticipantId || !shareSession ||
            shareSession.hostParticipantId !== shareParticipantId
        ) {
            return;
        }
        setIsSharingBusy(true);
        try {
            if (isV2) {
                const outcome = await generations.runWrite(() =>
                    plannerSharesV2Api.details(shareCode, {
                        participantId: shareParticipantId,
                        version: shareSession.version ?? latestVersionRef.current,
                        locationOverrides: shareLocationOverrides,
                        callbackPhoneNumber: sharePhoneNumber.trim(),
                        ccEmail: shareCcEmail.trim(),
                    })
                );
                if (!outcome.applied) {
                    return;
                }
                applySharedV2Response(outcome.value, shareCode, shareParticipantId);
                setError("");
                return;
            }
            const outcome = await generations.runWrite(() =>
                updatePlannerShareDetails(shareCode, {
                    participantId: shareParticipantId,
                    locationOverrides: shareLocationOverrides,
                    callbackPhoneNumber: sharePhoneNumber.trim(),
                    ccEmail: shareCcEmail.trim(),
                })
            );
            if (!outcome.applied) {
                return;
            }
            applySharedSession(outcome.value.session);
            setError("");
        } catch (shareError) {
            if (isV2 && isConflictError(shareError)) {
                setShareConflict(true);
                setError(
                    "Shared planner changed elsewhere (409). Sync latest changes and try again.",
                );
                return;
            }
            setError(
                shareError instanceof Error
                    ? shareError.message
                    : "Failed to update shared planner details.",
            );
        } finally {
            setIsSharingBusy(false);
        }
    };

    const syncSharedPlanner = async () => {
        if (!isV2 || !shareCode || !shareParticipantId) {
            return;
        }
        setIsSharingBusy(true);
        const isCurrent = generations.capture();
        try {
            const token = ++pollTokenRef.current;
            const response = await plannerSharesV2Api.poll(
                shareCode,
                shareParticipantId,
                0,
            );
            if (!isCurrent() || token !== pollTokenRef.current) {
                return;
            }
            setIsReconnecting(false);
            applySharedV2Response(response, shareCode, shareParticipantId);
            setError("");
        } catch (syncError) {
            if (!isCurrent()) {
                return;
            }
            setError(
                syncError instanceof Error
                    ? syncError.message
                    : "Failed to sync shared planner.",
            );
        } finally {
            setIsSharingBusy(false);
        }
    };

    return {
        applySharedSession,
        applySharedV2Response,
        clearPrivateShare,
        captureShareGeneration: generations.capture,
        runSharedWrite: generations.runWrite,
        currentShareVersion: shareSession?.version ?? latestVersionRef.current,
        isPopout,
        isReconnecting,
        isSharedMode,
        isShareHost,
        isSharingBusy,
        shareConflict,
        markShareConflict: () => setShareConflict(true),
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
    };
}

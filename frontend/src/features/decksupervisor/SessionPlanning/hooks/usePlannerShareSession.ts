import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Location, NavigateFunction } from "react-router-dom";
import { getStoredItem, removeStoredItem, setStoredItem, } from "../../../../lib/storage/browserStorage";
import { closePlannerShare, createPlannerShare, fetchPlannerShare, joinPlannerShare, leavePlannerShare, updatePlannerShareDetails, } from "../../../../lib/serverApi";
import { createRoomSyncCoordinator, getRoomIdentityEpoch, isTransientRoomFailure, readWithHttpStatus, startRoomPoll, subscribeRoomIdentityEpoch } from "../../../../state/api/plannerRoom";
import type { PlannerDataset, PlannerShareSession } from "../../../../types/planner";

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
};

export function usePlannerShareSession({
    location,
    navigate,
    dataset,
    setDataset,
    setError,
    loadLocalDataset,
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
    const [shareNotice, setShareNotice] = useState("");
    const [isReconnecting, setIsReconnecting] = useState(false);
    const [isSharingBusy, setIsSharingBusy] = useState(false);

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
        setShareSession(session);
        setDataset(session.dataset);
        if (session.hostParticipantId !== shareParticipantId) {
            setShareLocationOverrides(session.locationOverrides);
            setSharePhoneNumber(session.callbackPhoneNumber);
            setShareCcEmail(session.ccEmail);
        }
    };

    useEffect(() => {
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
    }, []);

    useEffect(() => {
        if (shareDisplayName.trim()) {
            setStoredItem(SHARE_NAME_STORAGE_KEY, shareDisplayName.trim());
        }
    }, [shareDisplayName]);

    useEffect(() => {
        setStoredItem(
            SHARE_LOCATION_OVERRIDES_STORAGE_KEY,
            JSON.stringify(shareLocationOverrides),
        );
    }, [shareLocationOverrides]);

    useEffect(() => {
        if (sharePhoneNumber.trim()) {
            setStoredItem(SHARE_PHONE_STORAGE_KEY, sharePhoneNumber.trim());
        }
    }, [sharePhoneNumber]);

    useEffect(() => {
        if (shareCcEmail.trim()) {
            setStoredItem(SHARE_CC_EMAIL_STORAGE_KEY, shareCcEmail.trim());
        }
    }, [shareCcEmail]);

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
        if (!shareStorageKey) {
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
    }, [shareStorageKey, shareCode]);

    // A new generation for every (room, participant, identity): completions of an older one change nothing.
    useEffect(() => {
        generations.next();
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
        if (wasInRoom) {
            setDataset(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [identityEpoch]);

    useEffect(() => {
        if (!shareCode || !shareParticipantId) {
            return;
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
    }, [shareCode, shareParticipantId, shareStorageKey, setError]);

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
        if (!dataset) {
            return;
        }
        setIsSharingBusy(true);
        const isCurrent = generations.capture();
        const epochAtCall = getRoomIdentityEpoch();
        try {
            const nextDisplayName = shareDisplayName.trim() || "Host";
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
        if (!shareCode) {
            return;
        }
        setIsSharingBusy(true);
        const isCurrent = generations.capture();
        const joiningCode = shareCode;
        const epochAtCall = getRoomIdentityEpoch();
        try {
            const nextDisplayName = shareDisplayName.trim() || "Guest";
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
            await leavePlannerShare(shareCode, {
                participantId: shareParticipantId,
            });
        } catch (shareError) {
            console.error("Failed to leave shared planner", shareError);
        } finally {
            removeStoredItem(`plannerShareParticipant:${shareCode}`);
            setShareParticipantId("");
            setShareSession(null);
            setShareNotice("");
            setIsReconnecting(false);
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
            await closePlannerShare(shareCode, {
                participantId: shareParticipantId,
            });
            if (!isCurrent()) {
                return;
            }
            generations.next();
            removeStoredItem(`plannerShareParticipant:${shareCode}`);
            setShareParticipantId("");
            setShareSession(null);
            setShareNotice("");
            setIsReconnecting(false);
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
            setError(
                shareError instanceof Error
                    ? shareError.message
                    : "Failed to update shared planner details.",
            );
        } finally {
            setIsSharingBusy(false);
        }
    };

    return {
        applySharedSession,
        captureShareGeneration: generations.capture,
        runSharedWrite: generations.runWrite,
        isPopout,
        isReconnecting,
        isSharedMode,
        isShareHost,
        isSharingBusy,
        joinSharedPlanner,
        leaveSharedPlannerSession,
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

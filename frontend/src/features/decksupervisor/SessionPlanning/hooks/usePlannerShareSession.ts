import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Location, NavigateFunction } from "react-router-dom";
import { getStoredItem, removeStoredItem, setStoredItem } from "../../../../lib/storage/browserStorage";
import {
    plannerSharesApi,
    type PlannerShareMutationBase,
    type PlannerShareMutationResponse,
    type PlannerSharePollResponse,
} from "../../../../lib/serverApi";
import {
    createRoomSyncCoordinator,
    getRoomIdentityEpoch,
    startRoomPoll,
    subscribeRoomIdentityEpoch,
} from "../../../../state/api/planning/plannerRoom";
import type { PlannerDataset, PlannerShareSession } from "../../../../types/planner";
import { isConflictError } from "../../session-management/utils/swimmingSessions";

type UsePlannerShareSessionArgs = {
    location: Location;
    navigate: NavigateFunction;
    localDataset: PlannerDataset | null;
    setError: (error: string) => void;
    accountId: string | null;
};

type Membership = {
    accountId: string;
    code: string;
    participantId: string;
    session: PlannerShareSession | null;
};

type SharedMutation = (
    code: string,
    base: PlannerShareMutationBase,
) => Promise<PlannerShareMutationResponse>;

function participantKey(code: string) {
    return `plannerShareParticipant:${code}`;
}

// Only creation returns a link. Later snapshots use the requested room's code.
// A conditional poll can omit the roster while still refreshing members and host rights.
function readSession(
    response: PlannerSharePollResponse,
    code: string,
    pathname: string,
    previous: PlannerShareSession | null,
): PlannerShareSession {
    const dataset = response?.unchanged && previous?.version === response.version
        ? previous?.dataset
        : response?.dataset;
    if (!dataset || !Array.isArray(response.participants) || !Number.isInteger(response.version) || response.version < 1 ||
        (response.code && response.code !== code)) {
        throw new Error("The shared planner returned an incomplete snapshot.");
    }
    return {
        code,
        shareUrl: response.shareUrl ?? previous?.shareUrl ??
            `${window.location.origin}${pathname}?share=${encodeURIComponent(code)}`,
        hostParticipantId: response.hostParticipantId,
        locationOverrides: response.locationOverrides ?? {},
        callbackPhoneNumber: response.callbackPhoneNumber ?? "",
        ccEmail: response.ccEmail ?? "",
        expiresAt: response.expiresAt,
        participants: response.participants,
        dataset,
        version: response.version,
    };
}

export function usePlannerShareSession({
    location,
    navigate,
    localDataset,
    setError,
    accountId,
}: UsePlannerShareSessionArgs) {
    const searchParams = new URLSearchParams(location.search);
    const shareCode = searchParams.get("share")?.trim().toUpperCase() ?? "";
    const isPopout = searchParams.get("popout") === "1";
    const { pathname } = location;
    const identityEpoch = useSyncExternalStore(
        subscribeRoomIdentityEpoch,
        getRoomIdentityEpoch,
    );
    const [generations] = useState(createRoomSyncCoordinator);

    // Keep the latest snapshot available to the poll loop without restarting it on every edit.
    const latest = useRef<Membership | null>(null);
    const [membership, setMembership] = useState<Membership | null>(null);
    const remember = useCallback((next: Membership | null) => {
        latest.current = next;
        setMembership(next);
    }, []);
    const room = membership?.accountId === accountId && membership.code === shareCode
        ? membership : null;
    const shareParticipantId = room?.participantId ?? "";
    const shareSession = room?.session ?? null;
    const isShareHost = Boolean(shareSession && shareSession.hostParticipantId === shareParticipantId);

    const [shareDisplayName, setShareDisplayName] = useState("");
    const [shareLocationOverrides, setShareLocationOverrides] = useState<Record<string, string>>({});
    const [sharePhoneNumber, setSharePhoneNumber] = useState("");
    const [shareCcEmail, setShareCcEmail] = useState("");
    const [shareAllowedAccountIds, setShareAllowedAccountIds] = useState<string[]>([]);
    const [isReconnecting, setIsReconnecting] = useState(false);
    const [isSharingBusy, setIsSharingBusy] = useState(false);
    const [shareConflict, setShareConflict] = useState(false);

    const resetRoom = useCallback(() => {
        generations.next();
        remember(null);
        setShareLocationOverrides({});
        setSharePhoneNumber("");
        setShareCcEmail("");
        setShareAllowedAccountIds([]);
        setIsReconnecting(false);
        setIsSharingBusy(false);
        setShareConflict(false);
    }, [generations, remember]);

    const clearPrivateShare = useCallback(() => {
        if (latest.current) removeStoredItem(participantKey(latest.current.code));
        resetRoom();
        setShareDisplayName("");
    }, [resetRoom]);

    // A change of account or a locked workspace invalidates both pending operations and private inputs.
    const previousIdentity = useRef({ accountId, identityEpoch });
    useEffect(() => {
        const previous = previousIdentity.current;
        previousIdentity.current = { accountId, identityEpoch };
        if (previous.accountId !== accountId || previous.identityEpoch !== identityEpoch) {
            clearPrivateShare();
        }
    }, [accountId, identityEpoch, clearPrivateShare]);

    useEffect(() => {
        if (latest.current && latest.current.code !== shareCode) resetRoom();
        if (accountId && shareCode && !latest.current) {
            const participantId = getStoredItem(participantKey(shareCode));
            if (participantId) remember({ accountId, code: shareCode, participantId, session: null });
        }
    }, [accountId, shareCode, remember, resetRoom]);

    // A response for a previous room, participant or account must never update this view.
    useEffect(() => {
        setIsSharingBusy(false);
        setShareConflict(false);
        return () => { generations.next(); };
    }, [generations, shareCode, shareParticipantId, accountId, identityEpoch]);

    const applySnapshot = useCallback((
        member: Membership,
        response: PlannerSharePollResponse,
    ) => {
        if (member.session && response?.version < member.session.version) return;
        const session = readSession(response, member.code, pathname, member.session);
        remember({ ...member, session });
        // Host edits to the contact fields may still be unsaved when the next poll returns.
        if (session.hostParticipantId !== member.participantId) {
            setShareLocationOverrides(session.locationOverrides);
            setSharePhoneNumber(session.callbackPhoneNumber);
            setShareCcEmail(session.ccEmail);
        }
        setShareConflict(false);
        setIsReconnecting(false);
        setError("");
    }, [pathname, remember, setError]);

    useEffect(() => {
        if (!accountId || !shareCode || !shareParticipantId) return;
        return startRoomPoll({
            coordinator: generations,
            read: () => plannerSharesApi.poll(
                shareCode,
                shareParticipantId,
                latest.current?.session?.version ?? 0,
            ),
            onResult: (response) => {
                if (latest.current) applySnapshot(latest.current, response);
            },
            onFailure: (error, transient) => {
                if (transient) {
                    setIsReconnecting(true);
                    const detail = error instanceof Error && error.message ? ` (${error.message})` : "";
                    setError(`Connection interrupted — reconnecting to shared planner...${detail}`);
                    return;
                }
                clearPrivateShare();
                setError(error instanceof Error ? error.message : "Failed to load shared planner.");
            },
        });
    }, [accountId, applySnapshot, clearPrivateShare, generations, shareCode, shareParticipantId, setError]);

    const syncQueryParams = (nextShareCode: string) => {
        const nextParams = new URLSearchParams(location.search);
        if (nextShareCode) nextParams.set("share", nextShareCode);
        else nextParams.delete("share");
        const nextSearch = nextParams.toString();
        navigate({ pathname, search: nextSearch ? `?${nextSearch}` : "" }, { replace: true });
    };

    const enterRoom = async (action: "create" | "join") => {
        if (!accountId || accountId !== previousIdentity.current.accountId || isSharingBusy || latest.current) return;
        const creating = action === "create";
        if (creating ? !localDataset || shareCode : !shareCode) return;
        const isCurrent = generations.capture();
        setIsSharingBusy(true);
        try {
            const response = creating && localDataset
                ? await plannerSharesApi.create({
                    dataset: localDataset,
                    displayName: shareDisplayName.trim() || "Host",
                    allowedAccountIds: shareAllowedAccountIds,
                    locationOverrides: shareLocationOverrides,
                    callbackPhoneNumber: sharePhoneNumber.trim(),
                    ccEmail: shareCcEmail.trim(),
                })
                : await plannerSharesApi.join(shareCode, {
                    displayName: shareDisplayName.trim() || "Guest",
                });
            if (!isCurrent()) return;
            const code = creating ? response.code : shareCode;
            const { participantId } = response;
            if (!code || !participantId) throw new Error("Missing shared planner membership.");
            applySnapshot({ accountId, code, participantId, session: null }, response);
            setStoredItem(participantKey(code), participantId);
            if (creating) syncQueryParams(code);
        } catch (error) {
            if (!isCurrent()) return;
            const action = creating ? "start" : "join";
            setError(error instanceof Error ? error.message : `Failed to ${action} shared planner.`);
        } finally {
            if (isCurrent()) setIsSharingBusy(false);
        }
    };

    const sameMember = () => latest.current?.accountId === accountId &&
        latest.current.code === shareCode && latest.current.participantId === shareParticipantId;

    const exitRoom = async (action: "close" | "leave") => {
        const closing = action === "close";
        if (!room) {
            if (!closing) syncQueryParams("");
            return;
        }
        if (!sameMember() || (closing && !isShareHost)) return;
        // Leave always detaches locally. A failed host close keeps the room and its poll loop active.
        if (!closing) generations.next();
        const isCurrent = generations.capture();
        setIsSharingBusy(true);
        try {
            if (closing) await plannerSharesApi.close(shareCode, shareParticipantId);
            else await plannerSharesApi.leave(shareCode, shareParticipantId);
            if (isCurrent()) setError("");
        } catch (error) {
            if (!isCurrent()) return;
            const action = closing ? "stop" : "leave";
            setError(error instanceof Error ? error.message : `Failed to ${action} shared planner.`);
            if (closing) return;
        } finally {
            if (isCurrent()) setIsSharingBusy(false);
        }
        if (!isCurrent()) return;
        clearPrivateShare();
        syncQueryParams("");
    };

    const runSharedWrite = async (mutate: SharedMutation, fallbackError: string) => {
        if (!room?.session || !sameMember()) return false;
        try {
            const outcome = await generations.runWrite(
                (version) => mutate(shareCode, { participantId: shareParticipantId, version }),
                room.session.version,
            );
            if (!outcome || !latest.current) return false;
            applySnapshot(latest.current, outcome);
            return true;
        } catch (error) {
            if (isConflictError(error)) {
                setShareConflict(true);
                setError("Shared planner changed elsewhere (409). Sync latest changes and try again.");
            } else {
                setError(error instanceof Error ? error.message : fallbackError);
            }
            return false;
        }
    };

    const saveSharedDetails = async () => {
        if (!isShareHost) return;
        const isCurrent = generations.capture();
        setIsSharingBusy(true);
        try {
            await runSharedWrite((code, base) => plannerSharesApi.details(code, {
                ...base,
                locationOverrides: shareLocationOverrides,
                callbackPhoneNumber: sharePhoneNumber.trim(),
                ccEmail: shareCcEmail.trim(),
            }), "Failed to update shared planner details.");
        } finally {
            if (isCurrent()) setIsSharingBusy(false);
        }
    };

    const syncSharedPlanner = async () => {
        if (!room || !sameMember()) return;
        const isCurrent = generations.capture();
        const canApply = generations.captureRead();
        setIsSharingBusy(true);
        try {
            const response = await plannerSharesApi.poll(shareCode, shareParticipantId, 0);
            if (!canApply() || !latest.current) return;
            applySnapshot(latest.current, response);
        } catch (error) {
            if (!canApply()) return;
            setError(error instanceof Error ? error.message : "Failed to sync shared planner.");
        } finally {
            if (isCurrent()) setIsSharingBusy(false);
        }
    };

    const host = shareSession?.participants.find((participant) => participant.isHost);
    const hostNotice = isShareHost
        ? "You are hosting this shared planner."
        : `${host?.displayName ?? "Someone"} is hosting this shared planner.`;

    return {
        clearPrivateShare,
        captureShareGeneration: generations.capture,
        runSharedWrite,
        isPopout,
        isReconnecting,
        isSharedMode: Boolean(shareSession),
        isShareHost,
        isSharingBusy,
        shareConflict,
        syncSharedPlanner,
        joinSharedPlanner: () => enterRoom("join"),
        leaveSharedPlannerSession: () => exitRoom("leave"),
        shareAllowedAccountIds,
        setShareAllowedAccountIds,
        shareCode,
        shareDisplayName,
        shareLocationOverrides,
        shareNotice: shareSession ? hostNotice + (isReconnecting ? " Reconnecting..." : "") : "",
        shareParticipantId,
        sharePhoneNumber,
        shareCcEmail,
        shareSession,
        saveSharedDetails,
        startSharing: () => enterRoom("create"),
        stopSharing: () => exitRoom("close"),
        syncQueryParams,
        setShareDisplayName,
        setShareLocationOverrides,
        setSharePhoneNumber,
        setShareCcEmail,
    };
}

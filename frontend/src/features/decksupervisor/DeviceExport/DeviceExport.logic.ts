import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";
import { useAuth } from "../../../app/providers/AuthContext";
import { useCurrentSession } from "../../../app/hooks/useCurrentSession";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { getStorageScope, onStorageScopeChanged } from "../../../lib/storage/storageScope";
import { selectDeviceExportGate } from "../../../state/api/devices/deviceExport";
import { getSessionRole } from "../../../shared/session/sessionAccess";
import type { RootState } from "../../../state/types";

const NO_SUBSCRIBE = () => () => {};

export function useDeviceExportLogic() {
    const {
        isGuest,
        user,
        capabilities,
        workflowCapabilities,
        loading: authLoading,
        profileLoadFailed,
    } = useAuth();
    const scope = useSyncExternalStore(onStorageScopeChanged, getStorageScope);
    const workspace = usePrivateWorkspace();
    const store = useContext(ReactReduxContext)?.store;
    const gateSnapshot = useSyncExternalStore(store ? store.subscribe : NO_SUBSCRIBE, () =>
        store ? JSON.stringify(selectDeviceExportGate(store.getState() as RootState)) : "",
    );
    const gate = gateSnapshot
        ? (JSON.parse(gateSnapshot) as ReturnType<typeof selectDeviceExportGate>)
        : null;

    // A missing account response cannot opt a signed-in user into local downloads.
    // Wait until the selected identity, storage and real workspace agree.
    const pending = authLoading || (gate && !gate.ready);
    const guest = isGuest === true && !user && !capabilities && scope === "guest";
    const account =
        isGuest === false &&
        !!user?.id &&
        scope === user.id &&
        capabilities?.accountId === user.id &&
        capabilities.emailConfirmed === true &&
        (workflowCapabilities?.supervisor === true || workflowCapabilities?.instructor === true);
    const verified =
        !pending && !profileLoadFailed && (guest || account) && (!gate || gate.authenticated === account);
    const unlocked =
        !!workspace.workspace &&
        !workspace.isLocked &&
        workspace.state === "unlocked" &&
        workspace.isGuest === guest &&
        workspace.accountId === (user?.id ?? null);
    const { session, sessionId, loading, access, detail } = useCurrentSession({
        enabled: verified && unlocked,
    });

    if (pending) return { view: "loading" as const };
    if (!verified) return { view: "blocked" as const };
    if (!unlocked) return { view: "locked" as const, preparing: workspace.state === "preparing" };
    if (
        loading ||
        (session && session.id !== sessionId) ||
        (gate?.session.kind === "selected" && gate.session.id.toLowerCase() !== sessionId?.toLowerCase())
    ) {
        return { view: "loading" as const };
    }
    if (!session || !sessionId) return { view: "empty" as const };

    const key = `${gate?.generation ?? 0}:${scope}:${sessionId}`;
    if (guest && access.mode === "guest") {
        return { view: "guest" as const, key, session, onClear: workspace.onClear };
    }
    if (
        account &&
        detail?.session.id === sessionId &&
        detail.access.mode === access.mode &&
        ["responsible", "oversight", "linked", "covering"].includes(access.mode)
    ) {
        // Supervisor coverage can span only part of the session and grants no
        // setup read. Keep a simultaneous teaching assignment scoped to its classes.
        if (access.mode === "covering" && detail.access.supervisorWindowEnd) {
            const teaching = detail.access.linked || Date.parse(detail.access.instructorWindowEnd ?? "") > Date.now();
            if (!teaching) return { view: "coverage" as const };
            const classes = detail.classes.filter(row => row.assigned === true);
            return { view: "private" as const, key, sessionId, detail: { ...detail, classes }, supervisor: false };
        }
        const role = getSessionRole({ ...detail.session, ...detail.access, access: access.mode });
        const supervisor = workflowCapabilities?.supervisor === true &&
            (role === "Supervisor" || role === "Oversight");
        return { view: "private" as const, key, sessionId, detail, supervisor };
    }
    return { view: "blocked" as const };
}

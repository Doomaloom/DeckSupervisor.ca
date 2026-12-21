import { useContext, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";

import { useDataVersion } from "../../../lib/api/useDataVersion";
import { useAuth } from "../../../app/providers/AuthContext";

import { useCurrentSession } from "../../../app/hooks/useCurrentSession";

import { getStorageScope, onStorageScopeChanged } from "../../../lib/storage/storageScope";
import { selectDeviceExportGate } from "../../../state/api/devices/deviceExport";
import type { RootState } from "../../../state/types";

const NO_SUBSCRIBE = () => () => {};

export const panel =
    "rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md max-sm:p-4";

export const message = (error: unknown) =>
    error instanceof Error
        ? error.message
        : "Unable to prepare the export. Please try again.";
export function useDeviceExportLogic() {
    const { isGuest, user, legacyAccount, capabilities, workflowCapabilities, loading: authLoading } = useAuth();
    const scope = useSyncExternalStore(onStorageScopeChanged, getStorageScope);
    const store = useContext(ReactReduxContext)?.store;
    const gateSnapshot = useSyncExternalStore(
        store ? store.subscribe : NO_SUBSCRIBE,
        () => (store ? JSON.stringify(selectDeviceExportGate(store.getState() as RootState)) : ""),
    );
    const gate = gateSnapshot
        ? (JSON.parse(gateSnapshot) as ReturnType<typeof selectDeviceExportGate>)
        : null;
    const version = useDataVersion(`${gate?.generation ?? 0}:${user?.id ?? "guest"}`);
    const verified = !authLoading && (!gate || (gate.ready && gate.authenticated === !isGuest)) &&
        (isGuest
            ? version === "legacy" && !user && scope === "guest" && capabilities === undefined
            : user?.id && scope === user.id && (
                (version === "legacy" && legacyAccount && capabilities === undefined) ||
                (version === "rebuilt" && capabilities?.accountId === user.id &&
                    capabilities.emailConfirmed === true &&
                    (workflowCapabilities?.supervisor === true || workflowCapabilities?.instructor === true))
            ));
    const { session, sessionId, loading, access, detail } = useCurrentSession({ enabled: Boolean(verified) });
    if (authLoading || version === "loading" || (gate && !gate.ready)) {
        return { view: "loading" as const };
    }
    if (!verified) return { view: "blocked" as const };
    if (
        loading ||
        (session && session.id !== sessionId) ||
        (gate?.ready &&
            gate.authenticated &&
            gate.session.kind === "selected" &&
            sessionId &&
            gate.session.id.toLowerCase() !== sessionId.toLowerCase())
    ) {
        return { view: "loading" as const };
    }
    if (!session || !sessionId) {
        return { view: "empty" as const };
    }
    const allowed = version === "rebuilt"
        ? ["responsible", "oversight", "linked", "covering"]
        : isGuest ? ["guest"] : ["owner", "shared"];
    if (!allowed.includes(access?.mode)) return { view: "blocked" as const };
    return {
        view: "ready" as const,
        version,
        detail,
        scope,
        sessionId,
        session,
        isGuest,
        generation: gate?.generation ?? 0,
        userId: user?.id ?? "",
    };

}

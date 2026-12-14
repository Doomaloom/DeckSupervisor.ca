import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { ReactReduxContext } from "react-redux";

import { useAuth } from "../../../app/AuthContext";

import { useCurrentSession } from "../../../app/useCurrentSession";

import { getStorageScope, onStorageScopeChanged } from "../../../lib/storage/storageScope";
import { selectDeviceExportGate } from "../../../state/api/deviceExport";
import type { RootState } from "../../../state/types";

const NO_SUBSCRIBE = () => () => {};

export const panel =
    "rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md max-sm:p-4";

export const message = (error: unknown) =>
    error instanceof Error
        ? error.message
        : "Unable to prepare the export. Please try again.";
export function useDeviceExportLogic() {
    const { session, sessionId, loading } = useCurrentSession();
    const { isGuest, user } = useAuth();
    const [scope, setScope] = useState(getStorageScope);
    const store = useContext(ReactReduxContext)?.store;
    const hasStore = Boolean(store);
    const gateSnapshot = useSyncExternalStore(
        store ? store.subscribe : NO_SUBSCRIBE,
        () => (store ? JSON.stringify(selectDeviceExportGate(store.getState() as RootState)) : ""),
    );
    const gate = gateSnapshot
        ? (JSON.parse(gateSnapshot) as ReturnType<typeof selectDeviceExportGate>)
        : null;
    useEffect(() => onStorageScopeChanged(setScope), []);
    if (
        loading ||
        (session && session.id !== sessionId) ||
        (hasStore && gate && !gate.ready) ||
        (hasStore &&
            gate?.ready &&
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
    return {
        view: "ready" as const,
        scope,
        sessionId,
        session,
        isGuest,
        generation: gate?.generation ?? 0,
        userId: user?.id ?? "",
    };

}

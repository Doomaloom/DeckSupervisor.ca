import { useEffect, useSyncExternalStore } from "react";
import { LegacyRegistryMigration } from "../../features/decksupervisor/DeviceExport/LegacyRegistryMigration";
import { clearExportRegistries } from "../../features/decksupervisor/DeviceExport/services/exportStorage";
import { getStorageScope, onStorageScopeChanged } from "../../lib/storage/storageScope";
import { useAuth } from "./AuthContext";
import { usePrivateWorkspace } from "./PrivateWorkspaceContext";

export function ExportRegistryLifecycle() {
    const { user, isGuest, loading, profile, registerBeforeSignOut } = useAuth();
    const workspace = usePrivateWorkspace();
    const scope = useSyncExternalStore(onStorageScopeChanged, getStorageScope);
    useEffect(() => {
        const off = workspace.onClear(clearExportRegistries);
        const unregister = registerBeforeSignOut?.(clearExportRegistries);
        return () => {
            off();
            unregister?.();
            clearExportRegistries();
        };
    }, [scope, workspace.workspace, workspace.onClear, registerBeforeSignOut]);

    if (loading || workspace.state !== "unlocked" || workspace.isGuest !== isGuest) return null;
    if (isGuest ? user || scope !== "guest" :
        !user || scope !== user.id || workspace.accountId !== user.id || profile?.id !== user.id) {
        return null;
    }
    return <LegacyRegistryMigration key={scope} ownerScope={scope} />;
}

import { useEffect, useState } from "react";
import { useDay } from "../../../../app/providers/DayContext";
import { useSessionStoreView } from "../../../../state/api/sessions/sessionsScope";
import { clearCurrentSessionId, getCurrentSessionId, onCurrentSessionChanged, setCurrentSessionId, } from "../../../../lib/storage/sessionStorage";
import { onStorageScopeChanged } from "../../../../lib/storage/storageScope";

export function useCurrentSessionScopeSync() {
    const { setSelectedDay } = useDay();
    const [facadeSessionId, setCurrentSessionIdState] = useState(() =>
        getCurrentSessionId()
    );
    // Reader: the store selection once it is ready (and can represent the selection), else the facade's own
    // value. The writers below are unchanged: they still write storage once and emit once.
    const store = useSessionStoreView();
    const currentSessionId = store.ready && store.session.kind === "selected" ? store.session.id : facadeSessionId;
    const [scopeVersion, setScopeVersion] = useState(0);

    useEffect(() => {
        const unsubscribe = onCurrentSessionChanged((id) => {
            setCurrentSessionIdState(id);
        });
        return unsubscribe;
    }, []);

    useEffect(() => {
        return onStorageScopeChanged(() => {
            setCurrentSessionIdState(getCurrentSessionId());
            setScopeVersion((version) => version + 1);
        });
    }, []);

    const refreshScope = () => {
        setCurrentSessionIdState(getCurrentSessionId());
        setScopeVersion((version) => version + 1);
    };

    const resetCurrentSessionScope = () => {
        clearCurrentSessionId();
        setCurrentSessionIdState("");
        setSelectedDay("");
    };

    const selectSessionAndSyncDay = (
        sessionId: string,
        sessionDay?: string | null,
    ) => {
        setCurrentSessionId(sessionId);
        setCurrentSessionIdState(sessionId);
        setSelectedDay(sessionDay?.trim() ?? "");
    };

    return {
        currentSessionId,
        scopeVersion,
        refreshScope,
        resetCurrentSessionScope,
        selectSessionAndSyncDay,
    };
}

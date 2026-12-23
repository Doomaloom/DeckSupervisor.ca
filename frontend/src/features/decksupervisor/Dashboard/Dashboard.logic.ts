import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCsvImportFlow } from "../../../app/csv-import/CsvImportFlowContext";
import { loadSessions, type StoredSessionEntry } from "../../../lib/storage/sessionStorage";
import { getStorageScope } from "../../../lib/storage/storageScope";
import { useCurrentSessionScopeSync } from "../session-management/hooks/useCurrentSessionScopeSync";
import { useNewSessionForm } from "../session-management/hooks/useNewSessionForm";

export function useGuestDashboard() {
    const navigate = useNavigate();
    const { requestCsvFile } = useCsvImportFlow();
    const [activePanel, setActivePanel] = useState<"options" | "new-session" | "select-session">("options");
    const scope = useCurrentSessionScopeSync();
    const newSessionForm = useNewSessionForm(scope);

    function selectSession(session: StoredSessionEntry) {
        if (getStorageScope() !== "guest") return;
        scope.selectSessionAndSyncDay(session.id, session.sessionDay);
        navigate("/manage-sessions");
    }

    return {
        activePanel,
        setActivePanel,
        requestCsvFile,
        newSessionForm,
        currentSessionId: scope.currentSessionId,
        sessions: activePanel === "select-session" && getStorageScope() === "guest" ? loadSessions() : [],
        selectSession,
    };
}

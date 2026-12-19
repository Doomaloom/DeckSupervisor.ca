import { useSyncExternalStore } from "react";
import { getCurrentSessionId, onCurrentSessionChanged } from "../../../lib/storage/sessionStorage";

export function useSelectedSession() {
    return useSyncExternalStore(onCurrentSessionChanged, getCurrentSessionId);
}

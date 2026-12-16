import { useEffect, useMemo, useRef, useState } from "react";
import { isSupersededRead, loadMySessions, loadSharedSessionsToday } from "../../../../state/api/sessions/sessionsLoader";
import { useSessionLoaderScope } from "../../../../state/api/sessions/sessionsScope";
import { loadSessions } from "../../../../lib/storage/sessionStorage";
import { getTorontoDate } from "../../../../lib/torontoDate";
import type { DbSessionEntry, SharedSessionEntry } from "../types";
import { sortDbSessionsByStartDateDesc, sortLocalSessionsByStartDateDesc, } from "../utils/sessionIdentity";

type UseSessionSelectionDataParams = {
    isGuest: boolean;
    user: { id: string } | null;
    scopeVersion: number;
    activePanel: "options" | "new-session" | "select-session";
};

export function useSessionSelectionData({
    isGuest,
    user,
    scopeVersion,
    activePanel,
}: UseSessionSelectionDataParams) {
    const scopeOf = useSessionLoaderScope(user?.id);
    const [dbSessions, setDbSessions] = useState<DbSessionEntry[]>([]);
    const [sharedSessions, setSharedSessions] = useState<SharedSessionEntry[]>(
        [],
    );

    const sessions = useMemo(() => {
        if (isGuest) {
            return sortLocalSessionsByStartDateDesc(loadSessions());
        }
        return sortDbSessionsByStartDateDesc(dbSessions);
    }, [activePanel, dbSessions, isGuest, scopeVersion]);

    // The user the lists in state belong to: a list of another account is dropped when the next read starts.
    const listsFor = useRef<string | null>(null);
    useEffect(() => {
        if (isGuest || !user) {
            return;
        }
        const owner = user.id.toLowerCase();
        if (listsFor.current !== null && listsFor.current !== owner) {
            setDbSessions([]);
            setSharedSessions([]);
        }
        listsFor.current = owner;
        let active = true;
        const loadSessionsFromDb = async () => {
            try {
                const data = await loadMySessions(scopeOf());
                if (!active) return;
                setDbSessions((data.sessions ?? []) as DbSessionEntry[]);
            } catch (error) {
                if (isSupersededRead(error)) {
                    if (active) setDbSessions([]);
                    return;
                }
                throw error;
            }
        };
        void loadSessionsFromDb();
        return () => {
            active = false;
        };
    }, [isGuest, scopeVersion, user]);

    useEffect(() => {
        if (isGuest || !user) {
            return;
        }
        let active = true;
        const loadShared = async () => {
            const today = getTorontoDate();
            try {
                const data = await loadSharedSessionsToday(scopeOf());
                if (!active) return;
                setSharedSessions(
                    (data.sharedSessions ?? []).filter(
                        (item: SharedSessionEntry) => item.share_date === today,
                    ) as SharedSessionEntry[],
                );
            } catch (error) {
                if (isSupersededRead(error)) {
                    if (active) setSharedSessions([]);
                    return;
                }
                throw error;
            }
        };
        void loadShared();
        return () => {
            active = false;
        };
    }, [isGuest, user]);

    return {
        sessions,
        sharedSessions,
    };
}

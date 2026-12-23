import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState, } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../../../app/providers/AuthContext";
import { type InstructorClass, type InstructorSession, } from "../../../lib/serverApi";
import { type InstructorReads, isIgnorableRead, useInstructorReads } from "./useInstructorReads";
import { InstructorOpeningContext } from "./instructorOpening";

function useSessionState(accountId: string, reads: InstructorReads) {
    const { capabilities } = useAuth();
    const location = useLocation();
    const [sessions, setSessions] = useState<InstructorSession[]>([]);
    const [sessionId, setSessionId] = useState("");
    const [classes, setClasses] = useState<InstructorClass[]>([]);
    const [sessionsLoading, setSessionsLoading] = useState(true);
    const [classesLoading, setClassesLoading] = useState(false);
    const [classesForSession, setClassesForSession] = useState("");
    const [sessionError, setSessionError] = useState("");
    const [classError, setClassError] = useState("");
    const [retry, setRetry] = useState(0);
    const [accessRevision, setAccessRevision] = useState(0);
    const currentAccessRevision = useRef(0);
    const lastExpiredOnArrival = useRef(0);
    const processedLocation = useRef("");
    const requestedSession = new URLSearchParams(location.search).get(
        "session",
    );
    const initialSession = useRef(requestedSession);
    const takeOpening = useContext(InstructorOpeningContext);
    // Consumed once when this response selects its session. A later change
    // of selection always checks assignments again, even when switching back.
    const snapshot = useRef<{ id: string; classes: InstructorClass[] } | null>(null);

    const reloadCoverage = useCallback(() => {
        currentAccessRevision.current += 1;
        setSessionsLoading(true);
        setSessions([]);
        setClasses([]);
        setClassesForSession("");
        setAccessRevision(currentAccessRevision.current);
    }, []);

    useEffect(() => {
        setSessionsLoading(true);
        snapshot.current = null;
        // Not allowed to read yet (the store has not resolved identity): keep the loading state.
        if (reads.key === "wait") return;
        let active = true;
        setSessionError("");
        // Ask for the selected classes with the schedule. A remembered ID
        // is a hint only, and the fresh session list still decides membership.
        const classesFor = sessionId || initialSession.current ||
            sessionStorage.getItem(`instructor-session:${accountId}`) || "";
        async function loadSchedule() {
            if (takeOpening && classesFor && !accessRevision && !retry) {
                // StrictMode can discard the first mount before the next microtask.
                // Only the surviving visit may consume the CSV handoff.
                await Promise.resolve();
                if (!active) return;
                const opening = takeOpening();
                if (opening?.imported && opening.account === capabilities &&
                    opening.account.accountId === accountId && String(opening.generation) === reads.key &&
                    opening.sessionId === requestedSession && opening.sessionId === classesFor) {
                    return opening.schedule;
                }
            }
            return reads.sessions(accessRevision, classesFor);
        }
        loadSchedule().then(response => {
            if (!response || !active || currentAccessRevision.current !== accessRevision) return;
            const { sessions: list, classes } = response;
            const now = Date.now();
            const expired = Math.max(0, ...list.map((session) => Date.parse(session.windowEnd ?? ""))
                .filter((deadline) => deadline <= now));
            if (expired > lastExpiredOnArrival.current) {
                lastExpiredOnArrival.current = expired;
                reloadCoverage();
                return;
            }
            const visible = list.filter((session) => !session.windowEnd || now < Date.parse(session.windowEnd));
            if (classes && classesFor && visible.some(s => s.id === classesFor)) {
                snapshot.current = { id: classesFor, classes };
            }
            setSessions(visible);
            setSessionId((current) => {
                const preferred = current || classesFor;
                return visible.some((session) => session.id === preferred) ? preferred : "";
            });
            setSessionsLoading(false);
        }).catch((e) => {
            if (active && currentAccessRevision.current === accessRevision && !isIgnorableRead(e)) {
                setSessionError(e.message);
                setSessionsLoading(false);
            }
        });
        return () => {
            active = false;
        };
    }, [accountId, retry, reads.key, accessRevision, reloadCoverage]);

    useEffect(() => {
        const next = Math.min(...sessions.map((session) =>
            session.windowEnd ? Date.parse(session.windowEnd) : Infinity
        ));
        if (!Number.isFinite(next)) return;

        let timer: number;
        const expire = () => {
            const wait = next - Date.now();
            if (wait > 0) {
                timer = window.setTimeout(expire, Math.min(wait, 2_147_483_647));
                return;
            }
            reloadCoverage();
        };
        expire();
        return () => window.clearTimeout(timer);
    }, [sessions, reloadCoverage]);

    // Apply a deep link once per navigation, rather than restoring its session on every render.
    useEffect(() => {
        if (
            sessionsLoading || sessionError ||
            processedLocation.current === location.key
        ) return;
        processedLocation.current = location.key;
        if (requestedSession) {
            const next = sessions.some((s) => s.id === requestedSession)
                ? requestedSession
                : "";
            if (next !== sessionId) {
                setClasses([]);
                setSessionId(next);
            }
        }
    }, [
        location.key,
        requestedSession,
        sessions,
        sessionsLoading,
        sessionError,
        sessionId,
    ]);

    useEffect(() => {
        if (sessionsLoading || sessionError) return;
        if (sessionId) {
            sessionStorage.setItem(`instructor-session:${accountId}`, sessionId);
        } else sessionStorage.removeItem(`instructor-session:${accountId}`);
    }, [sessionId, accountId, sessionsLoading, sessionError]);

    const session = sessions.find((item) => item.id === sessionId);
    const selectedDeadline = session?.windowEnd;
    useEffect(() => {
        let active = true;
        setClasses([]);
        setClassError("");
        if (!sessionId || sessionsLoading || sessionError) {
            setClassesLoading(false);
            return;
        }
        const included = snapshot.current;
        snapshot.current = null;
        if (included?.id === sessionId && (!selectedDeadline || Date.now() < Date.parse(selectedDeadline))) {
            setClasses(included.classes);
            setClassesForSession(sessionId);
            setClassesLoading(false);
            return;
        }
        setClassesLoading(true);
        reads.classes(sessionId, accessRevision).then((list) => {
            const expired = selectedDeadline && Date.now() >= Date.parse(selectedDeadline);
            if (active && currentAccessRevision.current === accessRevision && !expired) {
                setClasses(list);
                setClassesForSession(sessionId);
                setClassesLoading(false);
            }
        })
            .catch((e) => {
                if (active && currentAccessRevision.current === accessRevision && !isIgnorableRead(e)) {
                    setClassError(e.message);
                    setClassesForSession(sessionId);
                    setClassesLoading(false);
                }
            });
        return () => {
            active = false;
        };
    }, [sessionId, sessionsLoading, sessionError, accessRevision, reads.key, selectedDeadline]);

    function selectSession(id: string) {
        if (id === sessionId || !sessions.some((s) => s.id === id)) return;
        setClasses([]);
        setClassesLoading(true);
        setSessionId(id);
    }
    const changingFromLink = processedLocation.current !== location.key &&
        !!requestedSession &&
        requestedSession !== sessionId;
    return {
        sessions,
        accessRevision,
        reloadCoverage,
        sessionId,
        classes,
        sessionsLoading,
        sessionError,
        loading: sessionsLoading || classesLoading || changingFromLink ||
            (!!sessionId && classesForSession !== sessionId && !sessionError),
        error: sessionError || classError,
        selectSession,
        refresh: () => setRetry((v) => v + 1),
        session,
    };
}

const InstructorSessionContext = createContext<
    ReturnType<typeof useSessionState> | null
>(null);
export function InstructorSessionProvider(
    { children }: { children: ReactNode },
) {
    const { user } = useAuth();
    const reads = useInstructorReads();
    if (!user) return null;

    // The store can advance its generation before the parent layout rerenders.
    // Remount the selection with its owner before reading or persisting any session IDs.
    return (
        <InstructorSessionScope key={`${user.id}:${reads.key}`} accountId={user.id} reads={reads}>
            {children}
        </InstructorSessionScope>
    );
}

function InstructorSessionScope({ accountId, reads, children }: {
    accountId: string;
    reads: InstructorReads;
    children: ReactNode;
}) {
    const state = useSessionState(accountId, reads);
    return (
        <InstructorSessionContext.Provider value={state}>
            {children}
        </InstructorSessionContext.Provider>
    );
}
export function useOptionalInstructorSession() {
    return useContext(InstructorSessionContext);
}
export function useInstructorSession() {
    const state = useOptionalInstructorSession();
    if (!state) {
        throw new Error(
            "Instructor session requires InstructorSessionProvider",
        );
    }
    return state;
}

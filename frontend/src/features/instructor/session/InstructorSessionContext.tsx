import { createContext, type ReactNode, useContext, useEffect, useRef, useState, } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../../../app/AuthContext";
import { type InstructorClass, type InstructorSession, } from "../../../lib/serverApi";
import { isIgnorableRead, useInstructorReads } from "./useInstructorReads";

function useSessionState() {
    const { user } = useAuth();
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
    const processedLocation = useRef("");
    const requestedSession = new URLSearchParams(location.search).get(
        "session",
    );
    const initialSession = useRef(requestedSession);
    const reads = useInstructorReads();

    useEffect(() => {
        setSessionsLoading(true);
        // Not allowed to read yet (the store has not resolved identity): keep the loading state.
        if (reads.key === "wait") return;
        let active = true;
        setSessionError("");
        const read = reads.sessions();
        read.promise.then((list) => {
            if (!active) return;
            setSessions(list);
            setSessionId((current) => {
                const preferred = current || initialSession.current ||
                    sessionStorage.getItem(`instructor-session:${user!.id}`);
                return list.some((s) => s.id === preferred)
                    ? preferred!
                    : "";
            });
            setSessionsLoading(false);
        }).catch((e) => {
            if (active && !isIgnorableRead(e)) {
                setSessionError(e.message);
                setSessionsLoading(false);
            }
        });
        return () => {
            active = false;
            read.release();
        };
    }, [user!.id, retry, reads.key]);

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
            sessionStorage.setItem(`instructor-session:${user!.id}`, sessionId);
        } else sessionStorage.removeItem(`instructor-session:${user!.id}`);
    }, [sessionId, user!.id, sessionsLoading, sessionError]);

    useEffect(() => {
        let active = true;
        setClasses([]);
        setClassError("");
        if (!sessionId || sessionsLoading || sessionError) {
            setClassesLoading(false);
            return;
        }
        setClassesLoading(true);
        reads.classes(sessionId).then((list) => {
            if (active) {
                setClasses(list);
                setClassesForSession(sessionId);
                setClassesLoading(false);
            }
        })
            .catch((e) => {
                if (active && !isIgnorableRead(e)) {
                    setClassError(e.message);
                    setClassesForSession(sessionId);
                    setClassesLoading(false);
                }
            });
        return () => {
            active = false;
        };
    }, [sessionId, sessionsLoading, sessionError]);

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
        sessionId,
        classes,
        sessionsLoading,
        sessionError,
        loading: sessionsLoading || classesLoading || changingFromLink ||
            (!!sessionId && classesForSession !== sessionId && !sessionError),
        error: sessionError || classError,
        selectSession,
        refresh: () => setRetry((v) => v + 1),
        session: sessions.find((s) => s.id === sessionId),
    };
}

const InstructorSessionContext = createContext<
    ReturnType<typeof useSessionState> | null
>(null);
export function InstructorSessionProvider(
    { children }: { children: ReactNode },
) {
    const state = useSessionState();
    return (
        <InstructorSessionContext.Provider value={state}>
            {children}
        </InstructorSessionContext.Provider>
    );
}
export function useInstructorSession() {
    const state = useContext(InstructorSessionContext);
    if (!state) {
        throw new Error(
            "Instructor session requires InstructorSessionProvider",
        );
    }
    return state;
}

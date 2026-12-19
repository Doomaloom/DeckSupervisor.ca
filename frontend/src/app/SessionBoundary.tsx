import { type ReactNode, useContext, useEffect, useState } from "react";
import { Link, useLocation, useMatch } from "react-router-dom";
import { useOptionalInstructorSession } from "../features/instructor/session/InstructorSessionContext";
import { getCurrentSessionId, setCurrentSessionId } from "../lib/storage/sessionStorage";
import { loadRostersFromWorkspace } from "../shared/rosters/privateRoster";
import { useCsvImportFlow } from "./csv-import/CsvImportFlowContext";
import { useAuth } from "./providers/AuthContext";
import { usePrivateWorkspace } from "./providers/PrivateWorkspaceContext";
import { NavigationSessionContext } from "./layout/useNavigationSession";
import { isSessionPage } from "./layout/GroupedNavigation";

const teachingPages = new Set([
    "/instructor/my-classes", "/instructor/lesson-plans", "/instructor/print", "/instructor/attendance",
]);

// Home handles normal entry. This also protects a resumed tab, deep link or
// session switch, where a different session's locally loaded data isn't enough.
export function SessionBoundary({ children }: { children: ReactNode }) {
    const { pathname, search } = useLocation();
    const { capabilities, user, isGuest, loading, workflowCapabilities } = useAuth();
    const navigation = useContext(NavigationSessionContext);
    const instructor = useOptionalInstructorSession();
    const path = (useMatch("/*")?.pathname ?? pathname).toLowerCase().replace(/\/+$/, "");
    const teaching = teachingPages.has(path);
    const shared = path === "/device-exports";
    const query = new URLSearchParams(search);
    const create = path === "/manage-sessions" && query.get("new") === "1";
    const requestedSession = query.get("session");
    const session = teaching ? instructor?.session : navigation.session;
    const allowed = teaching
        ? workflowCapabilities?.instructor && !instructor?.sessionError && session?.id === instructor?.sessionId &&
            (!requestedSession || requestedSession === session?.id) &&
            (!instructor?.session?.windowEnd || Date.now() < Date.parse(instructor.session.windowEnd))
        : shared || navigation.session?.role === "Supervisor";

    if (isGuest || (!teaching && !isSessionPage(path))) return <>{children}</>;
    if (loading) return <p role="status">Loading account…</p>;
    if (!capabilities) return <>{children}</>;
    if (!user || capabilities.accountId !== user.id) return <p role="status">Loading account…</p>;
    if (create && workflowCapabilities.supervisor) return <>{children}</>;
    if (teaching ? instructor?.sessionsLoading : navigation.loading) return <p role="status">Loading sessions…</p>;
    if (create || !session || !allowed) return <Link className="font-semibold text-primary underline" to="/">Choose a session on Home</Link>;
    return <RosterCheck key={user.id + ":" + session.id} account={user.id} id={session.id} teaching={teaching}>{children}</RosterCheck>;
}

function RosterCheck({ account, id, teaching, children }: { account: string; id: string; teaching: boolean; children: ReactNode }) {
    const { isLocked, accountId, state, loadRoster, listRosterHandles, unlock } = usePrivateWorkspace();
    const { requestCsvFile } = useCsvImportFlow();
    const [status, setStatus] = useState<"checking" | "missing" | "loaded" | "failed">("checking");
    const [revision, setRevision] = useState(0);
    const locked = isLocked || account !== accountId;

    useEffect(() => {
        setStatus("checking");
        if (locked) return;
        let current = true;
        void loadRostersFromWorkspace({
            sessionId: id, workspace: { isLocked: false, loadRoster, listRosterHandles },
        }).then(roster => {
            if (current) setStatus(roster ? "loaded" : "missing");
        }).catch(() => { if (current) setStatus("failed"); });
        return () => { current = false; };
    }, [locked, id, loadRoster, listRosterHandles, revision]);

    // Tablet Delivery uses the shared selection when leaving the instructor layout.
    useEffect(() => {
        if (teaching && !locked && status === "loaded" && getCurrentSessionId() !== id) setCurrentSessionId(id);
    }, [teaching, locked, status, id]);

    if (state === "preparing" || (!locked && status === "checking")) {
        return <p role="status">Checking this session’s roster…</p>;
    }
    if (!locked && status === "loaded") return <>{children}</>;
    const retry = () => setRevision(value => value + 1);
    return <section className="mx-auto max-w-xl space-y-4 rounded-card border border-line bg-accent p-5">
        <h2 className="text-xl font-semibold">{locked ? "Unlock your private workspace" : "Load this session’s roster"}</h2>
        {status === "failed" && <p role="alert">Couldn’t open your private roster. Please try again.</p>}
        {!locked && status === "missing" && <p>Upload the CSV for this session to continue on this device.</p>}
        <div className="flex flex-wrap items-center gap-4">
            <button className="min-h-11 rounded bg-primary px-4 font-medium text-onAction" type="button" onClick={() => {
                if (locked) void unlock().catch(() => setStatus("failed"));
                else if (status === "failed") retry();
                else requestCsvFile({ sessionId: id, onImported: retry });
            }}>{locked ? "Unlock workspace" : status === "failed" ? "Retry" : "Upload CSV"}</button>
            <Link className="text-primary underline" to="/">Back to Home</Link>
        </div>
    </section>;
}

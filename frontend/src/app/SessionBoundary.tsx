import { SetupLoading } from "../features/decksupervisor/Setup/StartingSetup";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation, useMatch } from "react-router-dom";
import { useOptionalInstructorSession } from "../features/instructor/session/InstructorSessionContext";
import { getCurrentSessionId, setCurrentSessionId } from "../lib/storage/sessionStorage";
import { ClassCountsContext, countEnrolled } from "../shared/rosters/classCounts";
import { hasIncompleteRosterImport, loadRostersFromWorkspace, onRosterImportChanged, rosterClassIds } from "../shared/rosters/privateRoster";
import { useCsvImportFlow } from "./csv-import/CsvImportFlowContext";
import { SessionSupervisorTools, useAuth } from "./providers/AuthContext";
import { usePrivateWorkspace, workspaceSessionForClass } from "./providers/PrivateWorkspaceContext";
import { NavigationSessionContext } from "./layout/useNavigationSession";
import HandoffPanel from "../features/decksupervisor/Rosters/HandoffPanel";
import { coverageApi, fetchInstructorClasses, sessionsApi } from "../lib/serverApi";
import { getSessionRole } from "../shared/session/sessionAccess";
import { isOversightPage, isSessionPage } from "./layout/GroupedNavigation";

const teachingPages = new Set([
    "/instructor/my-classes", "/instructor/lesson-plans", "/instructor/print", "/instructor/attendance",
]);

// Home handles normal entry. This also protects a resumed tab, deep link or
// session switch, where a different session's locally loaded data isn't enough.
export function SessionBoundary({ children }: { children: ReactNode }) {
    const { pathname, search, key, state } = useLocation();
    const { capabilities, user, isGuest, loading, workflowCapabilities } = useAuth();
    const navigation = useContext(NavigationSessionContext);
    const instructor = useOptionalInstructorSession();
    const path = (useMatch("/*")?.pathname ?? pathname).toLowerCase().replace(/\/+$/, "");
    const teaching = teachingPages.has(path);
    const shared = path === "/device-exports";
    const query = new URLSearchParams(search);
    const create = path === "/manage-sessions" && query.get("new") === "1";
    const requestedSession = query.get("session");
    const session = navigation.session;
    const allowed = teaching
        ? workflowCapabilities?.instructor && !instructor?.sessionError && session?.role === "Instructor" &&
            !session.archived && session.id === instructor?.sessionId && session.id === instructor?.session?.id &&
            (!requestedSession || requestedSession === session?.id) &&
            (!instructor?.session?.windowEnd || Date.now() < Date.parse(instructor.session.windowEnd))
        : shared || navigation.session?.role === "Supervisor";

    if (isGuest || (!teaching && !isSessionPage(path))) return <>{children}</>;
    if (loading) return <p role="status">Loading account…</p>;
    if (!capabilities) return <>{children}</>;
    if (!user || capabilities.accountId !== user.id) return <p role="status">Loading account…</p>;
    if (create && workflowCapabilities.supervisor) return <>{children}</>;
    if (navigation.loading || (teaching && instructor?.sessionsLoading)) return <SetupLoading>Loading sessions…</SetupLoading>;
    if (navigation.retry) return <section role="alert">
        Couldn’t verify your session access.
        <button className="mx-3 min-h-11 underline" onClick={navigation.retry}>Retry</button>
        <Link to="/" className="underline">Back to Home</Link>
    </section>;
    if (session?.role === "Oversight" && isOversightPage(path) && !create) return <>{children}</>;
    if (create || !session || session.role === "Oversight" || !allowed) return <Link className="font-semibold text-primary underline" to="/">Choose a session on Home</Link>;
    // A replacement CSV or handoff may have arrived on Rosters. Take a new
    // snapshot when entering either board, without reacting to edits within it.
    // Only the automatic overview redirect keeps the same visit. Manual
    // navigation (including Exit setup) must check the new roster and layout.
    const board = path === "/setup" || path === "/session" ? ":setup:" + (state?.setupFrom ?? key)
        : path === "/schematic" ? path : "";
    return <RosterCheck key={user.id + ":" + session.id + ":" + session.role + board} account={user.id}
        id={session.id} role={session.role} archived={!!session.archived} teaching={teaching}>
        {session.role === "Supervisor" && workflowCapabilities?.supervisor === false
            ? <SessionSupervisorTools>{children}</SessionSupervisorTools>
            : children}
    </RosterCheck>;
}

type PrivateRole = "Supervisor" | "Instructor";

function RosterCheck({ account, id, role, archived, teaching, children }: {
    account: string; id: string; role: PrivateRole; archived: boolean; teaching: boolean; children: ReactNode;
}) {
    const { isLocked, accountId, state, loadRoster, listRosterHandles, workspace } = usePrivateWorkspace();
    const { releaseSetup } = useContext(NavigationSessionContext);
    const { requestCsvFile } = useCsvImportFlow();
    const [status, setStatus] = useState<"checking" | "missing" | "loaded" | "failed">("checking");
    const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());
    const [revision, setRevision] = useState(0);
    const locked = isLocked || account !== accountId;
    const loadedClasses = useRef(new Set<string>());

    // The first successful render hands the snapshot to LoadSetup. A missing
    // or failed roster must also drop it before a later import or handoff.
    useEffect(() => {
        if (status !== "checking" || revision > 0) releaseSetup?.();
    }, [releaseSetup, status, revision]);

    // A class handoff can expire independently of a session-wide CSV. Only
    // recheck the active roster, leaving other open editors and drafts alone.
    useEffect(() => workspace?.subscribe(event => {
        if (event.type !== "roster-expired") return;
        // A handoff claimed after this page opened is in the class registry
        // even if the initial roster snapshot didn't include it.
        if (event.workIds.some(workId => workId === id || loadedClasses.current.has(workId) ||
            workspaceSessionForClass(workId) === id)) {
            setStatus("checking");
            setRevision(value => value + 1);
        }
    }), [workspace, id]);

    useEffect(() => {
        setStatus("checking");
        if (locked) return;
        let current = true;
        void loadRostersFromWorkspace({
            sessionId: id, workspace: { isLocked: false, loadRoster, listRosterHandles },
        }).then(roster => {
            if (!current) return;
            loadedClasses.current = rosterClassIds(roster);
            if (roster) setCounts(countEnrolled(roster.students));
            setStatus(roster ? "loaded" : "missing");
        }).catch(() => { if (current) setStatus("failed"); });
        return () => { current = false; };
    }, [locked, id, loadRoster, listRosterHandles, revision]);

    useEffect(() => onRosterImportChanged(changed => {
        if (changed === id) {
            setStatus("checking");
            setRevision(value => value + 1);
        }
    }), [id]);

    // Tablet Delivery uses the shared selection when leaving the instructor layout.
    useEffect(() => {
        if (teaching && !locked && status === "loaded" && getCurrentSessionId() !== id) setCurrentSessionId(id);
    }, [teaching, locked, status, id]);

    if (state === "preparing" || (!locked && status === "checking")) {
        return <SetupLoading>Checking this session’s roster…</SetupLoading>;
    }
    if (locked) return <p role="status">Session data is unavailable. <Link to="/" className="underline">Back to Home</Link></p>;
    if (status === "loaded") return <ClassCountsContext.Provider value={counts}>
        {children}
    </ClassCountsContext.Provider>;
    if (status === "missing" && archived) return <section className="space-y-3 p-4">
        <p>This session is archived. Its roster is unavailable on this device, and archived sessions cannot accept CSV uploads.</p>
        <Link className="inline-flex min-h-11 items-center text-primary underline" to="/">Back to Home</Link>
    </section>;
    const incomplete = status === "missing" && hasIncompleteRosterImport(id);
    const retry = () => setRevision(value => value + 1);
    return <section className="mx-auto min-w-0 max-w-xl space-y-4 rounded-card border border-line bg-accent p-5">
        <h2 className="text-xl font-semibold">Load this session’s roster</h2>
        {status === "failed" && <p role="alert">Couldn’t open your private roster. Please try again.</p>}
        {status === "missing" && <p>{incomplete ? "The last import was interrupted. Upload this session’s CSV again to continue." : "Upload the CSV for this session to continue on this device."}</p>}
        <div className="flex flex-wrap items-center gap-4">
            <button className="min-h-11 rounded bg-primary px-4 font-medium text-onAction" type="button" onClick={() => {
                if (status === "failed") retry();
                else requestCsvFile({ sessionId: id, expectedRole: role, onImported: retry });
            }}>{status === "failed" ? "Retry" : "Upload CSV"}</button>
            <Link className="text-primary underline" to="/">Back to Home</Link>
        </div>
        {status === "missing" && !incomplete && <ClaimRoster account={account} id={id} role={role} onClaimed={retry} />}
    </section>;
}

async function allowedClasses(account: string, id: string, role: PrivateRole) {
    if (role === "Instructor") {
        const { classes } = await fetchInstructorClasses(id);
        return classes.filter(row => row.session_id === id).map(row => row.id);
    }
    const { session, access, classes } = await sessionsApi.current(id);
    if (session.id !== id || session.archived_at ||
        getSessionRole({ ...session, ...access, access: access.mode }) !== role) return [];
    const active = classes.flatMap(row => row.session_id === id && row.id && row.active !== false ? [row.id] : []);
    if (access.mode === "responsible") return active;
    // A covering supervisor may be responsible for only part of a session.
    if (classes.every(row => typeof row.supervisor_covered === "boolean")) {
        return classes.flatMap(row => row.session_id === id && row.id && row.active !== false && row.supervisor_covered ? [row.id] : []);
    }
    const coverage = await coverageApi.mine();
    const covered = new Set(coverage.active
        .filter(row => row.substitute_account_id === account && row.role_code === "supervisor" && row.in_window &&
            Date.parse(row.access_end ?? "") > Date.now())
        .flatMap(row => row.classes.filter(cls => cls.session_id === id).map(cls => cls.id)));
    return active.filter(classId => covered.has(classId));
}

function ClaimRoster({ account, id, role, onClaimed }: {
    account: string; id: string; role: PrivateRole; onClaimed: () => void;
}) {
    const [ids, setIds] = useState<string[]>();
    const [error, setError] = useState(false);
    const read = () => allowedClasses(account, id, role);
    useEffect(() => {
        let current = true;
        void allowedClasses(account, id, role).then(list => {
            if (current) setIds(list);
        }).catch(() => { if (current) setError(true); });
        return () => { current = false; };
    }, [account, id, role]);
    if (error) return <p role="alert">Couldn’t verify your classes for a handoff.
        <button className="ml-2 min-h-11 underline" onClick={onClaimed}>Retry</button>
    </p>;
    if (!ids?.length) return null;
    return <HandoffPanel sessionId={id} claimOnly allowedClassIds={ids}
        refreshAllowedClassIds={read} onClaimedRoster={onClaimed} />;
}

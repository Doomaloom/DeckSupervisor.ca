import { ArrowUpTrayIcon } from "@heroicons/react/24/outline";
import { type ReactNode, useEffect, useState } from "react";
import { Link, matchRoutes, useLocation, useMatch, useNavigate } from "react-router-dom";
import { SetupHandoff } from "../../features/decksupervisor/Setup/StartingSetup";
import { useCsvImportFlow } from "../csv-import/CsvImportFlowContext";
import { useAuth } from "../providers/AuthContext";
import { usePrivateWorkspace } from "../providers/PrivateWorkspaceContext";
import AppNoticeBanner from "./AppNoticeBanner";
import { GroupedNavigation, isSessionPage, railButton, SessionHeader, SidebarBrand } from "./GroupedNavigation";
import { LayoutDesktopSidebar } from "./LayoutDesktopSidebar";
import { LayoutPhoneHeader } from "./LayoutPhoneHeader";
import { LegacyAccount, legacyLinks, LegacyNavigation, LegacySessionSummary } from "./LegacyNavigation";
import { ProfilePrompt } from "./ProfilePrompt";
import { useLegacyLayoutSession } from "./useLegacyLayoutSession";
import { useNavigationDrawer } from "./useNavigationDrawer";
import { NavigationSessionContext, useNavigationSessionState } from "./useNavigationSession";

const privatePages = [
    "/manage-sessions", "/rosters", "/staff-notes",
    "/print", "/report-cards", "/schematic", "/session-planning",
].map(path => ({ path }));

const guestPrivatePages = [...privatePages, { path: "/" }, { path: "/device-exports" }];
const legacyPrivatePages = [
    ...privatePages, { path: "/team" }, { path: "/requests" }, { path: "/full-timer-tools" },
];

function Layout({ children }: { children: ReactNode }) {
    const location = useLocation();
    const navigate = useNavigate();
    const {
        accountType, isGuest, capabilities, workflowCapabilities,
        profileLoadFailed, refreshProfile, profile, signOut, user,
    } = useAuth();
    const privateWorkspace = usePrivateWorkspace();
    const privateUnavailable = !capabilities && (privateWorkspace.state !== "unlocked" ||
        Boolean(privateWorkspace.workspace && (isGuest !== privateWorkspace.isGuest ||
            (!isGuest && privateWorkspace.accountId !== user?.id))));
    const protectedPage = privateUnavailable && matchRoutes(isGuest ? guestPrivatePages : legacyPrivatePages, location);
    let page = children;
    if (protectedPage) {
        page = <p role="status">{privateWorkspace.state === "preparing"
            ? "Preparing workspace…" : "Private data is unavailable."}</p>;
    }
    const { requestCsvFile, startingSetup, takeImportedSetup } = useCsvImportFlow();
    const { selectedSessionId, currentSessionName, showRosterUpload, teamName } = useLegacyLayoutSession(privateUnavailable);
    const [collapsed, setCollapsed] = useState(false);
    const modern = !!capabilities && !isGuest;
    const grouped = modern || isGuest;
    const { menuOpen, setMenuOpen, panelRef, menuButtonRef } = useNavigationDrawer(location.pathname, grouped);
    const isPlannerPopout = location.pathname === "/session-planning" &&
        new URLSearchParams(location.search).get("popout") === "1";
    const pageTitle = getPageTitle(location.pathname);
    useEffect(() => {
        document.title = pageTitle === "DeckSupervisor.ca"
            ? pageTitle
            : `${pageTitle} | DeckSupervisor.ca`;
    }, [pageTitle]);

    const path = (useMatch("/*")?.pathname ?? location.pathname).toLowerCase().replace(/\/+$/, "") || "/";
    const preparing = modern && startingSetup && startingSetup.accountId === user?.id ? startingSetup : undefined;
    const setup = modern && (!!preparing || path === "/setup");
    const board = modern && (path === "/session" || path === "/setup" || path === "/schematic");
    const blocked = board && (privateWorkspace.isLocked || privateWorkspace.state !== "unlocked" ||
        privateWorkspace.accountId !== user?.id);
    const opening = board && (path !== "/session" || new URLSearchParams(location.search).get("open") === "1");
    const boardVisit = path === "/schematic" ? location.key : location.state?.setupFrom ?? location.key;
    const creatingSession = modern && path === "/manage-sessions" && new URLSearchParams(location.search).get("new") === "1";
    // New Session has no selected-session gate. The form reads its own
    // centres in parallel with teams, without a second navigation read.
    const createOnly = creatingSession && workflowCapabilities.supervisor;
    const navigation = useNavigationSessionState(modern && isSessionPage(path) && !blocked && !createOnly, undefined, {
        setup: opening ? boardVisit : undefined,
        takeImportedSetup,
        library: path === "/manage-sessions" || path === "/staff-notes" ? location.key : undefined,
    });
    if (blocked && privateWorkspace.state !== "preparing") {
        page = <p role="status">Session data is unavailable. <Link to="/" className="underline">Back to Home</Link></p>;
    }
    const session = creatingSession || preparing ? undefined : navigation.session;
    // Keep the subtree mounted between the overview and its setup redirect.
    if (setup || (modern && path === "/session")) page = (
        <SetupHandoff starting={preparing} accountId={user?.id} sessionId={setup ? selectedSessionId : undefined}>
            {page}
        </SetupHandoff>
    );
    if (modern) page = <NavigationSessionContext.Provider value={navigation}>{page}</NavigationSessionContext.Provider>;

    function closeMenu() {
        setMenuOpen(false);
    }
    function uploadRoster() {
        closeMenu();
        requestCsvFile();
    }
    async function logout() {
        const summary = privateWorkspace.prepareSignOut?.();
        if (summary?.pendingEditsRetained && !window.confirm(
            "Signing out clears locally stored names. Pending edits remain encrypted for up to 24 hours and must be reviewed before saving. Continue?",
        )) return;
        await signOut();
        navigate("/sign-in");
    }

    if (profileLoadFailed) {
        return (
            <main className="p-6 text-center">
                <p role="alert">We couldn’t load your profile.</p>
                <button className="m-3 underline" onClick={() => void refreshProfile()}>Retry</button>
                <button className="m-3 underline" onClick={() => void signOut()}>Sign out</button>
            </main>
        );
    }

    const warning = modern && privateWorkspace.storageFailureWarning && (
        <div
            role="status"
            className="mb-4 rounded-2xl border border-amber-400 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900"
        >
            {privateWorkspace.storageFailureWarning}
        </div>
    );
    // Keep the draft when the same planner toggles its popout query.
    const profilePrompt = (
        <ProfilePrompt key="profile" popout={isPlannerPopout} showInstructorLink={!modern} onSignOut={logout} />
    );

    if (isPlannerPopout) {
        return (
            <div
                id="layout-popout-shell"
                data-component="layout-popout-shell"
                className="flex h-screen overflow-hidden bg-bg"
            >
                <main
                    id="layout-popout-main"
                    data-component="layout-popout-main"
                    className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6"
                >
                    <AppNoticeBanner />
                    {warning}
                    <div className="flex min-h-0 flex-1">{page}</div>
                </main>
                {profilePrompt}
            </div>
        );
    }

    const fullTime = accountType === "full_time";
    const items = legacyLinks(fullTime);
    const pageName = items.find(([to]) => to === location.pathname)?.[1] ?? getMobileFallbackName(location.pathname);
    const phoneSubtitle = isGuest ? "Guest • " + pageName
        : !modern ? "Supervisor • " + pageName
        : session ? session.role + " • " + session.label : pageName;
    const displayName = profile?.first_name
        ? `${profile.first_name} ${profile.last_name}`.trim()
        : profile?.email ?? user?.email ?? "Guest";

    return (
        <div
            id="layout-shell"
            data-component="layout-shell"
            className="flex h-dvh overflow-hidden max-md:flex-col"
        >
            <LayoutDesktopSidebar
                panelRef={panelRef}
                mobileOpen={menuOpen}
                grouped={grouped}
                collapsed={collapsed}
                pageTitle={pageTitle}
                onToggleCollapse={() => setCollapsed(value => !value)}
            >
                {grouped ? (
                    <>
                        {setup ? (
                            <>
                                <SidebarBrand onNavigate={closeMenu} />
                                <div id="setup-sidebar" />
                                <div id="setup-navigation" />
                            </>
                        ) : (
                            <GroupedNavigation session={session} onNavigate={closeMenu}>
                                {isGuest && !privateUnavailable && (
                                    <section className="grid gap-2 text-sm">
                                        <h2 className="px-3 text-xs font-semibold uppercase tracking-wider">Current Session</h2>
                                        <p className="px-3">{currentSessionName || "No session selected"}</p>
                                        {showRosterUpload && (
                                            <button type="button" className={railButton} onClick={uploadRoster}>
                                                <ArrowUpTrayIcon className="size-5 shrink-0" aria-hidden="true" />
                                                Upload Roster
                                            </button>
                                        )}
                                    </section>
                                )}
                            </GroupedNavigation>
                        )}
                        <div className="mt-auto grid gap-1 border-t border-white/30 pt-3">
                            {isGuest
                                ? <p className="px-3 text-sm font-semibold">Guest</p>
                                : <button className={railButton} type="button" onClick={logout}>Logout</button>}
                        </div>
                    </>
                ) : (
                    <>
                        {!collapsed && (
                            <LegacySessionSummary
                                sessionName={currentSessionName}
                                teamName={fullTime ? teamName : undefined}
                                onUpload={showRosterUpload ? uploadRoster : undefined}
                            />
                        )}
                        <LegacyNavigation items={items} pathname={location.pathname} collapsed={collapsed} onNavigate={closeMenu} />
                        {!collapsed && (
                            <LegacyAccount
                                displayName={displayName}
                                label={fullTime ? "Full-time" : user ? "Part-time" : "Guest"}
                                onNavigate={closeMenu}
                                onLogout={logout}
                            />
                        )}
                    </>
                )}
            </LayoutDesktopSidebar>
            <LayoutPhoneHeader
                buttonRef={menuButtonRef}
                open={menuOpen}
                setup={setup}
                subtitle={phoneSubtitle}
                onToggle={() => {
                    if (!menuOpen) setCollapsed(false);
                    setMenuOpen(!menuOpen);
                }}
            />
            <main
                id="layout-main"
                data-component="layout-main"
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-8 max-md:p-4"
            >
                <AppNoticeBanner />
                {grouped && session && <SessionHeader session={session} />}
                {warning}
                <div
                    className="flex min-h-0 min-w-0 flex-1 [&>*]:min-w-0"
                    key={privateUnavailable && location.pathname === "/" ? "unavailable" : "active"}
                >
                    {page}
                </div>
            </main>
            {profilePrompt}
        </div>
    );
}

function getMobileFallbackName(pathname: string) {
    switch (pathname) {
        case "/account":
            return "Account";
        case "/team":
            return "Team";
        case "/sign-in":
            return "Sign in";
        default: {
            const title = getPageTitle(pathname);
            return title === "DeckSupervisor.ca" ? "Page" : title;
        }
    }
}

function getPageTitle(pathname: string) {
    switch (pathname) {
        case "/":
            return "Home";
        case "/setup":
            return "Guided setup";
        case "/session":
            return "Session overview";
        case "/requests":
            return "Requests";
        case "/coverage":
            return "Coverage";
        case "/manage-sessions":
            return "Manage Sessions";
        case "/results":
            return "Attendance and Results";
        case "/device-exports":
            return "Device Exports";
        case "/rosters":
            return "Class Rosters";
        case "/schematic":
            return "Class Schedule";
        case "/print":
            return "Print";
        case "/session-planning":
            return "Session Planning";
        case "/report-cards":
            return "Report Cards";
        case "/staff-notes":
            return "Notes";
        case "/full-timer-tools":
            return "Full Timer Tools";
        default:
            return "DeckSupervisor.ca";
    }
}

export default Layout;

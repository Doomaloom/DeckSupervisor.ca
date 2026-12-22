import { type ReactNode, useEffect, useState } from "react";
import { Link, matchPath } from "react-router-dom";
import AppNoticeBanner from "../../../../app/layout/AppNoticeBanner";
import { GroupedNavigation, railButton, SessionHeader } from "../../../../app/layout/GroupedNavigation";
import { NavigationSessionContext, useNavigationSessionState } from "../../../../app/layout/useNavigationSession";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { Card, PageShell } from "../../../../general-components";
import { sessionLabel } from "../../session/useInstructorClasses";
import {
    InstructorDesktopSidebar, instructorPageName, LegacyInstructorNavigation,
} from "./InstructorDesktopSidebar.component";
import { InstructorPhoneHeader } from "./InstructorPhoneHeader.component";
import { useInstructorWorkspaceLogic } from "./InstructorWorkspace.logic";

export function InstructorWorkspace(props: { children: ReactNode }) {
    const workspace = usePrivateWorkspace();
    const viewModel = useInstructorWorkspaceLogic(props);
    const {
        state,
        session,
        location,
        dirty,
        setDirty,
        capabilities,
        workflowCapabilities,
        signOut,
        navigate,
        user,
        children,
        menuOpen,
        setMenuOpen,
        menuButtonRef,
        panelRef,
    } = viewModel;
    const verifyRole = !!capabilities && workflowCapabilities.supervisor;
    const requested = new URLSearchParams(location.search).get("session") ?? "";
    // Start /mine alongside the opening schedule, after StrictMode's discarded
    // mount. A coverage reload still drops the old decision before rechecking.
    const opening = verifyRole && !!requested && state.sessionsLoading && !state.sessionId && state.accessRevision === 0;
    const [started, setStarted] = useState(false);
    useEffect(() => { if (opening) setStarted(true); }, [opening]);
    const roleId = session?.id ?? (opening && started ? requested : "");
    const roleCheck = useNavigationSessionState(verifyRole && !!roleId, roleId);
    // The URL can initiate a read. Only the assignment response selects a
    // session, and neither an early role response nor a prior link is shown.
    const navigation = session && (!requested || requested === session.id)
        ? roleCheck : { loading: state.loading, session: undefined };
    const verified = !verifyRole || (navigation.session?.role === "Instructor" &&
        navigation.session.id === session?.id && !navigation.session.archived);
    const teaching = capabilities?.accountId === user?.id && session && !state.sessionsLoading && !state.sessionError &&
        verified && (!requested || requested === session.id)
        ? { id: session.id, role: "Instructor" as const, label: [session.location, sessionLabel(session)].filter(Boolean).join(" · ") }
        : undefined;
    const home = capabilities ? "/" : "/instructor";
    const matches = (path: string) => !!matchPath(path, location.pathname);
    const isHome = matches("/instructor");
    const isCoverage = matches("/instructor/coverage");
    const requiresSession = !isHome && !isCoverage && !matches("/instructor/activity-library");

    function closeMenu() {
        setMenuOpen(false);
    }

    function retrySessions() {
        if (dirty && !window.confirm("Discard unsaved lesson plan changes?")) return;
        setDirty(false);
        state.refresh();
    }

    async function logout() {
        if (dirty && !window.confirm("Discard unsaved lesson plan changes and log out?")) return;
        if (workspace.prepareSignOut().pendingEditsRetained && !window.confirm(
            "Signing out clears locally stored names. Pending edits remain encrypted for up to 24 hours and must be reviewed before saving. Continue?",
        )) return;
        closeMenu();
        await signOut();
        navigate("/sign-in");
    }

    return (
        <div className="min-h-screen bg-bg text-text md:flex md:h-screen md:overflow-hidden">
            <InstructorPhoneHeader
                buttonRef={menuButtonRef}
                open={menuOpen}
                home={home}
                pageName={instructorPageName(location.pathname, !!capabilities)}
                sessionLabel={teaching?.label}
                onToggle={() => setMenuOpen(open => !open)}
            />
            <InstructorDesktopSidebar panelRef={panelRef} mobileOpen={menuOpen} grouped={!!capabilities}>
                {capabilities ? (
                    <GroupedNavigation session={teaching} onNavigate={closeMenu}>
                        {teaching && <div className="break-words text-sm md:hidden">{teaching.label}</div>}
                    </GroupedNavigation>
                ) : (
                    <LegacyInstructorNavigation
                        currentSession={state.sessionsLoading ? "Loading sessions…"
                            : session ? sessionLabel(session) : "No session selected"}
                        onNavigate={closeMenu}
                    />
                )}
                {!isHome && state.sessionError && (
                    <div role="alert" className="text-sm">
                        {state.sessionError}{" "}
                        <button
                            type="button"
                            className="underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                            onClick={retrySessions}
                        >
                            Retry sessions
                        </button>
                    </div>
                )}
                <div className="mt-auto flex flex-col gap-3 max-md:flex-row">
                    {!capabilities && workflowCapabilities.supervisor && (
                        <Link
                            className="rounded-2xl bg-white/10 px-4 py-2 text-center text-sm font-semibold transition hover:bg-accent hover:text-secondary max-md:flex max-md:min-h-11 max-md:flex-1 max-md:items-center max-md:justify-center"
                            to="/"
                            onClick={closeMenu}
                        >
                            Supervisor View
                        </Link>
                    )}
                    <button type="button" className={railButton} onClick={logout}>Logout</button>
                </div>
            </InstructorDesktopSidebar>
            <main
                key={isCoverage ? user!.id : `${user!.id}:${state.accessRevision}`}
                className="min-w-0 flex-1 p-4 md:overflow-y-auto md:p-8"
            >
                <AppNoticeBanner />
                {workspace.storageFailureWarning && <p className="mb-4" role="status">{workspace.storageFailureWarning}</p>}
                {capabilities && teaching && <div className="max-md:hidden"><SessionHeader session={teaching} /></div>}
                {requiresSession && !state.sessionId
                    ? (
                        <PageShell>
                            <Card>
                                {state.sessionsLoading
                                    ? <p role="status">Loading sessions…</p>
                                    : (
                                        <Link
                                            to={home}
                                            className="font-semibold underline"
                                        >
                                            Choose a session
                                        </Link>
                                    )}
                            </Card>
                        </PageShell>
                    )
                    : <NavigationSessionContext.Provider value={verifyRole ? navigation : { loading: false, session: teaching }}>
                        {children}
                    </NavigationSessionContext.Provider>}
            </main>
        </div>
    );
}

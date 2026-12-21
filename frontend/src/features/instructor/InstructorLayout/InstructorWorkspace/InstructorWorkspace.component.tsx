import { NavigationSessionContext, useNavigationSessionState } from "../../../../app/layout/useNavigationSession";
import { GroupedNavigation, railButton, SessionHeader, useMobileDrawer } from "../../../../app/layout/GroupedNavigation";
import { ColourModeToggle } from "../../../../shared/ColourModeToggle";
import AppNoticeBanner from "../../../../app/layout/AppNoticeBanner";
import { ArrowDownTrayIcon, ArrowsRightLeftIcon, Bars3Icon, BookOpenIcon, CalendarDaysIcon, ClipboardDocumentListIcon, HomeIcon, PrinterIcon, UsersIcon, XMarkIcon, } from "@heroicons/react/24/outline";
import { type ReactNode, useEffect, useState } from "react";
import { Link, matchPath, NavLink } from "react-router-dom";
import { usePrivateWorkspace } from "../../../../app/providers/PrivateWorkspaceContext";
import { Card, PageShell } from "../../../../general-components";
import { sessionLabel } from "../../session/useInstructorClasses";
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
    useMobileDrawer(!!capabilities && menuOpen, setMenuOpen, panelRef, menuButtonRef);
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
    const navLabels = [
        "Home",
        "My Classes",
        "Lesson Plans",
        "Activity Library",
        "Attendance",
        "Print",
        ...(capabilities ? ["Coverage", "Tablet Delivery"] : []),
    ];
    const navPaths = [
        "/instructor",
        "/instructor/my-classes",
        "/instructor/lesson-plans",
        "/instructor/activity-library",
        "/instructor/attendance",
        "/instructor/print",
        ...(capabilities ? ["/instructor/coverage", "/device-exports"] : []),
    ];
    const matches = (path: string) => !!matchPath(path, location.pathname);
    const isHome = matches("/instructor");
    const isCoverage = matches("/instructor/coverage");
    const requiresSession = !isHome && !isCoverage && !matches("/instructor/activity-library");
    const pathIndex = navPaths.findIndex(matches);
    const mobilePageName = pathIndex >= 0 ? navLabels[pathIndex] : "Page";
    return (
        <div className="min-h-screen bg-bg text-text md:flex md:h-screen md:overflow-hidden">
            <header
                data-component="instructor-mobile-header"
                className="sticky top-0 z-40 flex h-[52px] items-center justify-between gap-3 bg-[var(--rail)] px-4 text-white [--focus:var(--rail-focus)] md:hidden"
            >
                <div className="min-w-0">
                    <Link
                        to={home}
                        className="block truncate text-sm font-semibold leading-tight text-white no-underline"
                    >
                        DeckSupervisor.ca
                    </Link>
                    <p className="truncate text-xs opacity-90">
                        Instructor • {mobilePageName}{teaching && " • " + teaching.label}
                    </p>
                </div>
                <button
                    ref={menuButtonRef}
                    type="button"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/20 text-white"
                    aria-label={menuOpen ? "Close menu" : "Open menu"}
                    aria-expanded={menuOpen}
                    aria-controls="instructor-menu-panel"
                    onClick={() => setMenuOpen((open) => !open)}
                >
                    {menuOpen
                        ? <XMarkIcon className="h-6 w-6" aria-hidden="true" />
                        : <Bars3Icon className="h-6 w-6" aria-hidden="true" />}
                </button>
            </header>
            {menuOpen && (
                <div
                    className="fixed inset-x-0 bottom-0 top-[52px] z-30 md:hidden"
                    aria-hidden="true"
                    onClick={() => setMenuOpen(false)}
                />
            )}
            <aside
                ref={panelRef}
                id="instructor-menu-panel"
                className={capabilities ? `flex shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain bg-[var(--rail)] px-5 pb-5 text-[var(--rail-text)] [--focus:var(--rail-focus)] md:w-60 lg:w-72 max-md:fixed max-md:inset-x-0 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px)] max-md:p-4 max-md:shadow-xl print:hidden${menuOpen ? "" : " max-md:hidden"}`
                    : `flex shrink-0 flex-col gap-6 bg-primary p-6 text-accent md:h-screen md:w-72 md:overflow-y-auto max-md:fixed max-md:inset-x-2 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px-0.5rem)] max-md:gap-4 max-md:overflow-y-auto max-md:rounded-b-2xl max-md:bg-[#1f86cc] max-md:p-4 max-md:shadow-2xl${
                    menuOpen ? "" : " max-md:hidden"
                }`}
            >
                {capabilities ? <GroupedNavigation session={teaching} onNavigate={() => setMenuOpen(false)}>
                    {teaching && <div className="break-words text-sm md:hidden">{teaching.label}</div>}
                </GroupedNavigation> : <>
                <div className="flex flex-col gap-1.5 max-md:hidden">
                    <Link
                        to={home}
                        className="text-[1.2rem] font-semibold leading-tight text-accent"
                    >
                        DeckSupervisor.ca
                    </Link>
                    <h1 className="text-[0.95rem] opacity-80">
                        Instructor View
                    </h1>
                </div>
                <div className="flex min-w-0 flex-col gap-2">
                    <h3 className="text-[0.95rem] font-semibold">
                        Current Session
                    </h3>
                    <div
                        className="w-full break-words rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary"
                        aria-label="Current session"
                    >
                        {state.sessionsLoading
                            ? "Loading sessions…"
                            : session
                                ? sessionLabel(session)
                                : "No session selected"}
                    </div>
                </div>
                <nav
                    aria-label="Instructor navigation"
                    className="flex flex-wrap gap-3 md:flex-col"
                >
                    {navLabels.map((label, i) => (
                        <NavLink
                            className={({ isActive }) =>
                                `flex items-center gap-2 rounded-[10px] px-3 py-2 max-md:min-h-11 transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${isActive
                                    ? "bg-accent font-semibold text-secondary"
                                    : "bg-white/10 text-accent hover:bg-hover hover:text-secondary"
                                }`}
                            key={label}
                            end
                            to={navPaths[i]}
                            onClick={() => setMenuOpen(false)}
                        >
                            {[
                                HomeIcon,
                                CalendarDaysIcon,
                                ClipboardDocumentListIcon,
                                BookOpenIcon,
                                UsersIcon,
                                PrinterIcon,
                                ArrowsRightLeftIcon,
                                ArrowDownTrayIcon,
                            ].map((Icon, index) =>
                                index === i
                                    ? (
                                        <Icon
                                            key={index}
                                            className="h-5 w-5 shrink-0"
                                            aria-hidden="true"
                                        />
                                    )
                                    : null
                            )}
                            {label}
                        </NavLink>
                    ))}
                </nav>
                <ColourModeToggle />
                </>}
                    {!isHome &&
                        state.sessionError && (
                            <div role="alert" className="text-sm">
                                {state.sessionError}{" "}
                                <button
                                    type="button"
                                    className="underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                                    onClick={() => {
                                        if (
                                            dirty &&
                                            !window.confirm(
                                                "Discard unsaved lesson plan changes?",
                                            )
                                        ) {
                                            return;
                                        }
                                        setDirty(false);
                                        state.refresh();
                                    }}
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
                            onClick={() => setMenuOpen(false)}
                        >
                            Supervisor View
                        </Link>
                    )}
                    <button
                        type="button"
                        className={railButton}
                        onClick={async () => {
                            if (
                                dirty &&
                                !window.confirm(
                                    "Discard unsaved lesson plan changes and log out?",
                                )
                            ) return;
                            if (workspace.prepareSignOut().pendingEditsRetained && !window.confirm(
                                "Signing out clears locally stored names. Pending edits remain encrypted for up to 24 hours and must be reviewed before saving. Continue?",
                            )) return;
                            setMenuOpen(false);
                            await signOut();
                            navigate("/sign-in");
                        }}
                    >
                        Logout
                    </button>
                </div>
            </aside>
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

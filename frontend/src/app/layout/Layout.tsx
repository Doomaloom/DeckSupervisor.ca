import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, matchRoutes, useLocation, useMatch, useNavigate } from "react-router-dom";

import { usePrivateWorkspace } from "../providers/PrivateWorkspaceContext";
import {
    AdjustmentsHorizontalIcon,
    ArrowDownTrayIcon,
    ArrowUpTrayIcon,
    ArrowsRightLeftIcon,
    Bars3Icon,
    CalendarDaysIcon,
    ClipboardDocumentListIcon,
    ClockIcon,
    DocumentTextIcon,
    HomeIcon,
    PrinterIcon,
    UserCircleIcon,
    UserGroupIcon,
    UserPlusIcon,
    UsersIcon,
    XMarkIcon,
} from "@heroicons/react/24/outline";
import { useDay } from "../providers/DayContext";
import { useAuth } from "../providers/AuthContext";
import { useCsvImportFlow } from "../csv-import/CsvImportFlowContext";
import { useCurrentSession } from "../hooks/useCurrentSession";
import { useCurrentTeam } from "../hooks/useCurrentTeam";
import { useCurrentTerm } from "../hooks/useCurrentTerm";
import { formatSessionDisplayName } from "../../shared/session/sessionLabels";
import { resolveCustomRosters } from "../../lib/api/rosters/customRosters";
import { cleanupLegacyInstructorPdfCache } from "../../lib/cache/migrations/legacyInstructorPdfCacheCleanup";
import { isSupersededRead } from "../../state/api/sessions/sessionsLoader";
import { loadSchematic } from "../../state/api/planning/schematicsLoader";
import { useSessionLoaderScope } from "../../state/api/sessions/sessionsScope";
import { onStorageScopeChanged } from "../../lib/storage/storageScope";
import {
    getCustomRosterDayKey,
    getCustomRostersForDay,
    getStudentsForDay,
    setCustomRostersForDay,
} from "../../lib/storage/storage";
import { prefetchSchematicPdfs } from "../../features/decksupervisor/Print/services/printCachePrefetch";
import type { StoredCourseLayout } from "../../features/decksupervisor/Schematic/utils/layout";
import AppNoticeBanner from "./AppNoticeBanner";
import { ContextualHelp } from "../../shared/tutorials/ContextualHelp";
import { SetupHandoff } from "../../features/decksupervisor/Setup/StartingSetup";
import { GroupedNavigation, isSessionPage, railButton, SessionHeader, useMobileDrawer } from "./GroupedNavigation";
import { NavigationSessionContext, useNavigationSessionState } from "./useNavigationSession";
import { ColourModeToggle } from "../../shared/ColourModeToggle";

type LayoutProps = {
    children: React.ReactNode;
};

const privatePages = [
    "/manage-sessions", "/rosters", "/staff-notes",
    "/print", "/report-cards", "/schematic", "/session-planning",
].map(path => ({ path }));

const guestPrivatePages = [...privatePages, { path: "/" }, { path: "/device-exports" }];
const legacyPrivatePages = [
    ...privatePages, { path: "/team" }, { path: "/requests" }, { path: "/full-timer-tools" },
];

const attemptedPrintPrefetches = new Set<string>();

function Layout({ children }: LayoutProps) {
    const location = useLocation();
    const { selectedDay } = useDay();
    const {
        accountType,
        isGuest,
        loading: authLoading,
        legacyAccount,
        capabilities,
        completeProfile,
        needsProfile,
        profileLoadFailed,
        refreshProfile,
        profile,
        signOut,
        user,
    } = useAuth();
    const privateWorkspace = usePrivateWorkspace();
    const privateLocked = !capabilities && (privateWorkspace.state !== "unlocked" ||
        Boolean(privateWorkspace.workspace && (isGuest !== privateWorkspace.isGuest ||
            (!isGuest && privateWorkspace.accountId !== user?.id))));
    const [unlockFailed, setUnlockFailed] = useState(false);
    const unlock = () => {
        setUnlockFailed(false);
        void privateWorkspace.unlock().catch(() => setUnlockFailed(true));
    };
    const protectedPage = privateLocked && matchRoutes(isGuest ? guestPrivatePages : legacyPrivatePages, location);
    let page = children;
    if (protectedPage && (privateWorkspace.state === "preparing" || authLoading)) {
        page = <p role="status">Preparing workspace…</p>;
    } else if (protectedPage) {
        page = <section className="p-6">
            <p role="status">{isGuest
                ? "Guest workspace locked. Temporary data has been cleared."
                : "Private workspace locked. Unlock to continue."}</p>
            <button className="mt-3 rounded-xl bg-primary px-4 py-2 text-white" type="button" onClick={unlock}>
                {isGuest ? "Unlock workspace" : "Unlock private view"}
            </button>
            {unlockFailed && <p role="alert">Unable to unlock. Check your connection and try again.</p>}
        </section>;
    }
    const confirmPrivateSignOut = () => {
        const summary = privateWorkspace.prepareSignOut?.();
        return !summary?.pendingEditsRetained || window.confirm('Signing out clears locally stored names. Pending edits remain encrypted for up to 24 hours and must be reviewed before saving. Continue?');
    };
    const scopeOf = useSessionLoaderScope(user?.id);
    const { requestCsvFile, startingSetup } = useCsvImportFlow();
    const { loading: currentSessionLoading, session: currentSession, sessionId: selectedSessionId } =
        useCurrentSession({ enabled: !capabilities && !privateLocked });
    const { currentTeam, loading: teamLoading } = useCurrentTeam();
    const { currentTerm } = useCurrentTerm();
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
    const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
    const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
    const sidebarRef = useRef<HTMLElement>(null);
    useEffect(() => {
        setIsMobileNavOpen(false);
    }, [location.pathname]);
    useEffect(() => {
        if (!isMobileNavOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                setIsMobileNavOpen(false);
                mobileMenuButtonRef.current?.focus();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [isMobileNavOpen]);
    useEffect(() => {
        if (!isMobileNavOpen) return;
        const first = sidebarRef.current?.querySelector<HTMLElement>(
            "a[href], button:not([disabled])",
        );
        first?.focus();
    }, [isMobileNavOpen]);
    const [scopeVersion, setScopeVersion] = useState(0);
    const [profileFirstName, setProfileFirstName] = useState("");
    const [profileLastName, setProfileLastName] = useState("");
    const [profileError, setProfileError] = useState("");
    const isPlannerPopout = location.pathname === "/session-planning" &&
        new URLSearchParams(location.search).get("popout") === "1";
    const navigate = useNavigate();
    const isCurrentPage = (path: string) => location.pathname === path;
    const pageTitle = getPageTitle(location.pathname);
    const currentSessionName = useMemo(() => {
        if (accountType === "full_time") {
            return currentTerm?.label ?? "";
        }
        if (!currentSession) {
            return "";
        }
        const sessionDay = currentSession.session_day || "";
        const sessionSeason = currentSession.session_season ?? "";
        const startDate = currentSession.start_date ?? "";
        const sessionYear = currentSession.session_year ?? null;
        return formatSessionDisplayName({
            sessionDay,
            sessionSeason,
            sessionYear,
            startDate,
            sessionStartTime24: currentSession.session_start_time24 ?? null,
            sessionEndTime24: currentSession.session_end_time24 ?? null,
        });
    }, [accountType, currentSession, currentTerm, scopeVersion]);
    useEffect(() => {
        if (!needsProfile) {
            return;
        }
        setProfileFirstName(profile?.first_name ?? "");
        setProfileLastName(profile?.last_name ?? "");
    }, [needsProfile, profile]);

    useEffect(() => {
        document.title = pageTitle === "DeckSupervisor.ca"
            ? pageTitle
            : `${pageTitle} | DeckSupervisor.ca`;
    }, [pageTitle]);

    useEffect(() => {
        cleanupLegacyInstructorPdfCache();
    }, []);

    useEffect(() => {
        return onStorageScopeChanged(() => {
            setScopeVersion((version) => version + 1);
        });
    }, []);

    useEffect(() => {
        const sessionId = currentSession?.id;
        if (privateLocked || capabilities || !selectedDay || !user || !sessionId) {
            return;
        }
        const students = getStudentsForDay(selectedDay, sessionId);
        if (students.length === 0) {
            return;
        }
        const localKey = getCustomRosterDayKey(selectedDay, sessionId, false);
        let active = true;
        const sync = async () => {
            try {
                const resolved = await resolveCustomRosters(
                    selectedDay,
                    sessionId,
                    students,
                );
                if (!active) {
                    return;
                }
                if (
                    resolved.length > 0 ||
                    getCustomRostersForDay(localKey).length > 0
                ) {
                    setCustomRostersForDay(localKey, resolved);
                }
            } catch (error) {
                console.error("Failed to sync custom rosters", error);
            }
        };
        void sync();
        return () => {
            active = false;
        };
    }, [privateLocked, capabilities, currentSession?.id, selectedDay, user, scopeVersion]);

    useEffect(() => {
        const sessionId = currentSession?.id?.trim() ?? "";
        const targetDay = (selectedDay || currentSession?.session_day || "")
            .trim();
        if (
            privateLocked || capabilities || currentSessionLoading || !currentSession || !sessionId || !targetDay
        ) {
            return;
        }
        const prefetchKey = `${sessionId}::${targetDay}`;
        if (attemptedPrintPrefetches.has(prefetchKey)) {
            return;
        }

        const students = getStudentsForDay(targetDay, sessionId);
        if (students.length === 0) {
            return;
        }
        attemptedPrintPrefetches.add(prefetchKey);

        let active = true;
        const prefetch = async () => {
            let customRosters = getCustomRostersForDay(
                getCustomRosterDayKey(targetDay, sessionId, !user),
            );
            if (user) {
                try {
                    customRosters = await resolveCustomRosters(
                        targetDay,
                        sessionId,
                        students,
                    );
                    if (!active) {
                        return;
                    }
                } catch (error) {
                    console.error(
                        "Failed to resolve custom rosters for schematic prefetch",
                        error,
                    );
                }
            }

            let storedLayout: StoredCourseLayout | null = null;
            if (user) {
                try {
                    const response = await loadSchematic(scopeOf(), sessionId);
                    if (!active) {
                        return;
                    }
                    const remote = response.schematic?.data;
                    if (remote?.codes?.length || remote?.instructors?.length) {
                        storedLayout = {
                            codes: remote.codes ?? [],
                            instructors: remote.instructors ?? [],
                        };
                    }
                } catch (error) {
                    if (isSupersededRead(error)) {
                        // An identity change ran while the read was in flight: no log, and the next attempt may run.
                        attemptedPrintPrefetches.delete(prefetchKey);
                        return;
                    }
                    console.error(
                        "Failed to load schematic for print prefetch",
                        error,
                    );
                }
            }

            await prefetchSchematicPdfs({
                day: targetDay,
                sessionId,
                session: currentSession,
                storedLayout,
                customRostersOverride: customRosters,
            });
        };

        void prefetch().catch((error) => {
            attemptedPrintPrefetches.delete(prefetchKey);
            console.error("Failed to prefetch print PDFs", error);
        });

        return () => {
            active = false;
        };
    }, [
        capabilities,
        privateLocked,
        currentSession,
        currentSessionLoading,
        selectedDay,
        user,
        scopeVersion,
    ]);

    const navBaseClasses =
        "flex items-center justify-start rounded-[10px] bg-white/10 px-3 py-2 text-accent transition hover:-translate-y-0.5 max-md:min-h-11";
    const navCollapsedClasses = isSidebarCollapsed
        ? "justify-center px-0 py-2 text-[0.85rem]"
        : "";
    const navCurrentClasses = "bg-accent text-secondary";
    const navHoverClasses = "hover:bg-hover hover:text-secondary";
    const displayName = profile?.first_name
        ? `${profile.first_name} ${profile.last_name}`.trim()
        : profile?.email ?? user?.email ?? "Guest";
    const showRosterUpload = !currentSession && !(selectedSessionId && (currentSessionLoading || privateLocked));
    const modern = !!capabilities && !isGuest;
    const path = (useMatch("/*")?.pathname ?? location.pathname).toLowerCase().replace(/\/+$/, "") || "/";
    const grouped = modern || isGuest;
    useMobileDrawer(grouped && isMobileNavOpen, setIsMobileNavOpen, sidebarRef, mobileMenuButtonRef);
    const preparing = modern && startingSetup && startingSetup.accountId === user?.id ? startingSetup : undefined;
    const setup = modern && (!!preparing || path === "/setup");
    const navigation = useNavigationSessionState(modern && isSessionPage(path));
    const creatingSession = modern && path === "/manage-sessions" && new URLSearchParams(location.search).get("new") === "1";
    const session = creatingSession || preparing ? undefined : navigation.session;
    if (setup) page = (
        <SetupHandoff starting={preparing} accountId={user?.id} sessionId={selectedSessionId}>
            {page}
        </SetupHandoff>
    );
    if (modern) page = <NavigationSessionContext.Provider value={navigation}>{page}</NavigationSessionContext.Provider>;
    const accountLabel = modern ? session?.role ?? "Account"
        : accountType === "full_time"
        ? "Full-time"
        : user
        ? "Part-time"
        : "Guest";
    const standardNavItems = [
        {
            to: "/",
            label: "Home",
            icon: <HomeIcon className="h-5 w-5" />,
        },
        {
            to: "/manage-sessions",
            label: "Manage Session",
            icon: <AdjustmentsHorizontalIcon className="h-5 w-5" />,
        },
        {
            to: "/schematic",
            label: "Schematic",
            icon: <CalendarDaysIcon className="h-5 w-5" />,
        },
        {
            to: "/device-exports",
            label: "Device Exports",
            icon: <ArrowDownTrayIcon className="h-5 w-5" />,
        },
        {
            to: "/results",
            label: "Attendance and Results",
            icon: <CalendarDaysIcon className="h-5 w-5" />,
        },
        {
            to: "/rosters",
            label: "Rosters",
            icon: <UsersIcon className="h-5 w-5" />,
        },
        {
            to: "/print",
            label: "Print",
            icon: <PrinterIcon className="h-5 w-5" />,
        },
        {
            to: "/session-planning",
            label: "Session Planning",
            icon: <ArrowsRightLeftIcon className="h-5 w-5" />,
        },
        {
            to: "/report-cards",
            label: "Report Cards",
            icon: <ClipboardDocumentListIcon className="h-5 w-5" />,
        },
        {
            to: "/staff-notes",
            label: "Notes",
            icon: <DocumentTextIcon className="h-5 w-5" />,
        },
        {
            to: "/account",
            label: "Account",
            icon: <UserCircleIcon className="h-5 w-5" />,
        },
    ];

    const fullTimeNavItems = [
        {
            to: "/",
            label: "Home",
            icon: <HomeIcon className="h-5 w-5" />,
        },
        {
            to: "/requests",
            label: "Requests",
            icon: <UserPlusIcon className="h-5 w-5" />,
        },
        {
            to: "/schematic",
            label: "Schematic",
            icon: <CalendarDaysIcon className="h-5 w-5" />,
        },
        {
            to: "/device-exports",
            label: "Device Exports",
            icon: <ArrowDownTrayIcon className="h-5 w-5" />,
        },
        {
            to: "/results",
            label: "Attendance and Results",
            icon: <CalendarDaysIcon className="h-5 w-5" />,
        },
        {
            to: "/rosters",
            label: "Rosters",
            icon: <UsersIcon className="h-5 w-5" />,
        },
        {
            to: "/session-planning",
            label: "Session Planning",
            icon: <ArrowsRightLeftIcon className="h-5 w-5" />,
        },
        {
            to: "/report-cards",
            label: "Report Cards",
            icon: <ClipboardDocumentListIcon className="h-5 w-5" />,
        },
        {
            to: "/staff-notes",
            label: "Notes",
            icon: <DocumentTextIcon className="h-5 w-5" />,
        },
        {
            to: "/full-timer-tools",
            label: "Full Timer Tools",
            icon: <ClockIcon className="h-5 w-5" />,
        },
        {
            to: "/team",
            label: "Team",
            icon: <UserGroupIcon className="h-5 w-5" />,
        },
        {
            to: "/account",
            label: "Account",
            icon: <UserCircleIcon className="h-5 w-5" />,
        },
    ];

    const navItems = accountType === "full_time"
        ? fullTimeNavItems
        : standardNavItems;

    const mobilePageName = navItems.find((item) =>
        isCurrentPage(item.to)
    )?.label ?? getMobileFallbackName(location.pathname);

    if (profileLoadFailed) {
        return (
            <main className="p-6 text-center">
                <p role="alert">We couldn’t load your profile.</p>
                <button className="m-3 underline" onClick={() => void refreshProfile()}>Retry</button>
                <button className="m-3 underline" onClick={() => void signOut()}>Sign out</button>
            </main>
        );
    }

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
                {capabilities && !isGuest && privateWorkspace.storageFailureWarning ? (
                    <div
                        role="status"
                        className="mb-4 rounded-2xl border border-amber-400 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900"
                    >
                        {privateWorkspace.storageFailureWarning}
                    </div>
                ) : null}
                {capabilities && !isGuest && privateWorkspace.isLocked && location.pathname === "/rosters" ? (
                    <div
                        role="status"
                        className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-xs font-semibold text-secondary"
                    >
                        {unlockFailed
                            ? <span role="alert">Unable to unlock. Check your connection and try again.</span>
                            : <span>Private workspace locked. Saved rosters are hidden until unlocked.</span>}
                        <button
                            type="button"
                            className="rounded-xl bg-primary px-3 py-1 text-white"
                            onClick={unlock}
                        >
                            Unlock
                        </button>
                    </div>
                ) : null}
                <div className="flex min-h-0 flex-1">{page}</div>
                </main>

                {needsProfile
                    ? (
                        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                            <div className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-lg">
                                <h2 className="text-lg font-semibold">
                                    Complete your profile
                                </h2>
                                <p className="mt-2 text-sm text-secondary/70">
                                    Add your first and last name so full-time
                                    users can invite you to teams.
                                </p>
                                <div className="mt-4 flex flex-col gap-3">
                                    <input
                                        className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary"
                                        placeholder="First name"
                                        value={profileFirstName}
                                        onChange={(event) =>
                                            setProfileFirstName(
                                                event.target.value,
                                            )}
                                    />
                                    <input
                                        className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary"
                                        placeholder="Last name"
                                        value={profileLastName}
                                        onChange={(event) =>
                                            setProfileLastName(
                                                event.target.value,
                                            )}
                                    />
                                    {profileError
                                        ? (
                                            <p className="text-sm font-semibold text-danger">
                                                {profileError}
                                            </p>
                                        )
                                        : null}
                                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                                        <button
                                            type="button"
                                            className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-secondary"
                                            onClick={async () => {
                                                const trimmedFirst =
                                                    profileFirstName.trim();
                                                const trimmedLast =
                                                    profileLastName.trim();
                                                if (
                                                    !trimmedFirst ||
                                                    !trimmedLast
                                                ) {
                                                    setProfileError(
                                                        "Please enter your first and last name.",
                                                    );
                                                    return;
                                                }
                                                setProfileError("");
                                                await completeProfile(
                                                    trimmedFirst,
                                                    trimmedLast,
                                                );
                                            }}
                                        >
                                            Save Profile
                                        </button>
                                        {!modern && <Link
                                            className="rounded-2xl border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:bg-bg"
                                            to="/instructor"
                                        >
                                            Instructor View
                                        </Link>}
                                        <button
                                            type="button"
                                            className="rounded-2xl border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg"
                                            onClick={async () => {
                                                if (!confirmPrivateSignOut()) return;
                                                await signOut();
                                                navigate("/sign-in");
                                            }}
                                        >
                                            Sign Out
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )
                    : null}
            </div>
        );
    }

    return (
        <div
            id="layout-shell"
            data-component="layout-shell"
            className="flex h-dvh overflow-hidden max-md:flex-col"
        >
            <aside
                ref={sidebarRef}
                id="layout-sidebar"
                data-component="layout-sidebar"
                className={grouped ? `flex w-72 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain bg-[var(--rail)] px-5 pb-5 text-[var(--rail-text)] [--focus:var(--rail-focus)] max-lg:w-60 max-md:fixed max-md:inset-x-0 max-md:top-[52px] max-md:z-40 max-md:max-h-[calc(100dvh-52px)] max-md:w-auto max-md:p-4 max-md:shadow-xl print:hidden${isMobileNavOpen ? "" : " max-md:hidden"}`
                    : `flex h-screen shrink-0 flex-col gap-6 overflow-y-auto bg-primary px-6 pt-6 pb-6 text-accent transition-[width] duration-300 ${
                    isSidebarCollapsed ? "w-[84px]" : "w-72"
                } max-md:fixed max-md:inset-x-2 max-md:top-[52px] max-md:z-40 max-md:h-auto max-md:max-h-[calc(100dvh-52px-0.5rem)] max-md:w-auto max-md:gap-4 max-md:rounded-b-2xl max-md:bg-[#1f86cc] max-md:p-4 max-md:shadow-2xl${
                    isMobileNavOpen ? "" : " max-md:hidden"
                }`}
            >
                {grouped ? <>
                    {setup ? <>
                        <Link className="flex min-h-16 items-center text-lg font-semibold" to="/">DeckSupervisor.ca</Link>
                        <div id="setup-sidebar" />
                        <div id="setup-navigation" />
                    </> : <GroupedNavigation session={session} onNavigate={() => setIsMobileNavOpen(false)}>
                        {isGuest && <section className="grid gap-2 text-sm">
                            <h2 className="px-3 text-xs font-semibold uppercase tracking-wider">Current Session</h2>
                            <p className="px-3">{privateLocked ? "Workspace locked" : currentSessionName || "No session selected"}</p>
                            {showRosterUpload && (
                                <button type="button" className={railButton} onClick={() => {
                                    setIsMobileNavOpen(false);
                                    if (privateLocked) unlock();
                                    else requestCsvFile();
                                }}>
                                    <ArrowUpTrayIcon className="size-5 shrink-0" aria-hidden="true" />
                                    {privateLocked ? "Unlock to upload roster" : "Upload Roster"}
                                </button>
                            )}
                            {unlockFailed && !protectedPage && <p role="alert">Unable to unlock. Check your connection and try again.</p>}
                        </section>}
                    </GroupedNavigation>}
                    <div className="mt-auto grid gap-1 border-t border-white/30 pt-3">
                        {isGuest ? <>
                            <p className="px-3 text-sm font-semibold">Guest</p>
                            {!privateLocked && <button className={railButton} type="button" onClick={() => {
                                if (!window.confirm("Locking clears temporary guest data. Continue?")) return;
                                privateWorkspace.lockNow("manual");
                                setIsMobileNavOpen(false);
                            }}>Lock workspace</button>}
                        </> : <>
                            <button className={railButton} type="button" onClick={() => {
                                if (privateWorkspace.isLocked) unlock();
                                else privateWorkspace.lockNow("manual");
                            }}>{privateWorkspace.isLocked ? "Unlock workspace" : "Lock workspace"}</button>
                            {unlockFailed && <p role="alert">Unable to unlock. Check your connection and try again.</p>}
                            <button className={railButton} type="button" onClick={async () => {
                                if (!confirmPrivateSignOut()) return;
                                await signOut();
                                navigate("/sign-in");
                            }}>Logout</button>
                        </>}
                    </div>
                </> : <>
                <div className="flex flex-col gap-1.5 max-md:hidden">
                    <span className="flex items-center justify-between gap-3">
                        <Link to="/" className="text-accent no-underline">
                            {!isSidebarCollapsed && (
                                <h1 className="text-[1.2rem] font-semibold leading-tight">
                                    DeckSupervisor.ca
                                </h1>
                            )}
                        </Link>
                        <button
                            type="button"
                            className="mt-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-accent max-md:hidden"
                            onClick={() =>
                                setIsSidebarCollapsed((value) => !value)}
                            aria-label={isSidebarCollapsed
                                ? "Expand sidebar"
                                : "Collapse sidebar"}
                        >
                            {isSidebarCollapsed ? "›" : "‹"}
                        </button>
                    </span>
                    {!isSidebarCollapsed && (
                        <p className="text-[0.95rem] opacity-80">{pageTitle}</p>
                    )}
                </div>

                {!isSidebarCollapsed && !capabilities && (
                    <div className="flex flex-col gap-2">
                        <h3 className="text-[0.95rem] font-semibold">
                            {accountType === "full_time"
                                ? "Current Session Term"
                                : "Current Session"}
                        </h3>
                        <div className="w-full rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary">
                            {currentSessionName || (accountType === "full_time"
                                ? "No term selected"
                                : "No session selected")}
                        </div>
                    </div>
                )}

                {!isSidebarCollapsed && accountType === "full_time" && (
                    <div className="flex flex-col gap-2">
                        <h3 className="text-[0.95rem] font-semibold">
                            Current Team
                        </h3>
                        <div className="w-full rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary">
                            {currentTeam?.name ||
                                (teamLoading
                                    ? "Loading teams..."
                                    : "No team selected")}
                        </div>
                    </div>
                )}

                {!isSidebarCollapsed && !capabilities && showRosterUpload && (
                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            className="flex h-12 items-center justify-center rounded-[10px] border border-dashed border-white/50 bg-white/10 px-2 text-center text-sm font-medium text-accent transition hover:-translate-y-0.5 hover:bg-hover"
                            onClick={() => {
                                setIsMobileNavOpen(false);
                                if (privateLocked) unlock();
                                else requestCsvFile();
                            }}
                        >
                            {privateLocked ? "Unlock to upload roster" : "Upload Roster"}
                        </button>
                    </div>
                )}

                <nav
                    id="layout-nav"
                    data-component="layout-nav"
                    className="flex flex-col gap-3"
                >
                    {navItems.map((item) => (
                        <Link
                            key={item.to}
                            to={item.to}
                            className={`${navBaseClasses} ${navCollapsedClasses} ${
                                isCurrentPage(item.to)
                                    ? navCurrentClasses
                                    : navHoverClasses
                            }`}
                            aria-label={item.label}
                            onClick={() => setIsMobileNavOpen(false)}
                        >
                            {isSidebarCollapsed
                                ? (
                                    <>
                                        {item.icon}
                                        <span className="sr-only">
                                            {item.label}
                                        </span>
                                    </>
                                )
                                : (
                                    <span className="flex items-center gap-2">
                                        {item.icon}
                                        {item.label}
                                    </span>
                                )}
                        </Link>
                    ))}
                </nav>

                {!isSidebarCollapsed && (
                    <div className="sticky bottom-0 mt-auto flex flex-col gap-2 bg-primary px-3 py-3 max-md:static max-md:bg-transparent max-md:p-0">
                        <h3 className="text-[0.95rem] font-semibold">
                            Account
                        </h3>
                        <div className="rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-sm text-secondary">
                            <p className="font-semibold">{displayName}</p>
                            <p className="text-xs uppercase tracking-wide text-secondary/70">
                                {accountLabel}
                            </p>
                        </div>
                        <ColourModeToggle />
                        {!capabilities && (
                            <Link
                                to="/instructor"
                                className="rounded-2xl bg-white/10 px-3 py-2 text-center text-sm font-semibold text-accent transition hover:bg-accent hover:text-secondary max-md:flex max-md:min-h-11 max-md:items-center max-md:justify-center"
                                onClick={() => setIsMobileNavOpen(false)}
                            >
                                Instructor View
                            </Link>
                        )}
                        {(capabilities || legacyAccount) && !isGuest && (
                            <button
                                type="button"
                                className="rounded-2xl border border-secondary/40 px-3 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent max-md:flex max-md:min-h-11 max-md:items-center max-md:justify-center"
                                onClick={() => {
                                    if (privateWorkspace.isLocked) {
                                        unlock();
                                    } else {
                                        privateWorkspace.lockNow("manual");
                                    }
                                }}
                            >
                                {privateWorkspace.isLocked ? "Unlock workspace" : "Lock workspace"}
                            </button>
                        )}
                        <button
                            type="button"
                            className="rounded-2xl border border-secondary/40 px-3 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent max-md:flex max-md:min-h-11 max-md:items-center max-md:justify-center"
                            onClick={async () => {
                                if (!confirmPrivateSignOut()) return;
                                await signOut();
                                navigate("/sign-in");
                            }}
                        >
                            Logout
                        </button>
                    </div>
                )}
                </>}
            </aside>

            {isMobileNavOpen
                ? (
                    <div
                        className="fixed inset-x-0 bottom-0 top-[52px] z-30 md:hidden"
                        aria-hidden="true"
                        onClick={() => setIsMobileNavOpen(false)}
                    />
                )
                : null}
            <header
                data-component="layout-mobile-header"
                className="relative z-40 flex h-[52px] shrink-0 items-center justify-between gap-3 bg-[var(--rail)] px-4 text-white [--focus:var(--rail-focus)] md:hidden"
            >
                <div className="min-w-0">
                    <Link
                        to="/"
                        className="block truncate text-sm font-semibold leading-tight text-white no-underline"
                    >
                        DeckSupervisor.ca
                    </Link>
                    <p className="truncate text-xs opacity-90">
                        {isGuest ? "Guest • " + mobilePageName : modern ? session ? session.role + " • " + session.label : mobilePageName : "Supervisor • " + mobilePageName}
                    </p>
                </div>
                <button
                    ref={mobileMenuButtonRef}
                    type="button"
                    className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded bg-white/20 px-2 text-white"
                    aria-label={isMobileNavOpen ? "Close menu" : setup ? "Open setup tasks" : "Open menu"}
                    aria-expanded={isMobileNavOpen}
                    aria-controls="layout-sidebar"
                    onClick={() => {
                        if (isMobileNavOpen) {
                            setIsMobileNavOpen(false);
                            return;
                        }
                        setIsSidebarCollapsed(false);
                        setIsMobileNavOpen(true);
                    }}
                >
                    {setup && !isMobileNavOpen && <span className="text-xs font-medium">Tasks</span>}
                    {isMobileNavOpen
                        ? <XMarkIcon className="h-6 w-6" aria-hidden="true" />
                        : <Bars3Icon className="h-6 w-6" aria-hidden="true" />}
                </button>
            </header>

            <main
                id="layout-main"
                data-component="layout-main"
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-8 max-md:p-4"
            >
                <AppNoticeBanner />
                {grouped && <SessionHeader session={session}>
                    {user && <ContextualHelp key={user.id} path={path} compactOnMobile={!!session} />}
                </SessionHeader>}
                {capabilities && !isGuest && privateWorkspace.storageFailureWarning ? (
                    <div
                        role="status"
                        className="mb-4 rounded-2xl border border-amber-400 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900"
                    >
                        {privateWorkspace.storageFailureWarning}
                    </div>
                ) : null}
                {capabilities && !isGuest && privateWorkspace.isLocked && location.pathname === "/rosters" ? (
                    <div
                        role="status"
                        className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-secondary/30 bg-accent px-4 py-2 text-xs font-semibold text-secondary"
                    >
                        {unlockFailed
                            ? <span role="alert">Unable to unlock. Check your connection and try again.</span>
                            : <span>Private workspace locked. Saved rosters are hidden until unlocked.</span>}
                        <button
                            type="button"
                            className="rounded-xl bg-primary px-3 py-1 text-white"
                            onClick={unlock}
                        >
                            Unlock
                        </button>
                    </div>
                ) : null}
                {!modern && user && !isGuest && <ContextualHelp key={user.id} path={location.pathname} />}
                <div className="flex min-h-0 min-w-0 flex-1 [&>*]:min-w-0" key={privateLocked && location.pathname === "/" ? "locked" : "active"}>{page}</div>
            </main>

            {needsProfile
                ? (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                        <div className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-lg">
                            <h2 className="text-lg font-semibold">
                                Complete your profile
                            </h2>
                            <p className="mt-2 text-sm text-secondary/70">
                                Add your first and last name so full-time users
                                can invite you to teams.
                            </p>
                            <div className="mt-4 flex flex-col gap-3">
                                <input
                                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-md:min-h-11 max-md:text-base"
                                    placeholder="First name"
                                    value={profileFirstName}
                                    onChange={(event) =>
                                        setProfileFirstName(event.target.value)}
                                />
                                <input
                                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-md:min-h-11 max-md:text-base"
                                    placeholder="Last name"
                                    value={profileLastName}
                                    onChange={(event) =>
                                        setProfileLastName(event.target.value)}
                                />
                                {profileError
                                    ? (
                                        <p className="text-sm font-semibold text-danger">
                                            {profileError}
                                        </p>
                                    )
                                    : null}
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                                    <button
                                        type="button"
                                        className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-secondary max-md:inline-flex max-md:min-h-11 max-md:items-center"
                                        onClick={async () => {
                                            const trimmedFirst =
                                                profileFirstName.trim();
                                            const trimmedLast = profileLastName
                                                .trim();
                                            if (!trimmedFirst || !trimmedLast) {
                                                setProfileError(
                                                    "Please enter your first and last name.",
                                                );
                                                return;
                                            }
                                            setProfileError("");
                                            await completeProfile(
                                                trimmedFirst,
                                                trimmedLast,
                                            );
                                        }}
                                    >
                                        Save Profile
                                    </button>
                                    {!modern && <Link
                                        className="rounded-2xl border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:bg-bg max-md:inline-flex max-md:min-h-11 max-md:items-center"
                                        to="/instructor"
                                    >
                                        Instructor View
                                    </Link>}
                                    <button
                                        type="button"
                                        className="rounded-2xl border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg max-md:inline-flex max-md:min-h-11 max-md:items-center"
                                        onClick={async () => {
                                            if (!confirmPrivateSignOut()) return;
                                            await signOut();
                                            navigate("/sign-in");
                                        }}
                                    >
                                        Sign Out
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )
                : null}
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

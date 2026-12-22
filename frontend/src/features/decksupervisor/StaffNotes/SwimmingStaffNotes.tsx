import { Link } from "react-router-dom";
import { useSelectedSession } from "../Schematic/useSelectedSession";
import { useContext, useEffect, useMemo, useState } from "react";
import { NavigationSessionContext } from "../../../app/layout/useNavigationSession";
import { ActionButton, Card, Notice, PageShell, SegmentedTabs } from "../../../general-components";
import {
    type AccountCapabilities,
    sessionsApi,
    staffApi,
    type StaffAppointments,
    type SwimmingCentre,
    type SwimmingSession,
    type SwimmingSessionLibrary,
} from "../../../lib/serverApi";
import { type ReportBuilderPlaceOption, ReportTemplateBuilder } from "../../../shared/report-builder";
import { getSessionAccess, useSessionAccessTime } from "../../../shared/session/sessionAccess";
import { formatSessionTermLabel, formatSessionTimeRange } from "../../../shared/session/sessionLabels";
import {
    managesSwimming,
    SWIMMING,
    type WorkflowCapabilities,
} from "../../../state/api/accounts/accountCapabilities";
import {
    formatAccessBadge,
    getWeekdayLabel,
    normalizeTimeInput,
} from "../session-management/utils/swimmingSessions";
import { SessionNotes } from "./SessionNotes";
import { SessionReports } from "./SessionReports";

type Props = {
    userId: string;
    capabilities: AccountCapabilities;
    workflowCapabilities: WorkflowCapabilities;
};

type StaffNotesTab = "notes" | "reports";

function formatSessionOptionLabel(
    session: SwimmingSession,
    centres: SwimmingCentre[],
): string {
    const centreName =
        session.centre_name ||
        centres.find((c) => c.id === session.centre_id)?.name ||
        session.centre_id;
    const day = getWeekdayLabel(session.weekday);
    const term = formatSessionTermLabel(
        session.season,
        session.year,
        session.start_date,
    );
    const time = formatSessionTimeRange(
        normalizeTimeInput(session.start_time),
        normalizeTimeInput(session.end_time),
    );
    const parts = [day, term, time, centreName].filter(Boolean);
    const base = parts.join(" · ");
    const access = session.access ? ` (${formatAccessBadge(session.access)})` : "";
    const archived = session.archived_at ? " [Archived]" : "";
    return `${base}${access}${archived}`;
}

/**
 * Capability-driven Swimming Staff Notes & Reports page (Modules 13, 14).
 * Keeps session drafts and report selections local to the active account and session.
 */
export default function SwimmingStaffNotes(props: Props) {
    return <SwimmingStaffNotesPage key={props.userId} {...props} />;
}

function SwimmingStaffNotesPage({
    userId,
    capabilities,
    workflowCapabilities,
}: Props) {
    const isSwimmingProgrammer = managesSwimming(capabilities);
    const hasAccess =
        workflowCapabilities.supervisor ||
        workflowCapabilities.instructor ||
        isSwimmingProgrammer;

    const { library } = useContext(NavigationSessionContext);
    const [local, setLocal] = useState<SwimmingSessionLibrary>();
    const [retry, setRetry] = useState(0);
    const source = library ?? local;
    const sessions = useMemo(() => (source?.sessions ?? []).filter(
        row => !row.program_id || row.program_id === SWIMMING,
    ), [source]);
    const sessionAccessTime = useSessionAccessTime(sessions);
    const centres = source?.centres ?? [];
    const [places, setPlaces] = useState<Pick<StaffAppointments, "centres" | "families">>();
    const [sessionsError, setSessionsError] = useState("");
    const loadingSessions = hasAccess && !source && !sessionsError;
    const selectedSessionId = useSelectedSession();

    const [activeTab, setActiveTab] = useState<StaffNotesTab>("notes");

    const [templateChangeCount, setTemplateChangeCount] = useState(0);

    const programmerScopes = useMemo(
        () =>
            capabilities.roles
                .filter((r) => r.role === "programmer" && r.programId === SWIMMING)
                .flatMap((r) => r.scopes),
        [capabilities.roles],
    );

    // Only the programmer's report builder needs names outside the session
    // library. Don't wait for the appointment directory to open notes.
    const needsPlaces = isSwimmingProgrammer && !!source && programmerScopes.some(scope =>
        scope.familyId || (scope.centreId && !centres.some(centre => centre.id === scope.centreId)));
    useEffect(() => {
        if (!needsPlaces || activeTab !== "reports" || places) return;
        let active = true;
        void staffApi.appointments().then(({ centres, families }) => {
            if (active) setPlaces({ centres, families });
        }).catch(() => { /* Scope IDs remain available when names cannot be loaded. */ });
        return () => { active = false; };
    }, [activeTab, needsPlaces, places]);

    const { scopedCentres, scopedFamilies } = useMemo(
        () => {
            const centreNames = new Map<string, string>();
            for (const c of centres) centreNames.set(c.id, c.name);
            for (const c of places?.centres ?? []) centreNames.set(c.id, c.name);
            const familyNames = new Map<string, string>();
            for (const f of places?.families ?? []) familyNames.set(f.id, f.name);

            const nextCentres = new Map<string, ReportBuilderPlaceOption>();
            const nextFamilies = new Map<string, ReportBuilderPlaceOption>();
            for (const scope of programmerScopes) {
                if (scope.centreId) {
                    nextCentres.set(scope.centreId, {
                        id: scope.centreId,
                        name: centreNames.get(scope.centreId) ?? scope.centreId,
                    });
                }
                if (scope.familyId) {
                    nextFamilies.set(scope.familyId, {
                        id: scope.familyId,
                        name: familyNames.get(scope.familyId) ?? scope.familyId,
                    });
                }
            }
            return { scopedCentres: [...nextCentres.values()], scopedFamilies: [...nextFamilies.values()] };
        },
        [programmerScopes, centres, places],
    );

    useEffect(() => {
        setLocal(undefined);
        setSessionsError("");
        if (!hasAccess || library) return;
        const controller = new AbortController();
        void sessionsApi.mine(controller.signal).then(data => {
            if (!controller.signal.aborted) setLocal(data);
        }).catch(error => {
            if (!controller.signal.aborted) setSessionsError(
                error instanceof Error ? error.message : "Failed to load accessible sessions.",
            );
        });
        return () => controller.abort();
    }, [hasAccess, library, userId, retry]);

    const match = sessions.find((session) => session.id === selectedSessionId);
    const permissions = match && getSessionAccess(match, sessionAccessTime);
    const selectedSession = permissions?.mode ? match ?? null : null;
    const canAccessSessionReports = permissions?.canReadReports ?? false;
    const canSeeReportsTab = isSwimmingProgrammer || canAccessSessionReports;
    // Keep a draft when switching tabs, but discard it when the session or
    // the user's permission to read or edit that session changes.
    const sessionScope = selectedSession
        ? JSON.stringify([selectedSession.id, permissions?.mode, permissions?.canWriteNotes,
            permissions?.canSubmitReports, selectedSession.archived_at])
        : "no-session";
    const visibleTab = activeTab === "reports" && !isSwimmingProgrammer && !canAccessSessionReports
        ? "notes"
        : activeTab;

    if (!hasAccess) {
        return (
            <PageShell id="staff-notes-page" data-component="swimming-staff-notes" maxWidth="5xl">
                <h2 className="text-2xl font-semibold text-secondary">
                    Notes &amp; Reports
                </h2>
                <Notice tone="info">
                    No Swimming sessions or staff note permissions are active for this account.
                </Notice>
            </PageShell>
        );
    }

    return (
        <PageShell
            id="staff-notes-page"
            data-component="swimming-staff-notes"
            maxWidth="5xl"
            className="min-w-0"
        >
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-2xl font-semibold text-secondary">
                        Notes &amp; Reports
                    </h2>
                    <p className="text-xs text-secondary/75">
                        Scoped to your assigned Swimming sessions and management scopes.
                    </p>
                </div>
            </header>

            {sessionsError && (
                <Notice tone="danger" role="alert">
                    {sessionsError} <ActionButton size="sm" variant="outline" onClick={() => setRetry(n => n + 1)}>Retry</ActionButton>
                </Notice>
            )}

            <Card className="flex flex-col gap-4">
                {loadingSessions ? (
                    <p role="status" className="text-sm text-secondary/75">
                        Loading accessible sessions…
                    </p>
                ) : selectedSession && permissions?.mode ? (
                    <p className="text-sm font-semibold text-secondary">
                        {formatSessionOptionLabel({ ...selectedSession, access: permissions.mode }, centres)}
                    </p>
                ) : (
                    <Link to="/" className="font-semibold text-primary underline">Choose a session on Home</Link>
                )}

                {canSeeReportsTab && (
                    <SegmentedTabs
                        activeKey={visibleTab}
                        onChange={(next) => setActiveTab(next)}
                        items={[
                            { key: "notes", label: "Session Notes" },
                            { key: "reports", label: "Session Reports" },
                        ]}
                    />
                )}
            </Card>

            <SessionNotes
                key={sessionScope}
                selectedSession={selectedSession}
                userId={userId}
                visible={!!selectedSession && visibleTab === "notes"}
            />

            {visibleTab === "reports" && canSeeReportsTab && (
                <div className="flex flex-col gap-6">
                    {selectedSession && canAccessSessionReports && (
                        <SessionReports
                            key={sessionScope}
                            selectedSession={selectedSession}
                            userId={userId}
                            templateChangeCount={templateChangeCount}
                        />
                    )}

                    {isSwimmingProgrammer && (
                        <ReportTemplateBuilder
                            programId={SWIMMING}
                            programLabel="Swimming"
                            centres={scopedCentres}
                            families={scopedFamilies}
                            onTemplatesChanged={() => setTemplateChangeCount((count) => count + 1)}
                        />
                    )}
                </div>
            )}
        </PageShell>
    );
}

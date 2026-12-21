import FullTimeScopePanel from "../session-management/FullTimeScopePanel/FullTimeScopePanel.component";

import NewSessionPanel from "../session-management/NewSessionPanel/NewSessionPanel.component";

import SessionSelectionPanel from "../session-management/SessionSelectionPanel/SessionSelectionPanel.component";

import { TutorialLibraryButton } from "../../../shared/tutorials/TutorialLibraryButton.component";

import { useAuth } from "../../../app/providers/AuthContext";
import SwimmingDashboard from "./SwimmingDashboard";
import { useDashboardLogic } from "./Dashboard.logic";

function DashboardPage() {
    const { user, capabilities, workflowCapabilities, loading, isGuest, accountType, initialHome, takeSignInHome } =
        useAuth();
    if (loading || (user && accountType === null && !capabilities)) {
        return <p role="status">Loading Home…</p>;
    }
    if (user && capabilities && !isGuest) {
        return (
            <SwimmingDashboard
                key={user.id}
                userId={user.id}
                capabilities={capabilities}
                initialHome={initialHome}
                takeSignInHome={takeSignInHome}
                workflowCapabilities={workflowCapabilities}
            />
        );
    }
    return <LegacyDashboardPage />;
}

function LegacyDashboardPage() {
    const viewModel = useDashboardLogic();
    const {
        accountType,
        activePanel,
        setActivePanel,
        currentTeamId,
        currentTerm,
        teams,
        teamsLoading,
        dashboardScope,
        requestCsvFile,
        newSessionForm,
        isGuest,
        selectionData,
        scopeSync,
        selectMessage,
        handleSelectLocalSession,
        handleSelectDbSession,
        handleOpenSharedSession,
    } = viewModel;
    return (
        <div
            id="dashboard-page"
            data-component="dashboard-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        >
            {accountType !== "full_time" && activePanel !== "options"
                ? (
                    <button
                        type="button"
                        className="flex w-fit items-center gap-2 rounded-full bg-secondary px-4 py-2 text-accent transition hover:-translate-y-0.5 hover:bg-primary max-lg:min-h-11"
                        onClick={() => setActivePanel("options")}
                    >
                        ← Back
                    </button>
                )
                : null}
            <div className="flex min-h-[75vh] w-full flex-col items-center justify-center gap-6 max-lg:shrink-0">
                {activePanel === "options"
                    ? (
                        <>
                            <TutorialLibraryButton />
                            {accountType === "full_time"
                                ? (
                                    <FullTimeScopePanel
                                        currentTeamId={currentTeamId}
                                        currentTerm={currentTerm}
                                        teams={teams}
                                        teamsLoading={teamsLoading}
                                        teamTermSessionsLoading={dashboardScope
                                            .teamTermSessionsLoading}
                                        selectedFullTimeYear={dashboardScope
                                            .selectedFullTimeYear}
                                        fullTimeSessionTerms={dashboardScope
                                            .fullTimeSessionTerms}
                                        fullTimeTermYears={dashboardScope
                                            .fullTimeTermYears}
                                        fullTimeTermsForSelectedYear={dashboardScope
                                            .fullTimeTermsForSelectedYear}
                                        seasonOptions={dashboardScope
                                            .seasonOptions}
                                        onSelectTeam={dashboardScope
                                            .handleSelectFullTimeTeam}
                                        onSelectYear={dashboardScope
                                            .handleSelectFullTimeYear}
                                        onSelectSeason={dashboardScope
                                            .handleSelectFullTimeSeason}
                                        onRequestCsvFile={requestCsvFile}
                                    />
                                )
                                : null}
                            {accountType !== "full_time"
                                ? (
                                    <>
                                        <button
                                            type="button"
                                            className="w-80 max-lg:max-w-full rounded-card border-2 border-secondary bg-secondary px-8 py-10 text-center text-xl font-semibold text-accent shadow-md transition hover:-translate-y-0.5 hover:bg-primary"
                                            onClick={() => requestCsvFile()}
                                        >
                                            Upload CSV and Choose Session
                                        </button>
                                        <button
                                            type="button"
                                            className="w-80 max-lg:max-w-full rounded-card border-2 border-secondary/20 bg-accent px-8 py-10 text-center text-xl font-semibold text-secondary shadow-md transition hover:-translate-y-0.5 hover:border-secondary"
                                            onClick={() =>
                                                setActivePanel("new-session")}
                                        >
                                            Start New Session
                                        </button>
                                        <button
                                            type="button"
                                            className="w-80 max-lg:max-w-full rounded-card border-2 border-secondary/20 bg-accent px-8 py-10 text-center text-xl font-semibold text-secondary shadow-md transition hover:-translate-y-0.5 hover:border-secondary"
                                            onClick={() =>
                                                setActivePanel(
                                                    "select-session",
                                                )}
                                        >
                                            Select Existing Session
                                        </button>
                                    </>
                                )
                                : null}
                        </>
                    )
                    : activePanel === "new-session"
                        ? (
                            <NewSessionPanel
                                form={newSessionForm}
                                isGuest={isGuest}
                                teams={teams}
                            />
                        )
                        : (
                            <SessionSelectionPanel
                                isGuest={isGuest}
                                sessions={selectionData.sessions}
                                sharedSessions={selectionData.sharedSessions}
                                currentSessionId={scopeSync.currentSessionId}
                                selectMessage={selectMessage}
                                onSelectLocalSession={handleSelectLocalSession}
                                onSelectDbSession={handleSelectDbSession}
                                onOpenSharedSession={handleOpenSharedSession}
                            />
                        )}
            </div>
        </div>
    );
}

export default DashboardPage;


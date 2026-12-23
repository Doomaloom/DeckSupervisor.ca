import { useAuth } from "../../../app/providers/AuthContext";
import { TutorialLibraryButton } from "../../../shared/tutorials/TutorialLibraryButton.component";
import NewSessionPanel from "../session-management/NewSessionPanel/NewSessionPanel.component";
import SessionSelectionPanel from "../session-management/SessionSelectionPanel/SessionSelectionPanel.component";
import { hasSessionCapabilities } from "../session-management/utils/swimmingSessions";
import SwimmingDashboard from "./SwimmingDashboard";
import { useGuestDashboard } from "./Dashboard.logic";

export default function DashboardPage() {
    const { user, profile, capabilities, workflowCapabilities, loading, isGuest, initialHome, takeSignInHome } = useAuth();
    if (loading) return <p role="status">Loading Home…</p>;
    if (!user && isGuest) return <GuestDashboard />;
    if (!user || isGuest || !hasSessionCapabilities(user.id, profile?.id, capabilities)) {
        return <p role="alert">Sign in again to verify your account.</p>;
    }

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

function GuestDashboard() {
    const {
        activePanel,
        setActivePanel,
        requestCsvFile,
        newSessionForm,
        currentSessionId,
        sessions,
        selectSession,
    } = useGuestDashboard();

    return (
        <div
            id="dashboard-page"
            data-component="dashboard-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        >
            {activePanel !== "options" && (
                <button
                    type="button"
                    className="flex w-fit items-center gap-2 rounded-full bg-secondary px-4 py-2 text-accent transition hover:-translate-y-0.5 hover:bg-primary max-lg:min-h-11"
                    onClick={() => setActivePanel("options")}
                >
                    ← Back
                </button>
            )}
            <div className="flex min-h-[75vh] w-full flex-col items-center justify-center gap-6 max-lg:shrink-0">
                {activePanel === "options" && (
                    <>
                        <TutorialLibraryButton />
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
                            onClick={() => setActivePanel("new-session")}
                        >
                            Start New Session
                        </button>
                        <button
                            type="button"
                            className="w-80 max-lg:max-w-full rounded-card border-2 border-secondary/20 bg-accent px-8 py-10 text-center text-xl font-semibold text-secondary shadow-md transition hover:-translate-y-0.5 hover:border-secondary"
                            onClick={() => setActivePanel("select-session")}
                        >
                            Select Existing Session
                        </button>
                    </>
                )}
                {activePanel === "new-session" && <NewSessionPanel form={newSessionForm} />}
                {activePanel === "select-session" && (
                    <SessionSelectionPanel
                        sessions={sessions}
                        currentSessionId={currentSessionId}
                        onSelectSession={selectSession}
                    />
                )}
            </div>
        </div>
    );
}

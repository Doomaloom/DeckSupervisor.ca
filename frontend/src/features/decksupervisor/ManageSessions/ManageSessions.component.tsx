import { useAuth } from "../../../app/providers/AuthContext";
import SessionInstructorsEditor from "../session-management/SessionInstructorsEditor/SessionInstructorsEditor.component";
import SessionFormFields from "../session-management/SessionFormFields/SessionFormFields.component";
import SessionSummaryCard from "../session-management/SessionSummaryCard/SessionSummaryCard.component";
import { useManageSessionForm } from "../session-management/hooks/useManageSessionForm";
import { hasSessionCapabilities } from "../session-management/utils/swimmingSessions";
import { useManageSessionsLogic } from "./ManageSessions.logic";
import SwimmingManageSessions from "./SwimmingManageSessions";

export default function ManageSessionsPage() {
    const { user, profile, capabilities, workflowCapabilities, loading, isGuest } = useAuth();
    if (loading) return <p role="status">Loading sessions…</p>;
    if (!user && isGuest) return <GuestManageSessions />;
    if (!user || isGuest || !hasSessionCapabilities(user.id, profile?.id, capabilities) ||
        capabilities.emailConfirmed !== true) {
        return <p role="alert">Sign in again to verify your account.</p>;
    }
    return (
        <SwimmingManageSessions
            key={user.id}
            userId={user.id}
            capabilities={capabilities}
            workflowCapabilities={workflowCapabilities}
        />
    );
}

function GuestManageSessions() {
    const { currentSession, scope } = useManageSessionsLogic();
    return (
        <div
            id="manage-sessions-page"
            data-component="manage-sessions-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        >
            <h2 className="text-2xl font-semibold text-secondary">Manage Sessions</h2>
            {currentSession ? (
                <GuestSessionEditor key={currentSession.id} session={currentSession} scope={scope} />
            ) : (
                <p className="mt-2 font-semibold text-secondary">
                    No session selected. Choose one from Home → Select Existing Session.
                </p>
            )}
        </div>
    );
}

function GuestSessionEditor(props: Parameters<typeof useManageSessionForm>[0]) {
    const form = useManageSessionForm(props);
    return (
        <form
            className="flex flex-col gap-6 max-lg:[&_select]:min-w-0 max-lg:[&_select]:min-h-11 max-lg:[&_input]:min-h-11 max-lg:[&_input]:text-base max-lg:[&_button]:min-h-11"
            onSubmit={form.handleUpdateSession}
        >
            <section
                className="rounded-card border-2 border-secondary/20 bg-accent p-5 text-secondary shadow-md"
                aria-labelledby="session-details-heading"
            >
                <h3 id="session-details-heading" className="mb-4 text-xl font-semibold">Session Details</h3>
                <SessionSummaryCard currentSession={props.session} />
                <div className="flex flex-col gap-4">
                    <SessionFormFields
                        draft={form.draft}
                        onChange={form.setDraft}
                        sourceLocationOptions={form.sourceLocationOptions}
                    />
                </div>
            </section>
            <SessionInstructorsEditor
                instructors={form.instructors}
                onCountChange={form.setInstructorCount}
                onNameChange={form.updateInstructor}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
                {form.showOverlapWarning && (
                    <div className="w-full rounded-2xl border border-secondary/20 bg-bg p-4 text-sm text-secondary">
                        Warning: another saved session overlaps this same day, term, time, and raw location scope.
                    </div>
                )}
                <button
                    type="submit"
                    className="rounded-2xl bg-primary px-5 py-2 text-white transition hover:-translate-y-0.5 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={form.isSaving}
                >
                    {form.isSaving ? "Saving..." : "Save Changes"}
                </button>
                <button
                    type="button"
                    className="rounded-2xl bg-danger px-5 py-2 text-accent transition hover:-translate-y-0.5 hover:bg-dangerHover"
                    onClick={form.handleDeleteSession}
                    disabled={form.isSaving}
                >
                    Delete Session
                </button>
                {(form.error || form.message) && (
                    <span className={`font-semibold ${form.error ? "text-danger" : "text-primary"}`}>
                        {form.error || form.message}
                    </span>
                )}
            </div>
            <p role="status" className="text-sm font-semibold text-secondary">{form.saveStatus}</p>
        </form>
    );
}

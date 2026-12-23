import { useState } from "react";
import { useCurrentSession } from "../../../app/hooks/useCurrentSession";
import { useAuth } from "../../../app/providers/AuthContext";
import { PageShell } from "../../../general-components";
import { useSessionInstructors } from "../Print/hooks/useSessionInstructors";
import { formatSessionContext, tabs } from "./constants";
import NoteTab from "./NoteTab/NoteTab.component";
import ReportTab from "./report/ReportTab/ReportTab.component";
import SwimmingStaffNotes from "./SwimmingStaffNotes";
import TabBar from "./TabBar/TabBar.component";
import TodoTab from "./TodoTab/TodoTab.component";
import type { TabKey } from "./types";

export default function StaffNotesPage() {
    const { user, capabilities, workflowCapabilities, isGuest, loading } = useAuth();
    if (loading) return <p role="status">Loading account…</p>;
    if (isGuest && !user) return <GuestNotesPage />;
    if (!user || capabilities?.accountId !== user.id) {
        return <p role="status">Notes are unavailable for this account.</p>;
    }
    return (
        <SwimmingStaffNotes
            key={user.id}
            userId={user.id}
            capabilities={capabilities}
            workflowCapabilities={workflowCapabilities}
        />
    );
}

function GuestNotesPage() {
    const { sessionId, session } = useCurrentSession();
    const selected = session?.id === sessionId ? session : null;
    const instructorNames = useSessionInstructors(true, selected);
    const sessionContext = formatSessionContext(
        selected?.session_day ?? null,
        selected?.location ?? null,
        selected?.session_season,
        selected?.session_year,
        selected?.start_date,
    );

    return (
        <PageShell id="staff-notes-page" data-component="staff-notes-page" maxWidth="5xl" className="min-w-0">
            <header>
                <h2 className="text-2xl font-semibold text-secondary">Notes</h2>
                <p>Guest notes and reports are temporary. Export reports before you reload or sign in.</p>
            </header>
            {!sessionId && (
                <div className="rounded-card border-2 border-secondary/30 bg-bg p-4 text-sm font-semibold text-secondary">
                    Select a session to add notes.
                </div>
            )}
            <GuestNotes
                key={sessionId}
                sessionId={sessionId}
                instructorNames={instructorNames}
                sessionContext={sessionContext}
            />
        </PageShell>
    );
}

type GuestNotesProps = {
    sessionId: string;
    instructorNames: string[];
    sessionContext: string;
};

function GuestNotes({ sessionId, instructorNames, sessionContext }: GuestNotesProps) {
    const [activeTab, setActiveTab] = useState<TabKey>("general");
    // Keep unsubmitted text across tab switches, but never across sessions.
    const [noteText, setNoteText] = useState("");
    const [employeeName, setEmployeeName] = useState("");
    const [todoText, setTodoText] = useState("");
    const showEmployee = tabs.find(tab => tab.key === activeTab)?.showEmployee ?? false;

    return (
        <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md max-sm:p-4">
            <TabBar visibleTabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} />
            <div className="mt-6">
                {activeTab === "todo" ? (
                    <TodoTab sessionId={sessionId} todoText={todoText} setTodoText={setTodoText} />
                ) : activeTab === "report" ? (
                    <ReportTab sessionId={sessionId} instructorNames={instructorNames} sessionContext={sessionContext} />
                ) : (
                    <NoteTab
                        key={activeTab}
                        tab={activeTab}
                        sessionId={sessionId}
                        showEmployee={showEmployee}
                        instructorNames={instructorNames}
                        employeeName={showEmployee && instructorNames.includes(employeeName) ? employeeName : ""}
                        setEmployeeName={setEmployeeName}
                        noteText={noteText}
                        setNoteText={setNoteText}
                    />
                )}
            </div>
        </div>
    );
}

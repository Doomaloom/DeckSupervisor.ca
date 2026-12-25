import { CountGrid, LevelBands } from "./CountGrid";
import { useAuth } from "../../../app/providers/AuthContext";
import { PageShell } from "../../../general-components";
import { useGuestReportCards } from "./ReportCards.logic";
import { SessionReportCardCounts } from "./SessionReportCardCounts";

export default function ReportCardsPage() {
    const { capabilities, isGuest, loading, user } = useAuth();
    if (loading) return <p role="status">Loading account…</p>;
    if (isGuest) return <GuestReportCards />;
    if (!user || capabilities?.accountId !== user.id) {
        return <p role="status">Report card counts are unavailable for this account.</p>;
    }
    return <PageShell><SessionReportCardCounts key={user.id} /></PageShell>;
}

function GuestReportCards() {
    const { selectedDay, hasStudents, instructorSummaries, lessonBlockTotals } = useGuestReportCards();
    return (
        <PageShell id="report-cards-page" data-component="report-cards-page" className="min-w-0">
            <header>
                <h2 className="text-2xl font-semibold text-text">Report Cards</h2>
            </header>
            {!selectedDay || !hasStudents ? (
                <div className="rounded-card border-2 border-secondary/20 bg-bg p-6 text-secondary">
                    {!selectedDay ? "Select a day to see report card counts." : "No students found for this day."}
                </div>
            ) : (
                <>
                    <CountGrid label="Report cards" rows={instructorSummaries.map(row => ({ ...row, id: row.name }))} />
                    <details className="rounded-card border border-line bg-accent p-4">
                        <summary className="cursor-pointer font-medium">Day totals by level · {selectedDay}</summary>
                        <div className="mt-4"><LevelBands levels={lessonBlockTotals} /></div>
                    </details>
                </>
            )}
        </PageShell>
    );
}

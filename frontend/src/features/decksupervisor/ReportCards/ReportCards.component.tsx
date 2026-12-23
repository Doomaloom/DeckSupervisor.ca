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
    const { selectedDay, hasStudents, instructorSummaries, lessonBlockTotals, totalStudents } = useGuestReportCards();
    return (
        <PageShell id="report-cards-page" data-component="report-cards-page" className="min-w-0">
            <header>
                <h2 className="text-2xl font-semibold text-secondary">Report Cards</h2>
            </header>
            {!selectedDay || !hasStudents ? (
                <div className="rounded-card border-2 border-secondary/20 bg-bg p-6 text-secondary">
                    {!selectedDay ? "Select a day to see report card counts." : "No students found for this day."}
                </div>
            ) : (
                <>
                    <section className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md max-sm:p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-3">
                            <h3 className="text-lg font-semibold">
                                Lesson Block Overview
                            </h3>
                            <span className="text-sm font-semibold text-secondary/80">
                                Total students: {totalStudents}
                            </span>
                        </div>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {lessonBlockTotals.map((entry) => (
                                <div
                                    key={`total-${entry.level}`}
                                    className="rounded-2xl border border-secondary/20 bg-bg px-4 py-3"
                                >
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="text-sm font-semibold text-secondary max-lg:[overflow-wrap:anywhere]">
                                            {entry.level}
                                        </span>
                                        <span className="text-sm font-semibold text-secondary">
                                            {entry.count}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>

                    <section className="flex flex-col gap-4">
                        <h3 className="text-lg font-semibold text-secondary">
                            Instructor Report Card Needs
                        </h3>
                        <div className="grid gap-4 md:grid-cols-2">
                            {instructorSummaries.map((summary) => (
                                <div
                                    key={`instructor-${summary.name}`}
                                    className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md max-sm:p-4"
                                >
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                        <h4 className="text-base font-semibold max-lg:[overflow-wrap:anywhere]">
                                            {summary.name}
                                        </h4>
                                        <span className="text-sm font-semibold text-secondary/80">
                                            Total: {summary.total}
                                        </span>
                                    </div>
                                    <div className="mt-4 grid gap-3">
                                        {summary.levels.map((level) => (
                                            <div
                                                key={`${summary.name}-${level.level}`}
                                                className="rounded-2xl border border-secondary/20 bg-bg px-4 py-2"
                                            >
                                                <div className="flex items-center justify-between gap-3">
                                                    <span className="text-sm font-semibold text-secondary max-lg:[overflow-wrap:anywhere]">
                                                        {level.level}
                                                    </span>
                                                    <span className="text-sm font-semibold text-secondary">
                                                        {level.count}
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                </>
            )}
        </PageShell>
    );
}

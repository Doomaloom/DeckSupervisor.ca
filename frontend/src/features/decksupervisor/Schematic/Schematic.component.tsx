import { Link } from "react-router-dom";
import { useAuth } from "../../../app/providers/AuthContext";
import { useDay } from "../../../app/providers/DayContext";
import { dayNames } from "../../../shared/schedule/constants";
import { formatMiniSessionTitle } from "../../../shared/session/sessionLabels";
import EditGuard from "./EditGuard";
import { useSchematicSchedule } from "./hooks/useSchematicSchedule";
import { pageWidthForSchematic } from "./Schematic.logic";
import SchematicBoard from "./SchematicBoard/SchematicBoard.component";
import SwimmingSchematic from "./SwimmingSchematic";
import { useSelectedSession } from "./useSelectedSession";

export default function SchematicPage() {
    const { isGuest, loading, user, capabilities, workflowCapabilities } = useAuth();
    const sessionId = useSelectedSession();
    if (loading) return <p role="status">Loading account…</p>;
    if (isGuest) return <GuestSchematic key={sessionId} />;
    if (!user || capabilities?.accountId !== user.id) {
        return <p role="status">Session data is unavailable. <Link to="/" className="underline">Back to Home</Link></p>;
    }
    return (
        <SwimmingSchematic
            key={user.id + ":" + sessionId}
            sessionId={sessionId}
            userId={user.id}
            capabilities={capabilities}
            workflowCapabilities={workflowCapabilities}
        />
    );
}

function GuestSchematic() {
    const { selectedDay } = useDay();
    const { board, session, handleSaveSchedule, hasUnsavedChanges, isSaving } = useSchematicSchedule(selectedDay);
    const day = selectedDay ? (dayNames[selectedDay] ?? selectedDay) : "Select Day";
    const year = session?.start_date ? new Date(session.start_date).getFullYear() : NaN;
    const sessionLabel = formatMiniSessionTitle(selectedDay, session?.session_year ?? null, session?.start_date ?? null)
        || [day, session?.session_season?.trim(), Number.isFinite(year) ? year : ""].filter(Boolean).join(" ");

    return (
        <div
            id="schematic-page"
            data-component="schematic-page"
            className="relative left-1/2 flex -translate-x-1/2 flex-col gap-6"
            style={{ width: pageWidthForSchematic(board.columns.length) }}
        >
            <EditGuard guest dirty={hasUnsavedChanges} saving={isSaving} />
            <SchematicBoard {...board} sessionLabel={sessionLabel} />
            <div className="flex justify-center">
                <button
                    type="button"
                    className="rounded-2xl bg-primary px-6 py-3 text-white transition hover:-translate-y-0.5 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                    onClick={handleSaveSchedule}
                    disabled={board.readOnly || isSaving}
                >
                    {isSaving ? "Saving..." : "Save Schedule"}
                </button>
            </div>
        </div>
    );
}

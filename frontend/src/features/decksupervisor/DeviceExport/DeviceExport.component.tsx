import { EmptyState, PageShell } from "../../../general-components";
import { SupervisorExport } from "./SupervisorExport";
import { PrivateExport } from "./PrivateExport";
import { GuestExport } from "./ExportSession/ExportSession.component";

import { Link } from "react-router-dom";

import { useDeviceExportLogic } from "./DeviceExport.logic";
export default function DeviceExportPage() {
    const viewModel = useDeviceExportLogic();
    if (viewModel.view === "blocked") {
        return (
            <p role="alert">
                Cannot verify export access. Check your account and session, then reload the page.
            </p>
        );
    }
    if (viewModel.view === "loading") {
        return <p role="status">Loading selected session…</p>;
    }
    if (viewModel.view === "coverage") {
        return <p role="alert">Supervisor coverage does not include session export codes. Ask the session supervisor to share them.</p>;
    }
    if (viewModel.view === "empty") {
        return (
            <PageShell maxWidth="5xl" className="min-w-0">
                <header className="flex flex-col gap-1">
                    <h2 className="text-2xl font-semibold text-secondary">Device Exports</h2>
                </header>
                <EmptyState>
                    Select a session and load its class data to export instructor lessons.{" "}
                    <Link className="underline" to="/manage-sessions">
                        Manage sessions
                    </Link>
                </EmptyState>
            </PageShell>
        );
    }
    if (viewModel.view === "locked") {
        return (
            <p role="status">
                {viewModel.preparing ? "Loading roster…" : "The roster is currently unavailable."}
            </p>
        );
    }
    if (viewModel.view === "guest") {
        return <GuestExport key={viewModel.key} session={viewModel.session} onClear={viewModel.onClear} />;
    }
    if (viewModel.supervisor) return <SupervisorExport key={viewModel.key} sessionId={viewModel.sessionId} />;
    return <PrivateExport key={viewModel.key} detail={viewModel.detail} sessionId={viewModel.sessionId} />;
}

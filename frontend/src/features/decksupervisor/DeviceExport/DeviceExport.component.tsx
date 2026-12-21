import { EmptyState, PageShell } from "../../../general-components";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { PrivateExport } from "./PrivateExport";
import { ExportSession } from "./ExportSession/ExportSession.component";

import { Link } from "react-router-dom";

import { useDeviceExportLogic } from "./DeviceExport.logic";
export default function DeviceExportPage() {
    const viewModel = useDeviceExportLogic();
    const workspace = usePrivateWorkspace();
    if (viewModel.view === "blocked") {
        return <p role="alert">Cannot verify export access. Check your account and session, then reload the page.</p>;
    }
    if (viewModel.view === "loading") {
        return <p role="status">Loading selected session…</p>;
    }
    if (viewModel.view === "empty") {
        return (
            <PageShell maxWidth="5xl" className="min-w-0">
                <header className="flex flex-col gap-1">
                    <h2 className="text-2xl font-semibold text-secondary">
                        Device Exports
                    </h2>
                </header>
                <EmptyState>
                    Select a session and load its class data to export
                    instructor lessons. {" "}
                    <Link className="underline" to="/manage-sessions">
                        Manage sessions
                    </Link>
                </EmptyState>
            </PageShell>
        );
    }
    if (workspace.state !== "unlocked" || (workspace.workspace &&
        (workspace.isGuest !== viewModel.isGuest || (!viewModel.isGuest && workspace.accountId !== viewModel.userId)))) {
        return <p role="status">{workspace.state === "preparing" ? "Loading roster…" : "The roster is currently unavailable."}</p>;
    }
    if (viewModel.version === "legacy") {
        return <ExportSession key={`${viewModel.generation}:${viewModel.scope}:${viewModel.sessionId}`} session={viewModel.session} isGuest={viewModel.isGuest} scope={viewModel.scope} generation={viewModel.generation} userId={viewModel.userId} />;
    }
    if (!viewModel.detail) return <p role="alert">Cannot verify current session details.</p>;
    return <PrivateExport detail={viewModel.detail} key={`${viewModel.generation}:${viewModel.scope}:${viewModel.sessionId}`} sessionId={viewModel.sessionId} />;
}

import { useRef, useState } from "react";
import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import PrintPopupBlockedNotice from "../../../shared/components/PrintPopupBlockedNotice";
import { useMediaQuery } from "../../../shared/components/useMediaQuery";
import CustomRostersPanel from "./CustomRostersPanel/CustomRostersPanel.component";
import DesktopRosters from "./DesktopRosters";
import FullTimeRosters from "./FullTimeRosters";
import HandoffPanel from "./HandoffPanel";
import MobileRosters from "./MobileRosters";
import { PrivateWorkspaceStatusBanner, RosterBanners } from "./RosterBanners";
import RostersTabs from "./RostersTabs/RostersTabs.component";
import { useRostersLogic } from "./Rosters.logic";

function RostersPage() {
    const workspace = usePrivateWorkspace();
    if (workspace.isLocked) {
        return (
            <div
                id="rosters-page"
                data-component="rosters-page"
                className="mx-auto flex w-full max-w-6xl flex-col gap-6"
            >
                <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
                <PrivateWorkspaceStatusBanner workspace={workspace} />
            </div>
        );
    }
    return <RosterContent />;
}

function RosterContent() {
    const viewModel = useRostersLogic();
    const mobile = useMediaQuery("(max-width: 1023px)");
    const [toolsOpen, setToolsOpen] = useState(false);
    const localCsvInputRef = useRef<HTMLInputElement | null>(null);
    if (viewModel.view === "partTime" && viewModel.opening) {
        return (
            <div
                id="rosters-page"
                data-component="rosters-page"
                className="mx-auto flex w-full max-w-6xl flex-col gap-6"
            >
                <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
                <p role="status" className="text-secondary">
                    {viewModel.opening === "loading" ? (
                        "Loading rosters…"
                    ) : (
                        <>
                            Couldn’t verify roster access.{" "}
                            <a className="underline" href="/">
                                Back to Home
                            </a>
                        </>
                    )}
                </p>
            </div>
        );
    }
    if (viewModel.view === "fullTime") {
        return <FullTimeRosters model={viewModel} />;
    }

    const {
        useNewSchema,
        workspace,
        selectedDay,
        sessionId,
        showHandoffPanel,
        setShowHandoffPanel,
        handoffClasses,
        handleHandoffClaimed,
        handleLocalRosterUpload,
        localUploadBusy,
        localUploadReady,
        activeTab,
        setActiveTab,
        blockedPrintJob,
        retryBlockedPrint,
        clearBlockedPrintJob,
        rosters,
        instructorOptions,
        customRosters,
        handlePrintRoster,
        saveCustomRosters,
    } = viewModel;
    return (
        <div
            id="rosters-page"
            data-component="rosters-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6 max-lg:gap-2"
        >
            <header className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
                {useNewSchema && sessionId ? (
                    <>
                        {mobile && (
                            <button
                                type="button"
                                aria-expanded={toolsOpen}
                                aria-controls="roster-tools"
                                className="min-h-11 rounded border border-control bg-accent px-3 text-sm font-medium text-secondary"
                                onClick={() => setToolsOpen(!toolsOpen)}
                            >
                                {toolsOpen ? "Hide tools" : "Import & handoff"}
                            </button>
                        )}
                        <div
                            id="roster-tools"
                            className={
                                mobile && !toolsOpen
                                    ? "hidden"
                                    : "flex flex-wrap items-center gap-2 max-lg:w-full max-lg:[&_button]:min-h-11"
                            }
                        >
                            <input
                                ref={localCsvInputRef}
                                type="file"
                                accept=".csv"
                                className="hidden"
                                onChange={(e) => {
                                    void handleLocalRosterUpload(e.target.files?.[0] ?? null);
                                    e.target.value = "";
                                }}
                            />
                            <button
                                type="button"
                                className="rounded-2xl border-2 border-secondary/30 bg-accent px-4 py-2 text-sm font-semibold text-secondary hover:border-secondary disabled:opacity-50"
                                disabled={!localUploadReady || localUploadBusy}
                                onClick={() => localCsvInputRef.current?.click()}
                            >
                                {localUploadBusy ? "Importing..." : "Import Roster CSV"}
                            </button>
                            <button
                                type="button"
                                className="rounded-2xl border-2 border-secondary/30 bg-accent px-4 py-2 text-sm font-semibold text-secondary hover:border-secondary"
                                onClick={() => setShowHandoffPanel((open) => !open)}
                            >
                                {showHandoffPanel ? "Hide Handoff" : "Roster Handoff"}
                            </button>
                        </div>
                    </>
                ) : null}
            </header>

            {useNewSchema ? (
                <>
                    <RosterBanners model={viewModel} />
                    {showHandoffPanel && sessionId ? (
                        <HandoffPanel
                            key={`${workspace.accountId ?? "guest"}:${sessionId}`}
                            sessionId={sessionId}
                            classes={handoffClasses}
                            defaultDay={selectedDay}
                            onClaimedRoster={handleHandoffClaimed}
                        />
                    ) : null}
                </>
            ) : null}

            <RostersTabs activeTab={activeTab} onChange={setActiveTab} />
            <div className="flex flex-col gap-6">
                {blockedPrintJob ? (
                    <PrintPopupBlockedNotice
                        jobLabel={blockedPrintJob.jobLabel}
                        onRetry={retryBlockedPrint}
                        onDismiss={clearBlockedPrintJob}
                    />
                ) : null}
                {activeTab === "custom" ? (
                    <CustomRostersPanel
                        rosters={rosters}
                        instructorOptions={instructorOptions}
                        customRosters={customRosters}
                        onPrintRoster={handlePrintRoster}
                        onSave={saveCustomRosters}
                    />
                ) : mobile ? (
                    <MobileRosters
                        key={JSON.stringify([workspace.accountId, sessionId, selectedDay])}
                        model={viewModel}
                    />
                ) : (
                    <DesktopRosters model={viewModel} />
                )}
            </div>
        </div>
    );
}

export default RostersPage;

import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import PrintPopupBlockedNotice from "../../../shared/components/PrintPopupBlockedNotice";
import { useMediaQuery } from "../../../shared/components/useMediaQuery";
import CustomRostersPanel from "./CustomRostersPanel/CustomRostersPanel.component";
import DesktopRosters from "./DesktopRosters";
import FullTimeRosters from "./FullTimeRosters";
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
        signedIn,
        workspace,
        selectedDay,
        sessionId,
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
            className="mx-auto flex w-full max-w-6xl flex-col self-start gap-6 max-lg:gap-2"
        >
            <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
            {signedIn ? <RosterBanners model={viewModel} /> : null}

            {blockedPrintJob ? (
                <PrintPopupBlockedNotice
                    jobLabel={blockedPrintJob.jobLabel}
                    onRetry={retryBlockedPrint}
                    onDismiss={clearBlockedPrintJob}
                />
            ) : null}
            <RostersTabs
                key={JSON.stringify([workspace.accountId, sessionId, selectedDay])}
                classCount={rosters.length}
                customCount={customRosters.length}
                classes={mobile ? <MobileRosters model={viewModel} /> : <DesktopRosters model={viewModel} />}
                custom={
                    <CustomRostersPanel
                        rosters={rosters}
                        instructorOptions={instructorOptions}
                        customRosters={customRosters}
                        onPrintRoster={handlePrintRoster}
                        onSave={saveCustomRosters}
                    />
                }
            />
        </div>
    );
}

export default RostersPage;

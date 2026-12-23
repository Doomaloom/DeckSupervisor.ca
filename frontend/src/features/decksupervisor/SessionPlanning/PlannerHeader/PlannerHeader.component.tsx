import { ArrowsPointingOutIcon } from "@heroicons/react/24/outline";
import { type PlannerHeaderProps, usePlannerHeaderLogic } from "./PlannerHeader.logic";
import { SharedPlanner, StartSharing } from "./PlannerSharing";

function PlannerHeader(props: PlannerHeaderProps) {
    const viewModel = usePlannerHeaderLogic(props);
    const {
        shareConflict,
        onSyncSharedPlanner,
        onSaveState,
        dataset,
        onLoadState,
        showPlannedChangesButton,
        onOpenPlannedChanges,
        isPopout,
        onOpenPopout,
        shareCode,
        activitySummaryFile,
        setActivitySummaryFile,
        rosterFile,
        setRosterFile,
        onHandleImport,
        isSharingBusy,
        statusMessage,
        error,
    } = viewModel;
    return (
        <div
            id="planner-header"
            data-component="planner-header"
            className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md"
        >
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-secondary/20 pb-4">
                <h3 className="text-lg font-semibold">Workspace tools</h3>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        className="inline-flex items-center gap-2 rounded-2xl border border-secondary/30 bg-bg px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
                        onClick={onSaveState}
                        disabled={!dataset}
                    >
                        Save State
                    </button>
                    <label className="relative inline-flex cursor-pointer items-center gap-2 rounded-2xl border border-secondary/30 bg-bg px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-primary/10 max-lg:min-h-11">
                        <span>Load State</span>
                        <input
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            type="file"
                            accept=".txt,.json"
                            onChange={(event) => {
                                void onLoadState(event.target.files?.[0] ?? null);
                                event.target.value = "";
                            }}
                        />
                    </label>
                    {showPlannedChangesButton ? (
                        <button
                            type="button"
                            className="inline-flex items-center gap-2 rounded-2xl border border-secondary/30 bg-bg px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-primary/10 max-lg:min-h-11"
                            onClick={onOpenPlannedChanges}
                        >
                            Planned Changes
                        </button>
                    ) : null}
                    {!isPopout ? (
                        <button
                            type="button"
                            className="inline-flex items-center gap-2 rounded-2xl border border-secondary/30 bg-bg px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-primary/10 max-lg:min-h-11"
                            onClick={onOpenPopout}
                        >
                            <ArrowsPointingOutIcon className="h-4 w-4" />
                            Pop Out Planner
                        </button>
                    ) : null}
                </div>
            </div>
            {!shareCode ? (
                <>
                    <div className="mt-5 flex flex-wrap items-center gap-3">
                        <label className="relative flex h-12 items-center justify-center rounded-2xl border-2 border-secondary/30 bg-bg px-5 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:border-primary hover:shadow-sm">
                            <span>
                                {activitySummaryFile
                                    ? activitySummaryFile.name
                                    : "Choose Activity Summary CSV"}
                            </span>
                            <input
                                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                                type="file"
                                accept=".csv"
                                onChange={(event) => {
                                    setActivitySummaryFile(event.target.files?.[0] ?? null);
                                    event.target.value = "";
                                }}
                            />
                        </label>
                        <label className="relative flex h-12 items-center justify-center rounded-2xl border-2 border-secondary/30 bg-bg px-5 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:border-primary hover:shadow-sm">
                            <span>{rosterFile ? rosterFile.name : "Choose Roster CSV"}</span>
                            <input
                                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                                type="file"
                                accept=".csv"
                                onChange={(event) => {
                                    setRosterFile(event.target.files?.[0] ?? null);
                                    event.target.value = "";
                                }}
                            />
                        </label>
                        <button
                            type="button"
                            className="h-12 rounded-2xl bg-primary px-5 text-sm font-semibold text-onAction transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                            disabled={!activitySummaryFile || !rosterFile}
                            onClick={() => {
                                if (activitySummaryFile && rosterFile) {
                                    void onHandleImport(activitySummaryFile, rosterFile, false);
                                }
                            }}
                        >
                            {dataset ? "Replace Planner Data" : "Load Planner"}
                        </button>
                        {dataset ? (
                            <button
                                type="button"
                                className="h-12 rounded-2xl border border-primary px-5 text-sm font-semibold text-primary transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                                disabled={!activitySummaryFile || !rosterFile}
                                onClick={() => {
                                    if (activitySummaryFile && rosterFile) {
                                        void onHandleImport(activitySummaryFile, rosterFile, true);
                                    }
                                }}
                            >
                                Add to Planner
                            </button>
                        ) : null}
                        {dataset ? (
                            <p className="text-sm text-secondary/70">
                                Loaded:{" "}
                                <span className="font-semibold text-secondary">{dataset.sourceFileName}</span>
                            </p>
                        ) : null}
                    </div>

                    {viewModel.canShare && dataset && <StartSharing model={viewModel} />}
                </>
            ) : (
                viewModel.canShare ? <SharedPlanner model={viewModel} /> : (
                    <button
                        type="button"
                        className="mt-4 rounded-xl border border-primary bg-bg px-3 py-2 text-sm font-semibold text-primary"
                        onClick={() => void viewModel.onLeaveSharedPlannerSession()}
                    >
                        Open a local planner
                    </button>
                )
            )}
            {statusMessage ? (
                <p className="mt-4 text-sm font-semibold text-primary">{statusMessage}</p>
            ) : null}
            {error ? (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <p className="text-sm font-semibold text-danger">{error}</p>
                    {shareConflict ? (
                        <button
                            type="button"
                            className="rounded-xl border border-primary bg-bg px-3 py-1 text-xs font-semibold text-primary transition hover:bg-primary/10"
                            onClick={() => void onSyncSharedPlanner()}
                            disabled={isSharingBusy}
                        >
                            Sync Latest
                        </button>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

export default PlannerHeader;

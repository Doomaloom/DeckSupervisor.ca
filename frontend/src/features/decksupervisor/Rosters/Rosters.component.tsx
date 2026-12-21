import MobileRosters, { useMobileRosters } from "./MobileRosters";
import { useRef, useState } from "react";

import HandoffPanel from "./HandoffPanel";
import type { EnrolmentReviewBannerItem } from "./types";
import { usePrivateWorkspace, type PrivateWorkspaceContextValue } from "../../../app/providers/PrivateWorkspaceContext";

function PrivateWorkspaceStatusBanner({
    workspace,
}: {
    workspace: PrivateWorkspaceContextValue;
}) {
    if (!workspace.isLocked && !workspace.storageFailureWarning && workspace.pendingEditsSummary.count === 0) {
        return null;
    }

    return (
        <div
            data-component="private-workspace-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-secondary/30 bg-bg p-4 text-secondary shadow-sm"
        >
            <div className="flex flex-col gap-1 text-sm">
                {workspace.isLocked ? (
                    <p className="font-semibold">
                        {workspace.state === "preparing" ? "Loading rosters…" : "Rosters are currently unavailable."}
                    </p>
                ) : null}
                {workspace.storageFailureWarning ? (
                    <p className="text-xs text-danger">{workspace.storageFailureWarning}</p>
                ) : null}
                {workspace.pendingEditsSummary.count > 0 ? (
                    <p className="text-xs text-secondary/75">
                        {workspace.pendingEditsSummary.count} encrypted pending edit
                        {workspace.pendingEditsSummary.count === 1 ? "" : "s"} retained locally.
                    </p>
                ) : null}
            </div>
        </div>
    );
}

function DuplicateKeyReviewBanner({
    items,
    onDismiss,
}: {
    items: EnrolmentReviewBannerItem[];
    onDismiss: (matchKey: string) => void;
}) {
    if (items.length === 0) {
        return null;
    }
    return (
        <div
            role="status"
            data-component="enrolment-review-banner"
            className="flex flex-col gap-2 rounded-card border-2 border-danger/40 bg-bg p-4 text-secondary shadow-sm"
        >
            <p className="text-sm font-semibold text-danger">
                Manual Review Required: Duplicate Enrolment Match Keys ({items.length})
            </p>
            <ul className="flex flex-col gap-2 text-sm">
                {items.map((item) => (
                    <li
                        key={`${item.classId}-${item.matchKey}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-secondary/20 bg-accent px-3 py-2"
                    >
                        <span>
                            Class <strong>{item.code}</strong> ({item.reason}):{" "}
                            {item.candidateNames.join(", ") || item.matchKey.slice(0, 12)}
                        </span>
                        <button
                            type="button"
                            className="rounded-lg border border-secondary/30 px-2 py-1 text-xs font-semibold"
                            onClick={() => onDismiss(item.matchKey)}
                        >
                            Mark Resolved
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

import FullTimeSchedule from "./FullTimeSchedule/FullTimeSchedule.component";

import FullTimeRostersPanel from "../Schematic/FullTimeRostersPanel/FullTimeRostersPanel.component";

import CustomRostersPanel from "./CustomRostersPanel/CustomRostersPanel.component";

import FullTimeInstructorAssignmentsPanel from "./FullTimeInstructorAssignmentsPanel/FullTimeInstructorAssignmentsPanel.component";

import FullTimeRequestListPanel from "./FullTimeRequestListPanel/FullTimeRequestListPanel.component";

import RosterFiltersBar from "./RosterFiltersBar/RosterFiltersBar.component";

import RosterList from "./RosterList/RosterList.component";

import RostersTabs from "./RostersTabs/RostersTabs.component";

import PrintPopupBlockedNotice from "../../../components/PrintPopupBlockedNotice";

import { useRostersLogic } from "./Rosters.logic";
function RostersPage() {
    const workspace = usePrivateWorkspace();
    if (workspace.isLocked) {
        return (
            <div id="rosters-page" data-component="rosters-page" className="mx-auto flex w-full max-w-6xl flex-col gap-6">
                <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
                <PrivateWorkspaceStatusBanner workspace={workspace} />
            </div>
        );
    }
    return <RosterContent />;
}

function RosterContent() {
    const viewModel = useRostersLogic();
    const mobile = useMobileRosters();
    const [toolsOpen, setToolsOpen] = useState(false);
    const localCsvInputRef = useRef<HTMLInputElement | null>(null);
    if (viewModel.view === "partTime" && viewModel.opening) {
        return (
            <div id="rosters-page" data-component="rosters-page" className="mx-auto flex w-full max-w-6xl flex-col gap-6">
                <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
                <p role="status" className="text-secondary">
                    {viewModel.opening === "loading" ? "Loading rosters…" :
                        <>Couldn’t verify roster access. <a className="underline" href="/">Back to Home</a></>}
                </p>
            </div>
        );
    }
    if (viewModel.view === "fullTime") {
        const {
            useNewSchema,
            workspace,
            enrolmentReviewItems,
            dismissReviewItem,
            fullTimeUploadInputRef,
            handleFullTimeRosterUpload,
            fullTimeViewTab,
            setFullTimeViewTab,
            currentTeamId,
            fullTimeRosterFileName,
            currentTerm,
            fullTimeUploadError,
            fullTimeRosterDayOptions,
            fullTimeRosterLevelOptions,
            fullTimeDayFilter,
            fullTimeLevelFilter,
            fullTimeSearchQuery,
            handleClearFullTimeRosterAssignments,
            handleFullTimeInstructorChange,
            setFullTimeDayFilter,
            setFullTimeLevelFilter,
            setFullTimeSearchQuery,
            filteredFullTimeRosters,
            fullTimeInstructorDayKeys,
            fullTimeInstructorPeriodsByDay,
            fullTimeInstructorAssignments,
            handleFullTimeInstructorAssignmentChange,
            handleAddFullTimeInstructorAssignment,
            handleRemoveFullTimeInstructorAssignment,
            fullTimeRequestDraft,
            fullTimeRequestEntries,
            handleFullTimeRequestDraftChange,
            handleAddFullTimeRequest,
            handleImportFullTimeRequests,
            handleAutoAssignFullTimeRequests,
            handleReattemptFullTimeRequestAssignment,
            handleFullTimeRequestEntryChange,
            handleDeleteFullTimeRequest,
            fullTimeUploading,
        } = viewModel;
        return (
            <div
                id="rosters-page"
                data-component="rosters-page"
                className="mx-auto flex w-full max-w-6xl flex-col gap-6"
            >
                <input
                    ref={fullTimeUploadInputRef}
                    className="hidden"
                    type="file"
                    accept=".csv"
                    onChange={(event) => {
                        void handleFullTimeRosterUpload(
                            event.target.files?.[0] ?? null,
                        );
                        event.target.value = "";
                    }}
                />
                <header>
                    <h2 className="text-2xl font-semibold text-secondary">
                        Rosters
                    </h2>
                </header>
                {useNewSchema ? (
                    <>
                        <PrivateWorkspaceStatusBanner workspace={workspace} />
                        <DuplicateKeyReviewBanner
                            items={enrolmentReviewItems}
                            onDismiss={dismissReviewItem}
                        />
                    </>
                ) : null}
                <div className="rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:p-6">
                    <div
                        role="group"
                        aria-label="Roster views"
                        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2"
                    >
                        {([
                            ["rosters", "Roster View"],
                            ["schematic", "Schematic View"],
                            ["instructors", "Instructors"],
                            ["requests", "Request List"],
                        ] as const).map(([view, label]) => (
                            <button
                                key={view}
                                type="button"
                                aria-pressed={fullTimeViewTab === view}
                                className={`min-h-11 rounded-2xl border-2 px-4 py-2 text-sm font-semibold transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${fullTimeViewTab === view
                                    ? "border-secondary bg-secondary text-accent shadow-sm"
                                    : "border-secondary/20 bg-accent text-secondary hover:border-primary hover:shadow-sm"
                                    }`}
                                onClick={() => setFullTimeViewTab(view)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                {!currentTeamId
                    ? (
                        <div className="rounded-card border-2 border-secondary/30 bg-bg p-4 text-sm font-semibold text-secondary">
                            Select a team on the home page to view uploaded
                            rosters.
                        </div>
                    )
                    : (
                        <>
                            {fullTimeRosterFileName
                                ? (
                                    <div className="rounded-card border-2 border-secondary/20 bg-accent p-4 text-sm font-semibold text-secondary shadow-md max-lg:[overflow-wrap:anywhere]">
                                        Loaded roster file:{" "}
                                        {fullTimeRosterFileName}
                                        {currentTerm?.label
                                            ? ` • Current term: ${currentTerm.label}`
                                            : ""}
                                    </div>
                                )
                                : null}
                            {fullTimeUploadError
                                ? (
                                    <div className="rounded-card border-2 border-danger/30 bg-danger/10 p-4 text-sm font-semibold text-danger">
                                        {fullTimeUploadError}
                                    </div>
                                )
                                : null}
                            {fullTimeViewTab === "rosters"
                                ? (
                                    <FullTimeRostersPanel
                                        dayOptions={fullTimeRosterDayOptions}
                                        levelOptions={fullTimeRosterLevelOptions}
                                        dayFilter={fullTimeDayFilter}
                                        levelFilter={fullTimeLevelFilter}
                                        searchQuery={fullTimeSearchQuery}
                                        onUploadRoster={() =>
                                            fullTimeUploadInputRef.current
                                                ?.click()}
                                        onClearAssignments={handleClearFullTimeRosterAssignments}
                                        onInstructorChange={handleFullTimeInstructorChange}
                                        onDayFilterChange={setFullTimeDayFilter}
                                        onLevelFilterChange={setFullTimeLevelFilter}
                                        onSearchChange={setFullTimeSearchQuery}
                                        rosters={filteredFullTimeRosters}
                                    />
                                )
                                : fullTimeViewTab === "instructors"
                                    ? (
                                        <FullTimeInstructorAssignmentsPanel
                                            dayKeys={fullTimeInstructorDayKeys}
                                            periodMap={fullTimeInstructorPeriodsByDay}
                                            assignments={fullTimeInstructorAssignments}
                                            onInstructorChange={handleFullTimeInstructorAssignmentChange}
                                            onAddInstructor={handleAddFullTimeInstructorAssignment}
                                            onRemoveInstructor={handleRemoveFullTimeInstructorAssignment}
                                        />
                                    )
                                    : fullTimeViewTab === "requests"
                                        ? (
                                            <FullTimeRequestListPanel
                                                draft={fullTimeRequestDraft}
                                                entries={fullTimeRequestEntries}
                                                onDraftChange={handleFullTimeRequestDraftChange}
                                                onAddRequest={handleAddFullTimeRequest}
                                                onImportCsv={(file) => {
                                                    void handleImportFullTimeRequests(
                                                        file,
                                                    );
                                                }}
                                                onAutoAssign={handleAutoAssignFullTimeRequests}
                                                onReattemptEntry={handleReattemptFullTimeRequestAssignment}
                                                onEntryChange={handleFullTimeRequestEntryChange}
                                                onDeleteRequest={handleDeleteFullTimeRequest}
                                            />
                                        )
                                        : (
                                            <FullTimeSchedule model={viewModel} />
                                        )}
                            {fullTimeUploading
                                ? (
                                    <p className="text-sm font-semibold text-secondary/80">
                                        Processing roster upload...
                                    </p>
                                )
                                : null}
                        </>
                    )}
            </div>
        );
    }
    const {
        useNewSchema,
        workspace,
        selectedDay,
        sessionId,
        enrolmentReviewItems,
        dismissReviewItem,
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
        levelOptions,
        instructorFilter,
        levelFilter,
        searchQuery,
        setInstructorFilter,
        setLevelFilter,
        setSearchQuery,
        filteredRosters,
        emptyMessage,
        handleClassLevelChange,
        handleSetAllToLevel,
        updateCustomRosterLevel,
        handleStudentLevelChange,
        canEditRosters,
        saveStates,
        retrySave,
    } = viewModel;
    return (
        <div
            id="rosters-page"
            data-component="rosters-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6 max-lg:gap-2"
        >
            <header className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-semibold text-secondary">
                    Rosters
                </h2>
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
                        <div id="roster-tools" className={mobile && !toolsOpen ? "hidden" : "flex flex-wrap items-center gap-2 max-lg:w-full max-lg:[&_button]:min-h-11"}>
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
                    <PrivateWorkspaceStatusBanner workspace={workspace} />
                    <DuplicateKeyReviewBanner
                        items={enrolmentReviewItems}
                        onDismiss={dismissReviewItem}
                    />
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
                {blockedPrintJob
                    ? (
                        <PrintPopupBlockedNotice
                            jobLabel={blockedPrintJob.jobLabel}
                            onRetry={retryBlockedPrint}
                            onDismiss={clearBlockedPrintJob}
                        />
                    )
                    : null}
                {activeTab === "custom"
                    ? (
                        <CustomRostersPanel
                            rosters={rosters}
                            instructorOptions={instructorOptions}
                            customRosters={customRosters}
                            onPrintRoster={handlePrintRoster}
                            onSave={saveCustomRosters}
                        />
                    )
                    : mobile ? (
                        <MobileRosters
                            key={JSON.stringify([workspace.accountId, sessionId, selectedDay])}
                            model={viewModel}
                        />
                    ) : (
                        <>
                            <RosterFiltersBar
                                instructorOptions={instructorOptions}
                                levelOptions={levelOptions}
                                instructorFilter={instructorFilter}
                                levelFilter={levelFilter}
                                searchQuery={searchQuery}
                                onInstructorFilterChange={setInstructorFilter}
                                onLevelFilterChange={setLevelFilter}
                                onSearchChange={setSearchQuery}
                            />
                            <RosterList
                                rosters={filteredRosters}
                                emptyMessage={emptyMessage}
                                onPrintRoster={handlePrintRoster}
                                canEdit={canEditRosters}
                                saveStates={saveStates}
                                onClassLevelChange={handleClassLevelChange}
                                onSetAllToLevel={handleSetAllToLevel}
                                onCustomRosterLevelChange={updateCustomRosterLevel}
                                onStudentLevelChange={handleStudentLevelChange}
                                onRetrySave={retrySave}
                            />
                        </>
                    )}
            </div>
        </div>
    );
}

export default RostersPage;


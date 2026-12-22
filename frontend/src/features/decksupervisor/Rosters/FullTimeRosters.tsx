import FullTimeRostersPanel from "../Schematic/FullTimeRostersPanel/FullTimeRostersPanel.component";
import FullTimeInstructorAssignmentsPanel from "./FullTimeInstructorAssignmentsPanel/FullTimeInstructorAssignmentsPanel.component";
import FullTimeRequestListPanel from "./FullTimeRequestListPanel/FullTimeRequestListPanel.component";
import FullTimeSchedule from "./FullTimeSchedule/FullTimeSchedule.component";
import { RosterBanners } from "./RosterBanners";
import type { useRostersLogic } from "./Rosters.logic";

type Props = { model: Extract<ReturnType<typeof useRostersLogic>, { view: "fullTime" }> };

export default function FullTimeRosters({ model }: Props) {
    return (
        <div
            id="rosters-page"
            data-component="rosters-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        >
            <input
                ref={model.fullTimeUploadInputRef}
                className="hidden"
                type="file"
                accept=".csv"
                onChange={(event) => {
                    void model.handleFullTimeRosterUpload(event.target.files?.[0] ?? null);
                    event.target.value = "";
                }}
            />
            <header>
                <h2 className="text-2xl font-semibold text-secondary">Rosters</h2>
            </header>
            {model.useNewSchema ? <RosterBanners model={model} /> : null}
            <div className="rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:p-6">
                <div
                    role="group"
                    aria-label="Roster views"
                    className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2"
                >
                    {(
                        [
                            ["rosters", "Roster View"],
                            ["schematic", "Schematic View"],
                            ["instructors", "Instructors"],
                            ["requests", "Request List"],
                        ] as const
                    ).map(([view, label]) => (
                        <button
                            key={view}
                            type="button"
                            aria-pressed={model.fullTimeViewTab === view}
                            className={`min-h-11 rounded-2xl border-2 px-4 py-2 text-sm font-semibold transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                                model.fullTimeViewTab === view
                                    ? "border-secondary bg-secondary text-accent shadow-sm"
                                    : "border-secondary/20 bg-accent text-secondary hover:border-primary hover:shadow-sm"
                            }`}
                            onClick={() => model.setFullTimeViewTab(view)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            {!model.currentTeamId ? (
                <div className="rounded-card border-2 border-secondary/30 bg-bg p-4 text-sm font-semibold text-secondary">
                    Select a team on the home page to view uploaded rosters.
                </div>
            ) : (
                <>
                    {model.fullTimeRosterFileName ? (
                        <div className="rounded-card border-2 border-secondary/20 bg-accent p-4 text-sm font-semibold text-secondary shadow-md max-lg:[overflow-wrap:anywhere]">
                            Loaded roster file: {model.fullTimeRosterFileName}
                            {model.currentTerm?.label ? ` • Current term: ${model.currentTerm.label}` : ""}
                        </div>
                    ) : null}
                    {model.fullTimeUploadError ? (
                        <div className="rounded-card border-2 border-danger/30 bg-danger/10 p-4 text-sm font-semibold text-danger">
                            {model.fullTimeUploadError}
                        </div>
                    ) : null}
                    <ActivePanel model={model} />
                    {model.fullTimeUploading ? (
                        <p className="text-sm font-semibold text-secondary/80">Processing roster upload...</p>
                    ) : null}
                </>
            )}
        </div>
    );
}

function ActivePanel({ model }: Props) {
    if (model.fullTimeViewTab === "rosters") {
        return (
            <FullTimeRostersPanel
                dayOptions={model.fullTimeRosterDayOptions}
                levelOptions={model.fullTimeRosterLevelOptions}
                dayFilter={model.fullTimeDayFilter}
                levelFilter={model.fullTimeLevelFilter}
                searchQuery={model.fullTimeSearchQuery}
                onUploadRoster={() => model.fullTimeUploadInputRef.current?.click()}
                onClearAssignments={model.handleClearFullTimeRosterAssignments}
                onInstructorChange={model.handleFullTimeInstructorChange}
                onDayFilterChange={model.setFullTimeDayFilter}
                onLevelFilterChange={model.setFullTimeLevelFilter}
                onSearchChange={model.setFullTimeSearchQuery}
                rosters={model.filteredFullTimeRosters}
            />
        );
    }
    if (model.fullTimeViewTab === "instructors") {
        return (
            <FullTimeInstructorAssignmentsPanel
                dayKeys={model.fullTimeInstructorDayKeys}
                periodMap={model.fullTimeInstructorPeriodsByDay}
                assignments={model.fullTimeInstructorAssignments}
                onInstructorChange={model.handleFullTimeInstructorAssignmentChange}
                onAddInstructor={model.handleAddFullTimeInstructorAssignment}
                onRemoveInstructor={model.handleRemoveFullTimeInstructorAssignment}
            />
        );
    }
    if (model.fullTimeViewTab === "requests") {
        return (
            <FullTimeRequestListPanel
                draft={model.fullTimeRequestDraft}
                entries={model.fullTimeRequestEntries}
                onDraftChange={model.handleFullTimeRequestDraftChange}
                onAddRequest={model.handleAddFullTimeRequest}
                onImportCsv={(file) => {
                    void model.handleImportFullTimeRequests(file);
                }}
                onAutoAssign={model.handleAutoAssignFullTimeRequests}
                onReattemptEntry={model.handleReattemptFullTimeRequestAssignment}
                onEntryChange={model.handleFullTimeRequestEntryChange}
                onDeleteRequest={model.handleDeleteFullTimeRequest}
            />
        );
    }
    return <FullTimeSchedule model={model} />;
}

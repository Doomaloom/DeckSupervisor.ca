import RosterFiltersBar from "./RosterFiltersBar/RosterFiltersBar.component";
import RosterList from "./RosterList/RosterList.component";
import type { useRostersLogic } from "./Rosters.logic";

type Props = { model: Extract<ReturnType<typeof useRostersLogic>, { view: "partTime" }> };

export default function DesktopRosters({ model }: Props) {
    return (
        <>
            <RosterFiltersBar
                instructorOptions={model.instructorOptions}
                levelOptions={model.levelOptions}
                instructorFilter={model.instructorFilter}
                levelFilter={model.levelFilter}
                searchQuery={model.searchQuery}
                onInstructorFilterChange={model.setInstructorFilter}
                onLevelFilterChange={model.setLevelFilter}
                onSearchChange={model.setSearchQuery}
            />
            <RosterList
                privateStudents={model.privateStudents}
                rosters={model.filteredRosters}
                emptyMessage={model.emptyMessage}
                onPrintRoster={model.handlePrintRoster}
                canEdit={model.canEditRosters}
                saveStates={model.saveStates}
                onClassLevelChange={model.handleClassLevelChange}
                onSetAllToLevel={model.handleSetAllToLevel}
                onCustomRosterLevelChange={model.updateCustomRosterLevel}
                onStudentLevelChange={model.handleStudentLevelChange}
                onRetrySave={model.retrySave}
            />
        </>
    );
}

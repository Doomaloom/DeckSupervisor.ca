import { PrivateStudentControls } from "./PrivateStudentControls";
import type { PrivateStudentActions } from "./privateStudents";
import { formatLevelName } from "../../../shared/levels/formatLevelName";
import type { useRostersLogic } from "./Rosters.logic";
import { instructor, type searchClasses } from "./mobileSearch";
import LevelSelect from "./LevelSelect/LevelSelect.component";
import SwitchBackDialog from "./SwitchBackDialog/SwitchBackDialog.component";
import { useRosterCardLogic } from "./RosterCard/RosterCard.logic";

export type MobileRosterCardModel = Pick<
    Extract<ReturnType<typeof useRostersLogic>, { view: "partTime" }>,
    | "canViewContacts"
    | "canEditRosters"
    | "saveStates"
    | "handleClassLevelChange"
    | "handleStudentLevelChange"
    | "handleSetAllToLevel"
    | "updateCustomRosterLevel"
    | "handlePrintRoster"
    | "retrySave"
> & { privateStudents?: PrivateStudentActions };
type Match = ReturnType<typeof searchClasses>[number];
export const mobileRosterButtonClass =
    "min-h-11 rounded border border-control px-3 font-medium text-secondary";

export default function MobileRosterCard({
    model,
    match,
    expanded,
    toggle,
    open,
}: {
    model: MobileRosterCardModel;
    match: Match;
    expanded: string;
    toggle: (id: string) => void;
    open?: () => void;
}) {
    const { roster, isCustom, matches } = match;
    const view = useRosterCardLogic({
        roster,
        isCustom,
        canEdit: model.canEditRosters,
        saveState: model.saveStates[roster.code],
        onClassLevelChange: model.handleClassLevelChange,
        onStudentLevelChange: model.handleStudentLevelChange,
        onSetAllToLevel: model.handleSetAllToLevel,
        onCustomRosterLevelChange: model.updateCustomRosterLevel,
        onPrint: model.handlePrintRoster,
        onRetrySave: model.retrySave,
    });
    const actions = view.canEdit && !isCustom ? model.privateStudents : undefined;
    return (
        <article className="mb-4 rounded-card border border-line bg-accent shadow-sm">
            <header className="flex items-start justify-between gap-2 p-3">
                <div>
                    <h2 className="text-base font-semibold text-secondary">
                        {roster.serviceName} · {roster.time}
                    </h2>
                    <p>
                        {instructor(roster.instructor)}
                        {roster.location && " · " + roster.location}
                    </p>
                    <p className="mt-1 text-xs">
                        #{roster.code} · {matches.length} of {roster.students.length} swimmers
                    </p>
                    {(isCustom || view.isChangedFromRegistered) && <p>Class level · {roster.level}</p>}
                </div>
                <button
                    type="button"
                    className={mobileRosterButtonClass}
                    onClick={() => view.onPrint(roster)}
                >
                    Print
                </button>
            </header>
            {actions && (
                <div className="px-3 pb-3 empty:hidden">
                    <PrivateStudentControls roster={roster} actions={actions} />
                </div>
            )}
            {view.canEdit && (
                <details className="border-t border-line px-3 pb-1">
                    <summary className="min-h-11 cursor-pointer py-3 font-medium text-secondary">
                        {isCustom ? "Roster level" : "Class level"} · {roster.level}
                    </summary>
                    {isCustom && (
                        <p>This changes the printed sheet only. Swimmers keep their own class levels.</p>
                    )}
                    {view.hasOwnLevels ? (
                        <button
                            type="button"
                            className={mobileRosterButtonClass}
                            onClick={() => view.onModeChange("class")}
                        >
                            Use one level for the whole class
                        </button>
                    ) : (
                        <LevelSelect
                            ariaLabel="Class level"
                            value={roster.level}
                            onChange={view.onClassLevelSelect}
                        />
                    )}
                    {!isCustom && !view.hasOwnLevels && view.isChangedFromRegistered && (
                        <button
                            type="button"
                            className={mobileRosterButtonClass}
                            onClick={view.onResetClassLevel}
                        >
                            Reset to {view.registeredLevel}
                        </button>
                    )}
                </details>
            )}
            {view.switchBackOpen && (
                <SwitchBackDialog
                    classLevel={roster.level}
                    swimmers={view.ownLevelStudents}
                    sharedLevel={view.sharedLevel}
                    onCancel={view.onCancelSwitchBack}
                    onSetAll={view.onSetAll}
                    onMakeClassLevel={view.onMakeClassLevel}
                />
            )}
            {view.saveStatus && (
                <p role="status" className="px-3">
                    {view.saveStatus === "saving" ? "Saving…" : "Saved"}
                </p>
            )}
            {view.failures.map((f) => (
                <div role="alert" className="p-3" key={f.target}>
                    {f.message}
                    <button
                        type="button"
                        className={mobileRosterButtonClass}
                        onClick={() => view.onRetry(f.target)}
                    >
                        Retry
                    </button>
                </div>
            ))}
            {matches.map((s) => {
                const id = JSON.stringify([roster.code, s.id]);
                const name = s.name.replace(/"/g, "");
                const own = formatLevelName(s.level) !== roster.level && !isCustom && !s.waitlist;
                return (
                    <div key={s.id} className="border-t border-line">
                        <button
                            type="button"
                            className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium"
                            aria-expanded={id === expanded}
                            onClick={() => toggle(id)}
                        >
                            <span>
                                {name}
                                {s.manual && " · Added manually"}
                                {s.waitlist && " · Waitlist"}
                                {own && (
                                    <small className="block text-secondary">
                                        {formatLevelName(s.level)} · Own level
                                    </small>
                                )}
                                {isCustom && (
                                    <small className="block">
                                        {s.service_name} · {s.time}
                                    </small>
                                )}
                            </span>
                            <span aria-hidden="true">{expanded === id ? "−" : "+"}</span>
                        </button>
                        {id === expanded && (
                            <div className="grid gap-2 bg-bg p-3">
                                {s.manual ? (
                                    <PrivateStudentControls roster={roster} actions={actions} student={s} />
                                ) : (
                                    <p>Registered · {s.registered_level || s.service_name} · #{s.code}</p>
                                )}
                                {s.age && <p>Age · {s.age}</p>}
                                {model.canViewContacts && s.phone && <p>Contact · {s.phone}</p>}
                                {view.canEdit && !isCustom && !s.waitlist ? (
                                    <>
                                        <label>
                                            Working level
                                            <LevelSelect
                                                ariaLabel={name + " level"}
                                                value={s.level}
                                                onChange={(level) => view.onStudentLevelChange(s.id, level)}
                                            />
                                        </label>
                                        {own && (
                                            <button
                                                type="button"
                                                className={mobileRosterButtonClass}
                                                onClick={() => view.onStudentLevelChange(s.id, roster.level)}
                                            >
                                                Reset to {roster.level}
                                            </button>
                                        )}
                                    </>
                                ) : (
                                    <p>Working level · {s.level}</p>
                                )}
                            </div>
                        )}
                    </div>
                );
            })}
            {open && (
                <button
                    data-open-class={roster.code}
                    type="button"
                    className="min-h-12 w-full border-t border-line font-medium text-secondary"
                    onClick={open}
                >
                    View full class
                </button>
            )}
        </article>
    );
}

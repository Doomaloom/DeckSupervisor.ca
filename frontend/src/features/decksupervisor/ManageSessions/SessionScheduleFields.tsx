import { Select, TextInput } from "../../../general-components";
import { type SwimmingCentre } from "../../../lib/serverApi";
import { WEEKDAY_OPTIONS } from "../session-management/utils/swimmingSessions";
import { type TeamOption, type SessionDraft } from "./sessionDrafts";

const SEASON_OPTIONS = ["Winter", "Spring", "Summer", "Fall"] as const;

export function SessionScheduleFields({
    draft,
    centres,
    teams,
    fallbackTeamName,
    onChange,
}: {
    draft: SessionDraft;
    centres: SwimmingCentre[];
    teams: TeamOption[];
    fallbackTeamName?: string | null;
    onChange: (next: SessionDraft) => void;
}) {
    const centreInList = centres.some((c) => c.id === draft.centre_id);
    const teamInList = !draft.team_id || teams.some((t) => t.id === draft.team_id);
    return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Centre
                <Select
                    required
                    value={draft.centre_id}
                    onChange={(e) => onChange({ ...draft, centre_id: e.target.value })}
                >
                    <option value="">Select a centre</option>
                    {!centreInList && draft.centre_id && (
                        <option value={draft.centre_id}>{draft.centre_id}</option>
                    )}
                    {centres.map((centre) => (
                        <option key={centre.id} value={centre.id}>
                            {centre.name}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Team (optional)
                <Select
                    value={draft.team_id}
                    onChange={(e) => onChange({ ...draft, team_id: e.target.value })}
                >
                    <option value="">No team</option>
                    {!teamInList && (
                        <option key={draft.team_id} value={draft.team_id}>
                            {fallbackTeamName ?? draft.team_id}
                        </option>
                    )}
                    {teams.map((team) => (
                        <option key={team.id} value={team.id}>
                            {team.name}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Season
                <Select
                    value={draft.season}
                    onChange={(e) => onChange({ ...draft, season: e.target.value })}
                >
                    <option value="">Optional</option>
                    {SEASON_OPTIONS.map((season) => (
                        <option key={season} value={season}>
                            {season}
                        </option>
                    ))}
                </Select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Year
                <TextInput
                    type="number"
                    min={2000}
                    max={2100}
                    placeholder="2026"
                    value={draft.year}
                    onChange={(e) => onChange({ ...draft, year: e.target.value })}
                />
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Weekday
                <Select
                    required
                    value={draft.weekday}
                    onChange={(e) => onChange({ ...draft, weekday: e.target.value })}
                >
                    {WEEKDAY_OPTIONS.map((day) => (
                        <option key={day.value} value={String(day.value)}>
                            {day.label}
                        </option>
                    ))}
                </Select>
            </label>
            <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm font-medium text-secondary">
                    Start date
                    <TextInput
                        type="date"
                        required
                        value={draft.start_date}
                        onChange={(e) => onChange({ ...draft, start_date: e.target.value })}
                    />
                </label>
                <label className="grid gap-1 text-sm font-medium text-secondary">
                    End date
                    <TextInput
                        type="date"
                        required
                        value={draft.end_date}
                        onChange={(e) => onChange({ ...draft, end_date: e.target.value })}
                    />
                </label>
            </div>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                Start time
                <TextInput
                    type="time"
                    required
                    value={draft.start_time}
                    onChange={(e) => onChange({ ...draft, start_time: e.target.value })}
                />
            </label>
            <label className="grid gap-1 text-sm font-medium text-secondary">
                End time
                <TextInput
                    type="time"
                    required
                    value={draft.end_time}
                    onChange={(e) => onChange({ ...draft, end_time: e.target.value })}
                />
            </label>
        </div>
    );
}

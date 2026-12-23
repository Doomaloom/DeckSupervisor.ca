import SourceLocationsInput from "../SourceLocationsInput";
import { MANUAL_SESSION_DAY_OPTIONS } from "../../../../shared/session/sessionDays";

import { SESSION_SEASON_OPTIONS } from "../types";
import type { GuestSessionDraft } from "../utils/guestSessionDraft";

type SessionFormFieldsProps = {
    draft: GuestSessionDraft;
    onChange: (draft: GuestSessionDraft) => void;
    sourceLocationOptions?: string[];
};

function SessionFormFields({ draft, onChange, sourceLocationOptions = [] }: SessionFormFieldsProps) {
    const {
        sessionDay, sessionSeason, sessionYear, startDate, endDate,
        sessionStartTime24, sessionEndTime24, location, sourceLocations,
    } = draft;
    return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Session Day
                <select
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    value={sessionDay}
                    onChange={(event) => onChange({ ...draft, sessionDay: event.target.value })}
                >
                    <option value="">Select a day</option>
                    {MANUAL_SESSION_DAY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Session Season
                <select
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    value={sessionSeason}
                    onChange={(event) =>
                        onChange({ ...draft, sessionSeason: event.target.value })}
                >
                    <option value="">Select a season</option>
                    {SESSION_SEASON_OPTIONS.map((season) => (
                        <option key={season} value={season}>
                            {season}
                        </option>
                    ))}
                </select>
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Session Year
                <input
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="number"
                    min={2000}
                    max={2100}
                    value={sessionYear}
                    onChange={(event) =>
                        onChange({ ...draft, sessionYear: event.target.value })}
                    placeholder="e.g. 2026"
                />
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Start Date
                <input
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="date"
                    value={startDate}
                    onChange={(event) => onChange({ ...draft, startDate: event.target.value })}
                />
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                End Date
                <input
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="date"
                    value={endDate}
                    onChange={(event) => onChange({ ...draft, endDate: event.target.value })}
                />
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Session Start Time
                <input
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="time"
                    value={sessionStartTime24}
                    onChange={(event) =>
                        onChange({ ...draft, sessionStartTime24: event.target.value })}
                />
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Session End Time
                <input
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="time"
                    value={sessionEndTime24}
                    onChange={(event) =>
                        onChange({ ...draft, sessionEndTime24: event.target.value })}
                />
            </label>
            <label className="flex flex-col gap-2 font-semibold text-secondary">
                Display Location
                <input
                    className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-primary"
                    type="text"
                    value={location}
                    onChange={(event) => onChange({ ...draft, location: event.target.value })}
                    placeholder="Shown across the app"
                />
            </label>
            <SourceLocationsInput
                values={sourceLocations}
                options={sourceLocationOptions}
                helperText="These raw CSV locations will be treated as one session."
                onChange={(values) => onChange({ ...draft, sourceLocations: values })}
            />
        </div>
    );
}

export default SessionFormFields;

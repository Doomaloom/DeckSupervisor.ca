import type { SessionRecord } from "../../app/hooks/useCurrentSession";
import type { CurrentTerm } from "../../app/hooks/useCurrentTerm";
import { formatMiniSessionTitle, formatSessionDisplayName, } from "./sessionLabels";

export function buildSessionTitle(
    session: SessionRecord | null,
    selectedDay: string | null,
    term?: CurrentTerm | null,
) {
    const miniSessionTitle = formatMiniSessionTitle(
        selectedDay || session?.session_day,
        session?.session_year,
        session?.start_date,
    );
    if (miniSessionTitle) {
        return miniSessionTitle;
    }
    return formatSessionDisplayName({
        sessionDay: session?.session_day,
        dayOverride: selectedDay,
        includeDay: false,
        sessionSeason: session?.session_season,
        sessionYear: session?.session_year,
        startDate: session?.start_date,
        termSeason: term?.season,
        termYear: term?.year,
        includeTimeRange: false,
        fallback: "Session",
    });
}

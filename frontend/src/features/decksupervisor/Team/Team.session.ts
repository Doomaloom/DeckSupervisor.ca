import { formatSessionDisplayName } from "../../../shared/session/sessionLabels";

import type { SessionEntry } from "./Team.types";

export function getSessionLabel(session: SessionEntry) {
    return formatSessionDisplayName({
        sessionDay: session.session_day,
        sessionSeason: session.session_season,
        sessionYear: session.session_year,
        startDate: session.start_date,
        sessionStartTime24: session.session_start_time24,
        sessionEndTime24: session.session_end_time24,
    });
}

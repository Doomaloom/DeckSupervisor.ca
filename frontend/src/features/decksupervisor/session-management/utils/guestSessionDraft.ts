import type { StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import { resolveSessionYear } from "../../../../shared/session/sessionLabels";
import { normalizeSessionLocations } from "../../../../shared/session/sourceLocations";
import { resolveDisplayAndSourceLocations } from "./sessionIdentity";

export function guestSessionDraft(session?: StoredSessionEntry) {
    return {
        sessionDay: session?.sessionDay ?? "",
        sessionSeason: session?.sessionSeason ?? "",
        sessionYear: session?.sessionYear ? String(session.sessionYear) : "",
        startDate: session?.startDate ?? "",
        endDate: session?.endDate ?? "",
        sessionStartTime24: session?.sessionStartTime24 ?? "",
        sessionEndTime24: session?.sessionEndTime24 ?? "",
        location: session?.location ?? "",
        sourceLocations: normalizeSessionLocations(session?.sourceLocations ?? [session?.location]),
    };
}

export type GuestSessionDraft = ReturnType<typeof guestSessionDraft>;

export function resolveGuestSessionDraft(draft: GuestSessionDraft) {
    if (Boolean(draft.sessionStartTime24) !== Boolean(draft.sessionEndTime24)) {
        return { error: "Enter both session start and end time, or leave both blank." } as const;
    }
    const locations = resolveDisplayAndSourceLocations(draft);
    if (locations.validationMessage) return { error: locations.validationMessage } as const;
    return {
        fields: {
            ...draft,
            sessionYear: resolveSessionYear(draft.sessionYear, draft.startDate, draft.endDate),
            sessionStartTime24: draft.sessionStartTime24 || null,
            sessionEndTime24: draft.sessionEndTime24 || null,
            location: locations.displayLocation || null,
            sourceLocations: locations.sourceLocations,
        },
    };
}

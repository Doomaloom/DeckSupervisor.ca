import type { StoredSessionEntry } from "../../../lib/storage/sessionStorage";

export type InstructorEntry = StoredSessionEntry["instructors"][number];
export const SESSION_SEASON_OPTIONS = ["Winter", "Spring", "Summer", "Fall"];

export type SessionIdentityInput = {
    sessionDay?: string | null;
    sessionSeason?: string | null;
    sessionYear?: string | number | null;
    location?: string | null;
    locations?: string[];
};

export type ResolvedSourceLocations = {
    sourceLocations: string[];
    displayLocation: string;
    validationMessage: string;
};

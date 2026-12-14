import { normalizeSessionLocationKey } from "../../../../shared/session/sourceLocations";
import type { Student } from "../../../../types/app";
import { normalizeCourseCodeForCompare } from "./courseCode";

const NO_LOCATION_KEY = "__no_location__";

export type TeamSessionRow = {
    created_by: string;
    id: string;
    session_day: string;
    session_season: string | null;
    session_year: number | null;
    start_date: string | null;
    location: string | null;
    source_locations: string[];
    updated_at: string;
};

export type SchematicPayload = {
    codes: string[];
    instructors: string[];
};

export type SchematicRow = {
    session_id: string;
    data: { codes?: string[]; instructors?: string[] } | null;
};

export function normalizeLocation(value: string | null | undefined) {
    return (value ?? "").trim();
}

export function normalizeLocationMatch(value: string | null | undefined) {
    return normalizeLocation(value).toLowerCase();
}

export function locationToKey(value: string) {
    return value || NO_LOCATION_KEY;
}

export function getSessionSeason(value: string | null) {
    return (value ?? "").trim().toLowerCase();
}

export function buildBookedCountByCode(
    students: Student[],
    sourceLocations: string[],
) {
    const locationKeys = new Set(
        sourceLocations.map((location) => normalizeSessionLocationKey(location))
            .filter(Boolean),
    );
    const bookedCountByCode = new Map<string, number>();
    const seenRosterCodes = new Set<string>();

    students.forEach((student) => {
        if (
            locationKeys.size > 0 &&
            !locationKeys.has(normalizeSessionLocationKey(student.location))
        ) {
            return;
        }
        const normalizedCode = normalizeCourseCodeForCompare(student.code);
        if (!normalizedCode) {
            return;
        }
        seenRosterCodes.add(normalizedCode);
        if (student.waitlist) {
            return;
        }
        bookedCountByCode.set(
            normalizedCode,
            (bookedCountByCode.get(normalizedCode) ?? 0) + 1,
        );
    });

    return { bookedCountByCode, seenRosterCodes };
}

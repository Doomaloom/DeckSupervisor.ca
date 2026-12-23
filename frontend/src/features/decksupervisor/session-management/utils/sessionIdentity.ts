import type { SessionIdentityCriteria } from "../sessionTimeInference";
import { normalizeSessionLocations, } from "../../../../shared/session/sourceLocations";
import type { ResolvedSourceLocations, SessionIdentityInput, } from "../types";

export function buildSessionIdentityCriteria(
    input: SessionIdentityInput,
): SessionIdentityCriteria {
    const sessionYearValue = typeof input.sessionYear === "number"
        ? input.sessionYear
        : Number.parseInt((input.sessionYear ?? "").trim(), 10);

    return {
        dayOfWeek: input.sessionDay?.trim() ?? "",
        sessionSeason: input.sessionSeason?.trim() ?? "",
        sessionYear: Number.isFinite(sessionYearValue) && sessionYearValue > 0
            ? sessionYearValue
            : null,
        location: input.location?.trim() ?? "",
        locations: input.locations ?? [],
    };
}

export function resolveDisplayAndSourceLocations(input: {
    location?: string | null;
    sourceLocations?: string[];
}): ResolvedSourceLocations {
    const sourceLocations = normalizeSessionLocations(
        input.sourceLocations ?? [input.location ?? ""],
    );
    const displayLocation = (input.location ?? "").trim() ||
        (sourceLocations.length === 1 ? sourceLocations[0] : "");

    return {
        sourceLocations,
        displayLocation,
        validationMessage: sourceLocations.length > 1 && !displayLocation
            ? "Enter a display location when combining multiple raw locations."
            : "",
    };
}

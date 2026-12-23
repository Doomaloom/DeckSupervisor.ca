import { describe, expect, it } from "vitest";
import { buildSessionIdentityCriteria, resolveDisplayAndSourceLocations } from "./sessionIdentity";

describe("sessionIdentity", () => {
    it("builds identity criteria from mixed string input", () => {
        expect(
            buildSessionIdentityCriteria({
                sessionDay: " Monday ",
                sessionSeason: " Winter ",
                sessionYear: "2026",
                location: " Main Pool ",
                locations: ["Main Pool", "Training Pool"],
            }),
        ).toEqual({
            dayOfWeek: "Monday",
            sessionSeason: "Winter",
            sessionYear: 2026,
            location: "Main Pool",
            locations: ["Main Pool", "Training Pool"],
        });
    });

    it("resolves display and raw locations and requires a display location for combined scopes", () => {
        expect(
            resolveDisplayAndSourceLocations({
                location: "",
                sourceLocations: ["Main Pool", "Training Pool"],
            }),
        ).toEqual({
            sourceLocations: ["Main Pool", "Training Pool"],
            displayLocation: "",
            validationMessage:
                "Enter a display location when combining multiple raw locations.",
        });

        expect(
            resolveDisplayAndSourceLocations({
                location: "",
                sourceLocations: ["Main Pool"],
            }),
        ).toEqual({
            sourceLocations: ["Main Pool"],
            displayLocation: "Main Pool",
            validationMessage: "",
        });
    });
});

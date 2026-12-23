import { describe, expect, it } from "vitest";
import type { ExtractedClass } from "../../../types/app";
import {
    inferSessionWindowsFromClasses,
    inferSingleSessionWindowFromClasses,
} from "./sessionTimeInference";

function buildClass(overrides: Partial<ExtractedClass>): ExtractedClass {
    return {
        sessionKey: "Sa|winter|2026|pool|09:00|10:00",
        dayOfWeek: "Sa",
        sessionSeason: "Winter",
        sessionYear: 2026,
        courseCode: "100",
        serviceName: "Splash",
        location: "Pool",
        startTime24: "09:00",
        endTime24: "10:00",
        durationMinutes: 60,
        studentCount: 6,
        waitlistCount: 0,
        ...overrides,
    };
}

describe("sessionTimeInference", () => {
    it("splits windows when the gap exceeds thirty minutes", () => {
        const windows = inferSessionWindowsFromClasses([
            buildClass({
                courseCode: "100",
                startTime24: "09:00",
                endTime24: "10:00",
            }),
            buildClass({
                courseCode: "200",
                startTime24: "10:31",
                endTime24: "11:00",
            }),
        ]);

        expect(windows).toEqual([
            {
                sessionStartTime24: "09:00",
                sessionEndTime24: "10:00",
                classCount: 1,
            },
            {
                sessionStartTime24: "10:31",
                sessionEndTime24: "11:00",
                classCount: 1,
            },
        ]);
    });

    it("keeps windows together when the gap is thirty minutes or less", () => {
        const window = inferSingleSessionWindowFromClasses([
            buildClass({
                courseCode: "100",
                startTime24: "09:00",
                endTime24: "10:00",
            }),
            buildClass({
                courseCode: "200",
                startTime24: "10:30",
                endTime24: "11:00",
            }),
        ]);

        expect(window).toEqual({
            sessionStartTime24: "09:00",
            sessionEndTime24: "11:00",
            classCount: 2,
        });
    });

    it("uses the rolling end time before deciding to split", () => {
        const window = inferSingleSessionWindowFromClasses([
            buildClass({
                courseCode: "100",
                startTime24: "09:00",
                endTime24: "10:00",
            }),
            buildClass({
                courseCode: "200",
                startTime24: "09:45",
                endTime24: "11:00",
            }),
            buildClass({
                courseCode: "300",
                startTime24: "11:20",
                endTime24: "12:00",
            }),
        ]);

        expect(window).toEqual({
            sessionStartTime24: "09:00",
            sessionEndTime24: "12:00",
            classCount: 3,
        });
    });

    it("autofills a single matching window only when the populated fields are unambiguous", () => {
        const classes = [
            buildClass({ dayOfWeek: "Sa", location: "Pool" }),
            buildClass({ dayOfWeek: "Sa", location: "Warm Pool", startTime24: "16:00", endTime24: "17:00" }),
            buildClass({ dayOfWeek: "Su", location: "Pool", startTime24: "13:00", endTime24: "14:00" }),
        ];
        expect(inferSingleSessionWindowFromClasses(classes, { dayOfWeek: "Sa" })).toBeNull();
        expect(inferSingleSessionWindowFromClasses(classes, { location: "Other Pool" })).toBeNull();
        expect(inferSingleSessionWindowFromClasses(classes, { dayOfWeek: "Sa", location: "Pool" }))
            .toMatchObject({ sessionStartTime24: "09:00", sessionEndTime24: "10:00" });
    });

    it("supports matching across multiple raw locations", () => {
        const window = inferSingleSessionWindowFromClasses([
            buildClass({
                courseCode: "100",
                location: "Big Pool",
                startTime24: "09:00",
                endTime24: "10:00",
            }),
            buildClass({
                courseCode: "200",
                location: "Small Pool",
                startTime24: "10:00",
                endTime24: "11:00",
            }),
        ], {
            dayOfWeek: "Sa",
            sessionSeason: "Winter",
            sessionYear: 2026,
            locations: ["Big Pool", "Small Pool"],
        });

        expect(window).toEqual({
            sessionStartTime24: "09:00",
            sessionEndTime24: "11:00",
            classCount: 2,
        });
    });
});

import { describe, expect, it } from "vitest";
import { comparisons, reviewClasses, type ReviewClass } from "./review";
import { analyzeInstructorRequests, parseRequestsCsv } from "./requestsAnalysis";

function course(code: string, count: number, options: Partial<ReviewClass> = {}): ReviewClass {
    return {
        key: code,
        day: "Sa",
        term: "Fall 2026",
        start: 540,
        end: 570,
        matches: [],
        roster: {
            code,
            serviceName: code,
            location: "Lake",
            day: "Sa",
            schedule: "Sa",
            time: "09:00-09:30",
            instructor: "",
            students: [],
        },
        votes: new Map([["Alex", count]]),
        ...options,
    };
}

describe("Instructor request comparisons", () => {
    it("prioritizes a private lesson over a larger group, then ranks by count", () => {
        const group = course("Group", 3),
            small = course("Small", 1),
            privateLesson = course("Private Lesson", 1);
        expect(comparisons([group, small, privateLesson])[0].choices).toEqual(
            new Map([[privateLesson, "Alex"]]),
        );
        expect(comparisons([small, group])[0].choices).toEqual(new Map([[group, "Alex"]]));
        const splash = course("SplashPrivate", 1);
        const semi = course("Semi-private lesson", 4);
        expect(comparisons([semi, splash])[0].choices).toEqual(new Map([[splash, "Alex"]]));
        expect(comparisons([course("Semi-private lesson", 1), group])[0].choices).toEqual(new Map([[group, "Alex"]]));
    });
    it("keeps overlapping equal bids open across pools, with adjacent classes and other staff available", () => {
        const first = course("A", 2),
            second = course("B", 2);
        second.roster.location = "Cedar";
        const adjacent = course("C", 2, { start: 570, end: 600 }),
            other = course("D", 2, { votes: new Map([["Jo", 2]]) });
        const groups = comparisons([first, second, adjacent, other]);
        expect(groups[0].ties).toEqual(new Set([first, second]));
        expect(groups[0].choices.size).toBe(0);
        expect(groups[1].choices.get(adjacent)).toBe("Alex");
        expect(groups[2].choices.get(other)).toBe("Jo");
    });
    it("respects an existing choice when another class has more votes", () => {
        const first = course("A", 1, {
            saved: {
                id: "a",
                eventId: "A",
                term: "Fall 2026",
                location: "Lake",
                instructor: "Alex",
                createdAt: "",
                updatedAt: "",
            },
        });
        const second = course("B", 5);
        expect(comparisons([first, second])[0].choices).toEqual(new Map([[first, "Alex"]]));
    });
    it("keeps ambiguous swimmer matches out of recommendations and retains scope-specific terms", () => {
        const classes = ["A", "B"].map((id) => course(id, 1).roster);
        for (const c of classes) c.students.push({ name: "Jane Doe", phone: "", level: "", instructor: "" });
        const rows = parseRequestsCsv(
            "First Name,Last Name,Instructor Requested,Day Of Week\nJane,Doe,Alex,Saturday",
        );
        const result = analyzeInstructorRequests(rows, classes);
        expect(result.unmatched[0].reason).toMatch(/Ambiguous.*A at Lake.*B at Lake/);
        const list = reviewClasses(
            {
                file: new File([], "a.csv"),
                classes,
                defaultTerm: "",
                classTerms: { "sa::a::lake": "Fall 2026" },
            },
            result.matches,
            [],
        );
        expect(list[0].term).toBe("Fall 2026");
        expect(comparisons(list)).toEqual([]);
    });
});

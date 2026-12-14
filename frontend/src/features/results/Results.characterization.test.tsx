import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT Results page browser storage in LOCAL storage:
// result-display-package:<sessionId> (an array of packages) and results-oddities-ignored:<sessionId>.
import { ResultsView } from "./Results.component";
import { session as exportSession } from "../decksupervisor/DeviceExport/fixtures";
import { setStorageScope } from "../../lib/storageScope";

const mocks = vi.hoisted(() => ({ registry: vi.fn(), results: vi.fn(), grants: vi.fn(), roster: vi.fn() }));
vi.mock("../../lib/resultsApi", async (original) => ({
    ...(await original<typeof import("../../lib/resultsApi")>()),
    fetchResultRegistry: mocks.registry,
    fetchResults: mocks.results,
    fetchResultGrants: mocks.grants,
}));
vi.mock("../decksupervisor/DeviceExport/services/loadExportCourses", () => ({ loadExportCourses: mocks.roster }));

type Call = { op: "get" | "set" | "remove"; key: string; value?: string };

function instrument(name: "sessionStorage" | "localStorage") {
    const values = new Map<string, string>();
    const calls: Call[] = [];
    const behaviour: { get?: () => never; set?: () => never } = {};
    const original = Object.getOwnPropertyDescriptor(window, name);
    Object.defineProperty(window, name, {
        configurable: true,
        value: {
            getItem(key: string) {
                calls.push({ op: "get", key });
                behaviour.get?.();
                return values.get(key) ?? null;
            },
            setItem(key: string, value: string) {
                calls.push({ op: "set", key, value });
                behaviour.set?.();
                values.set(key, value);
            },
            removeItem(key: string) {
                calls.push({ op: "remove", key });
                values.delete(key);
            },
        },
    });
    return {
        values,
        calls,
        behaviour,
        writes: () => calls.filter((c) => c.op === "set"),
        restore: () => {
            if (original) Object.defineProperty(window, name, original);
        },
    };
}

const securityError = () => {
    throw new DOMException("blocked", "SecurityError");
};
const quotaError = () => {
    throw new DOMException("full", "QuotaExceededError");
};
const sourceId = `session:${exportSession.id}:course:004201`;
const registry = {
    schemaVersion: 1, sessionId: exportSession.id, datasetId: "synthetic-dataset",
    courses: [{ sourceId, classId: "class-one", instructorId: "instructor-one", lessonDates: ["2026-09-04"],
        swimmers: [{ sourceId: "student-one", enrollmentId: "enrollment-one", matchKey: "a".repeat(64) }] }],
};
const pkg = (name: string) => ({
    schemaVersion: 1, kind: "rec-tablet-classes", datasetId: "synthetic-dataset", instructor: "Fake Teacher",
    courses: [{ sourceId, name: "Little Splash 1", level: "LittleSplash1", startTime: "16:00", location: "Fake pool",
        lessonDates: ["2026-09-04"], swimmers: [{ sourceId: "student-one", name }] }],
});
const file = (value: unknown) => new File([JSON.stringify(value)], "classes.json", { type: "application/json" });
const DISPLAY_KEY = "cob:results-char:result-display-package:" + exportSession.id;
const ODDITY_KEY = "cob:results-char:results-oddities-ignored:" + exportSession.id;

let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    setStorageScope("results-char");
    mocks.registry.mockReset().mockResolvedValue(registry);
    mocks.results.mockReset().mockResolvedValue({ schemaVersion: 1, records: [], history: [], conflicts: [] });
    mocks.grants.mockReset().mockResolvedValue({ grants: [] });
    mocks.roster.mockReset().mockRejectedValue(new Error("No local roster"));
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("Results page storage", () => {
    it("reads ignored oddities from the scoped local-storage key on mount and never writes it unprompted", async () => {
        render(<ResultsView session={exportSession} supervisor />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalled());
        expect(local.calls).toContainEqual({ op: "get", key: ODDITY_KEY });
        expect(local.writes().filter((c) => c.key === ODDITY_KEY)).toEqual([]);
    });

    it("an uploaded class package is stored as a JSON ARRAY in local storage and later uploads append", async () => {
        const user = userEvent.setup();
        render(<ResultsView session={exportSession} supervisor />);
        const input = await screen.findByLabelText("Load local class package to resolve names (stays in this browser)");
        await waitFor(() => expect(input).toBeEnabled());
        await user.upload(input, file(pkg("Testy McFake")));
        await screen.findByText("Testy McFake", { selector: "strong" });
        expect(local.writes()).toEqual([{ op: "set", key: DISPLAY_KEY, value: JSON.stringify([pkg("Testy McFake")]) }]);
        expect(session.writes().filter((c) => c.key.includes("result-display"))).toEqual([]);

        await user.upload(input, file(pkg("Sample Person")));
        await screen.findByText("Sample Person", { selector: "strong" });
        expect(local.writes()).toHaveLength(2);
        expect(local.values.get(DISPLAY_KEY)).toBe(JSON.stringify([pkg("Testy McFake"), pkg("Sample Person")]));
    });

    // characterization: current behaviour, see report
    it("a legacy single-object value is wrapped into an array by the next upload, and read as one package", async () => {
        local.values.set(DISPLAY_KEY, JSON.stringify(pkg("Legacy Fake")));
        const user = userEvent.setup();
        render(<ResultsView session={exportSession} supervisor />);
        await screen.findByText("Legacy Fake", { selector: "strong" });
        const input = screen.getByLabelText("Load local class package to resolve names (stays in this browser)");
        await user.upload(input, file(pkg("Testy McFake")));
        await waitFor(() => expect(local.writes()).toHaveLength(1));
        expect(local.values.get(DISPLAY_KEY)).toBe(JSON.stringify([pkg("Legacy Fake"), pkg("Testy McFake")]));
    });

    it("a package from another dataset is rejected and nothing is stored", async () => {
        const user = userEvent.setup();
        render(<ResultsView session={exportSession} supervisor />);
        const input = await screen.findByLabelText("Load local class package to resolve names (stays in this browser)");
        await waitFor(() => expect(input).toBeEnabled());
        await user.upload(input, file({ ...pkg("Other Fake"), datasetId: "another-dataset" }));
        await screen.findByRole("alert");
        expect(local.writes()).toEqual([]);
    });

    it("another account's package is not read", async () => {
        local.values.set("cob:someone-else:result-display-package:" + exportSession.id, JSON.stringify(pkg("Hidden Fake")));
        render(<ResultsView session={exportSession} supervisor />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalled());
        await screen.findAllByText(/Unresolved student/);
        expect(screen.queryByText("Hidden Fake")).not.toBeInTheDocument();
    });
});

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Old browser entries must stay untouched unless the owner verifies the original files.
import { ResultsView } from "../Results.component";
import { session as exportSession } from "../../../test/deviceExportFixtures";
import { setStorageScope } from "../../../lib/storage/storageScope";

const mocks = vi.hoisted(() => ({ registry: vi.fn(), results: vi.fn(), grants: vi.fn(), roster: vi.fn() }));
vi.mock("../../../lib/api/results/results", async (original) => ({
    ...(await original<typeof import("../../../lib/api/results/results")>()),
    fetchResultRegistry: mocks.registry,
    fetchResults: mocks.results,
    fetchResultGrants: mocks.grants,
}));
vi.mock("../../decksupervisor/DeviceExport/services/loadExportCourses", () => ({ loadExportCourses: mocks.roster }));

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
    it("does not read or write old ignored oddities on mount", async () => {
        render(<ResultsView session={exportSession} supervisor />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalled());
        expect(local.calls).not.toContainEqual({ op: "get", key: ODDITY_KEY });
        expect(local.writes().filter((c) => c.key === ODDITY_KEY)).toEqual([]);
    });

    it("successive uploads resolve names only for the mounted view", async () => {
        const user = userEvent.setup();
        const page = render(<ResultsView session={exportSession} supervisor />);
        const input = await screen.findByLabelText("Load local class package to resolve names (this view only)");
        await waitFor(() => expect(input).toBeEnabled());
        await user.upload(input, file(pkg("Testy McFake")));
        await screen.findByText("Testy McFake", { selector: "strong" });
        expect(local.writes()).toEqual([]);
        expect(session.writes().filter((c) => c.key.includes("result-display"))).toEqual([]);

        await user.upload(input, file(pkg("Sample Person")));
        await screen.findByText("Sample Person", { selector: "strong" });
        expect(local.writes()).toEqual([]);
        expect(JSON.stringify(session.writes())).not.toMatch(/Testy McFake|Sample Person/);
        page.unmount();
        render(<ResultsView session={exportSession} supervisor />);
        await screen.findAllByText(/Unresolved student/);
        expect(screen.queryByText("Sample Person")).toBeNull();
    });

    it("only removes a reviewed legacy copy after matching re-import and confirmation", async () => {
        const original = JSON.stringify(pkg("Legacy Fake"));
        local.values.set(DISPLAY_KEY, original);
        const user = userEvent.setup();
        render(<ResultsView session={exportSession} supervisor />);
        await screen.findAllByText(/Unresolved student/);
        expect(screen.queryByText("Legacy Fake")).toBeNull();
        expect(local.calls).not.toContainEqual({ op: "get", key: DISPLAY_KEY });
        const input = screen.getByLabelText("Load local class package to resolve names (this view only)");
        await user.upload(input, file(pkg("Testy McFake")));
        await screen.findByText("Testy McFake", { selector: "strong" });
        expect(local.values.get(DISPLAY_KEY)).toBe(original);
        expect(screen.queryByText("Remove matching browser copies")).toBeNull();
        await user.upload(input, file(pkg("Legacy Fake")));
        const remove = await screen.findByText("Remove matching browser copies");
        await waitFor(() => expect(remove).toBeEnabled());
        vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        await user.click(remove);
        expect(local.values.get(DISPLAY_KEY)).toBe(original);
        await user.click(remove);
        expect(local.values.has(DISPLAY_KEY)).toBe(false);
        expect(local.writes()).toEqual([]);
    });

    it("leaves a browser copy changed by another tab untouched", async () => {
        local.values.set(DISPLAY_KEY, JSON.stringify([pkg("Old")]));
        const user = userEvent.setup();
        render(<ResultsView session={exportSession} supervisor />);
        const input = await screen.findByLabelText(/Load local class package/);
        await waitFor(() => expect(input).toBeEnabled());
        await user.upload(input, file(pkg("Old")));
        const remove = await screen.findByText("Remove matching browser copies");
        await waitFor(() => expect(remove).toBeEnabled());
        const replacement = JSON.stringify([pkg("Different")]);
        local.values.set(DISPLAY_KEY, replacement);
        vi.spyOn(window, "confirm").mockReturnValueOnce(true);
        await user.click(remove);
        expect(await screen.findByRole("alert")).toHaveTextContent("Saved packages changed");
        expect(local.values.get(DISPLAY_KEY)).toBe(replacement);
    });

    it("a package from another dataset is rejected and nothing is stored", async () => {
        const user = userEvent.setup();
        render(<ResultsView session={exportSession} supervisor />);
        const input = await screen.findByLabelText("Load local class package to resolve names (this view only)");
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

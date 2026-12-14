// Characterization tests: pin CURRENT behaviour of the schematic PDF prefetch (which requests are warmed, and their cache keys).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rosterToStudents } from "../../../../shared/rosters/rosterProcessing";
import { setStudentsForDay } from "../../../../lib/storage/storage";
import { prefetchSchematicPdfs } from "./printCachePrefetch";

const m = vi.hoisted(() => ({ ensure: vi.fn(), fetchPdf: vi.fn() }));
vi.mock("../../../../lib/cache/printPdfCache", () => ({ ensureCachedSchematicPdf: m.ensure }));
vi.mock("./printApi", () => ({ fetchSchematicPdf: m.fetchPdf }));

const rosters = [
    { code: "B-2", day: "Mo", serviceName: "Splash 2A", time: "09:30 - 10:00", location: "Pool", schedule: "8 weeks", instructor: "Blair", students: [{ name: "Sam Example", phone: "555-0101", level: "Splash 2A", instructor: "Blair" }] },
    { code: "A-1", day: "Mo", serviceName: "Splash 1", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "Alex", students: [{ name: "Avery Example", phone: "555-0102", level: "Splash 1", instructor: "Alex" }] },
];

beforeEach(() => {
    sessionStorage.clear();
    m.ensure.mockReset().mockImplementation(async (_s: string, _d: string, _k: string, generate: () => Promise<Blob>) => generate());
    m.fetchPdf.mockReset().mockResolvedValue(new Blob(["pdf"]));
    setStudentsForDay("Mo", rosterToStudents(rosters), "session-a");
});

describe("prefetchSchematicPdfs", () => {
    it("warms portrait then landscape, each as the plain schematic followed by one highlighted copy per instructor (A-Z), keyed by the exact payload JSON", async () => {
        await prefetchSchematicPdfs({ day: "Mo", sessionId: "session-a", session: null });
        const keys = m.ensure.mock.calls.map((call) => JSON.parse(call[2]));
        expect(keys.map((key) => [key.orientation, key.highlightInstructor, key.selectedInstructor])).toEqual([
            ["portrait", false, "none"], ["portrait", true, "Alex"], ["portrait", true, "Blair"],
            ["landscape", false, "none"], ["landscape", true, "Alex"], ["landscape", true, "Blair"],
        ]);
        expect(keys.every((key) => key.scalePercent === 100)).toBe(true);
        expect(m.ensure.mock.calls.every((call) => call[0] === "session-a" && call[1] === "Mo")).toBe(true);
        // The generator passed to the cache sends the very payload the key was built from.
        expect(m.fetchPdf.mock.calls.map((call) => JSON.stringify(call[0]))).toEqual(m.ensure.mock.calls.map((call) => call[2]));
    });

    it("does nothing without a day or a session id, and warms nothing when the day has no classes", async () => {
        await prefetchSchematicPdfs({ day: "", sessionId: "session-a", session: null });
        await prefetchSchematicPdfs({ day: "Mo", sessionId: "", session: null });
        await prefetchSchematicPdfs({ day: "Tu", sessionId: "session-a", session: null });
        expect(m.ensure).not.toHaveBeenCalled();
    });

    it("a failing generation rejects the whole prefetch", async () => {
        m.fetchPdf.mockRejectedValueOnce(new Error("renderer down"));
        await expect(prefetchSchematicPdfs({ day: "Mo", sessionId: "session-a", session: null })).rejects.toThrow("renderer down");
    });
});

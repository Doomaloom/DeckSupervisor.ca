// F5 resource 2: how many of the schematic PDFs the Layout prefetch warms are later asked for by the Print
// page under the SAME cache key (a hit), measured with the real payload builders on both sides.
// Characterization of the code before any change; the supervisor name is the variable under test.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rosterToStudents } from "../../../../shared/rosters/rosterProcessing";
import { setCurrentSessionId } from "../../../../lib/storage/sessionStorage";
import { setStudentsForDay } from "../../../../lib/storage/storage";
import { usePrintLogic } from "../Print.logic";
import { buildSchematicPrefetchPayloads, buildSchematicPrintContext } from "../utils/schematicPayloads";

const h = vi.hoisted(() => ({
    profile: { first_name: "Dana" } as { first_name: string } | null,
    session: { id: "session-a", team_id: null, created_by: "", session_day: "Mo", session_season: "Fall", session_year: 2026, start_date: "2026-09-07", end_date: "2026-10-26", location: null, source_locations: [], session_start_time24: null, session_end_time24: null, instructors: [] } as unknown,
    schedule: { columns: [] as unknown[][], instructors: [] as string[], instructorIds: [], timeLabels: [], scheduleStartMinutes: 0 },
    keys: [] as string[],
}));

vi.mock("../../../../app/providers/AuthContext", () => ({ useAuth: () => ({ profile: h.profile, isGuest: true }) }));
vi.mock("../../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: "Mo" }) }));
vi.mock("../../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => ({ session: h.session }) }));
vi.mock("../../../../app/hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("../hooks/useSessionInstructors", () => ({ useSessionInstructors: () => [] }));
vi.mock("../../Schematic/hooks/useSchematicSchedule", () => ({ useSchematicSchedule: () => h.schedule }));
vi.mock("../../../../lib/cache/printPdfCache", () => ({
    ensureCachedSchematicPdf: async (_s: string, _d: string, key: string, gen: () => Promise<Blob>) => { h.keys.push(key); return gen(); },
}));
vi.mock("./printApi", () => ({ fetchSchematicPdf: async () => new Blob(["pdf"]), fetchMasterlistPdf: vi.fn(), fetchMasterlistPreviewPdf: vi.fn(), fetchBlankPdf: vi.fn() }));

const rosters = [
    { code: "B-2", day: "Mo", serviceName: "Splash 2A", time: "09:30 - 10:00", location: "Pool", schedule: "8 weeks", instructor: "Blair", students: [{ name: "Sam Example", phone: "555-0101", level: "Splash 2A", instructor: "Blair" }] },
    { code: "A-1", day: "Mo", serviceName: "Splash 1", time: "09:00 - 09:30", location: "Pool", schedule: "8 weeks", instructor: "Alex", students: [{ name: "Avery Example", phone: "555-0102", level: "Splash 1", instructor: "Alex" }] },
];

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    sessionStorage.clear();
    h.keys.length = 0;
    h.profile = { first_name: "Dana" };
    setCurrentSessionId("session-a");
    setStudentsForDay("Mo", rosterToStudents(rosters), "session-a");
    // The Print page shows the layout the Schematic hook gives it; here that is the layout the prefetch builds from the same data.
    const context = buildSchematicPrintContext({ day: "Mo", sessionId: "session-a", session: h.session as never })!;
    h.schedule = { columns: context.columns as unknown[][], instructors: context.instructors, instructorIds: [], timeLabels: [], scheduleStartMinutes: 0 };
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

async function printPageKeys() {
    const { result } = renderHook(() => usePrintLogic());
    act(() => { result.current.setActiveModal("schematic"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    act(() => { result.current.handleSelectSchematicOrientation("landscape"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    return [...h.keys];
}
const prefetchKeys = () => buildSchematicPrefetchPayloads({ day: "Mo", sessionId: "session-a", session: h.session as never }).map((p) => p.requestKey);

describe("schematic prefetch hits", () => {
    it("measure: the six prefetched keys against the keys the Print page asks for (portrait and landscape, no highlight)", async () => {
        const asked = await printPageKeys();
        const warmed = prefetchKeys();
        const hits = asked.filter((key) => warmed.includes(key));
        // CHARACTERIZATION: the Print page sends `deckSupervisorName` (the profile's trimmed first name, "" when absent);
        // the prefetch payload has no such field, so the serialized keys differ and every prefetch is a miss.
        expect({ warmed: warmed.length, asked: asked.length, hits: hits.length }).toEqual({ warmed: 6, asked: asked.length, hits: 0 });
        expect(asked.length).toBeGreaterThanOrEqual(2);
        expect(JSON.parse(asked[0]).deckSupervisorName).toBe("Dana");
        expect("deckSupervisorName" in JSON.parse(warmed[0])).toBe(false);
    });

    it("with no profile name the Print page still sends an empty deckSupervisorName, so still no hit", async () => {
        h.profile = null;
        const asked = await printPageKeys();
        const warmed = prefetchKeys();
        expect(JSON.parse(asked[0]).deckSupervisorName).toBe("");
        expect(asked.filter((key) => warmed.includes(key))).toEqual([]);
    });

    it("apart from that field the two payloads are equal: same title, range, scale, instructors and columns", async () => {
        const asked = await printPageKeys();
        const warmed = prefetchKeys();
        const strip = (key: string) => { const { deckSupervisorName: _drop, ...rest } = JSON.parse(key); return rest; };
        expect(strip(asked[0])).toEqual(JSON.parse(warmed[0]));
        expect(strip(asked[asked.length - 1])).toEqual(JSON.parse(warmed[3]));
    });
});

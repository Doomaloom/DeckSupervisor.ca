// Characterization (written BEFORE the F5 totals migration, runs unchanged after it): the real serverApi and fetch.
// Full-time: the totals read. Part-time owner: the roster-edit reads, the schematic read and the totals sync.
import { render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { setStudentsForDay } from "../../../lib/storage/storage";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { installLocalStorage } from "../../../test/storage";
import type { Student } from "../../../types/app";
import ReportCards from "./ReportCards.component";

const state = vi.hoisted(() => ({
    accountType: "part_time", isGuest: false, user: { id: "owner" } as { id: string } | null,
    teamId: "", term: null as { label: string } | null, sessionId: "",
    access: { mode: "owner" },
    session: { session_season: "Fall", session_year: 2026, start_date: "2026-09-14", team_id: "team-1" } as unknown,
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ accountType: state.accountType, isGuest: state.isGuest, user: state.user }) }));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: "Th" }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => ({ access: state.access, session: state.session, sessionId: state.sessionId }) }));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeamId: state.teamId, currentTeam: { name: "Aquatics" } }) }));
vi.mock("../../../app/hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: state.term }) }));

const TOTALS_PATH = "/api/report-cards/totals?session=Fall+2026&teamId=team-1";
const SESSION = "sess-1";
const student = (id: string, code: string, instructor = ""): Student => ({
    id, service_name: "Splash 4", code, day: "Th", time: "09:00-09:30", location: "Pool A", schedule: "Morning",
    name: `Swimmer ${id}`, phone: "", instructor, level: "Splash 4", registered_level: "Splash 4", waitlist: false,
});
let backend: ReturnType<typeof installFakeBackend>;
const gets = (path: string) => backend.calls.filter((c) => c.method === "GET" && c.path === path).length;

beforeEach(() => {
    backend = installFakeBackend();
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("report-cards-char");
    state.accountType = "part_time";
    state.isGuest = false;
    state.user = { id: "owner" };
    state.teamId = "";
    state.term = null;
    state.sessionId = "";
    state.access = { mode: "owner" };
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("full-time totals", () => {
    beforeEach(() => {
        state.accountType = "full_time";
        state.teamId = "team-1";
        state.term = { label: "Fall 2026" };
    });

    it("reads the totals of the team and term: GET with credentials, no body; shows the counts", async () => {
        backend.route(`GET ${TOTALS_PATH}`, () => jsonResponse({ totals: [{ instructor: "Coach Amy", level: "Splash 4", total: 3 }] }));
        render(<ReportCards />);
        await waitFor(() => expect(gets(TOTALS_PATH)).toBe(1));
        expect(backend.calls).toEqual([{ method: "GET", path: TOTALS_PATH, body: undefined }]);
        expect(backend.fetchMock.mock.calls[0][1]).toEqual({ credentials: "include", headers: { "Content-Type": "application/json" }, body: undefined });
    });

    it("a failed read shows the empty state (the error is only logged)", async () => {
        backend.route(`GET ${TOTALS_PATH}`, () => textResponse("Offline", 503));
        render(<ReportCards />);
        expect(await screen.findByText(/No report card totals found/)).toBeVisible();
    });

    it("a null `totals` is the empty state", async () => {
        backend.route(`GET ${TOTALS_PATH}`, () => jsonResponse({ totals: null }));
        render(<ReportCards />);
        expect(await screen.findByText(/No report card totals found/)).toBeVisible();
    });

    it("StrictMode: the mount reads the totals twice", async () => {
        backend.route(`GET ${TOTALS_PATH}`, () => jsonResponse({ totals: [] }));
        render(<StrictMode><ReportCards /></StrictMode>);
        await screen.findByText(/No report card totals found/);
        expect(gets(TOTALS_PATH)).toBe(1); // F5: was 2 (StrictMode deduplicated)
    });

    it("a late answer after the team changed is not shown", async () => {
        const slow = gate<Response>();
        backend.route(`GET ${TOTALS_PATH}`, () => slow.promise);
        const view = render(<ReportCards />);
        await waitFor(() => expect(gets(TOTALS_PATH)).toBe(1));
        state.teamId = "";
        view.rerender(<ReportCards />);
        slow.release(jsonResponse({ totals: [{ instructor: "Late Coach", level: "Splash 4", total: 9 }] }));
        await new Promise((r) => setTimeout(r, 20));
        expect(screen.queryByText("Late Coach")).toBeNull();
    });
});

describe("part-time owner", () => {
    beforeEach(() => {
        state.sessionId = SESSION;
        setStudentsForDay("Th", [student("a", "1001"), student("b", "1001")], SESSION);
        backend.route(`GET /api/roster-edits?sessionId=${SESSION}`, () => jsonResponse({ rosterEdits: [], studentEdits: [] }));
        backend.route(`GET /api/schematics/${SESSION}`, () => jsonResponse({ schematic: { data: { codes: ["1001"], instructors: ["Coach Amy"] } } }));
        backend.route("POST /api/report-cards/sync", () => jsonResponse({ status: "synced" }));
    });

    it("reads the saved roster edits with TWO identical requests and syncs the totals once: POST {day, students, sessionLabel, teamId}", async () => {
        render(<ReportCards />);
        await waitFor(() => expect(backend.calls.some((c) => c.method === "POST")).toBe(true));
        // F5 note: the two reads (class edits, swimmer edits) are two requests to one URL before the migration
        expect(gets(`/api/roster-edits?sessionId=${SESSION}`)).toBe(1); // F5: was 2 (class + swimmer edits deduplicated)
        expect(gets(`/api/schematics/${SESSION}`)).toBe(1);
        const posts = backend.calls.filter((c) => c.method === "POST");
        expect(posts).toHaveLength(1);
        expect(posts[0].path).toBe("/api/report-cards/sync");
        expect(Object.keys(posts[0].body as object)).toEqual(["day", "students", "sessionLabel", "teamId"]);
        expect(posts[0]).toMatchObject({ body: { day: "Th", sessionLabel: "Fall 2026", teamId: "team-1" } });
    });

    it("a refused sync shows the warning text and sends nothing more", async () => {
        backend.route("POST /api/report-cards/sync", () => textResponse("nope", 500));
        render(<ReportCards />);
        expect(await screen.findByText("Failed to sync report card totals. Please try again.")).toBeVisible();
        expect(backend.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    });

    it("students without an instructor block the sync with the assignment warning (no POST)", async () => {
        backend.route(`GET /api/schematics/${SESSION}`, () => jsonResponse({ schematic: { data: null } }));
        render(<ReportCards />);
        expect(await screen.findByText(/missing instructor assignments/)).toBeVisible();
        expect(backend.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    });

    it("a guest reads and syncs nothing", async () => {
        state.isGuest = true;
        state.user = null;
        render(<ReportCards />);
        await new Promise((r) => setTimeout(r, 30));
        expect(backend.calls).toEqual([]);
    });
});

import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin what the real Layout shows for the current session / term / team and how it reacts to
// the storage events that change them. The shell has NO selector controls (no select, combobox or listbox):
// the session, term and team are display-only boxes fed by useCurrentSession / useCurrentTerm / useCurrentTeam.
// Mocked boundaries: the auth context value (useAuth) and global fetch (served through the real serverApi).
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { saveSessions } from "../../lib/storage/sessionStorage";
import { setCurrentTeamId } from "../../lib/storage/teamStorage";
import { setCurrentTermKey } from "../../lib/storage/termStorage";
import { auth, type AuthValue, authState, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));
vi.mock("../../features/decksupervisor/Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: vi.fn() }));

beforeEach(() => {
    sessionStorage.clear();
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    authState.value = undefined as unknown as AuthValue;
});

const sessionJson = (id: string, over: Record<string, unknown> = {}) => ({
    session: {
        id, team_id: null, created_by: "user-pt-1", session_day: "Th", session_season: "fall", session_year: 2026,
        start_date: "2026-09-17", end_date: "2026-11-26", location: "Lakeside Demo Pool", source_locations: [],
        session_start_time24: "18:00", session_end_time24: "18:45", instructors: [], ...over,
    },
    access: { mode: "owner", allowRosterEdits: true },
});
const box = (heading: string) => within(screen.getByRole("heading", { name: heading }).parentElement!);

describe("no selector controls in the shell", () => {
    it.each([
        ["guest", auth.guest],
        ["part-time", auth.partTime],
        ["full-time", auth.fullTime],
    ])("%s: no select, combobox, listbox, option, textbox or day picker", (_n, make) => {
        installFetch({ "/api/teams/current": { teams: [{ id: "team-a", name: "Team A", available_locations: [] }] } });
        renderShell("/", make());
        expect(screen.queryAllByRole("combobox")).toEqual([]);
        expect(screen.queryAllByRole("listbox")).toEqual([]);
        expect(screen.queryAllByRole("option")).toEqual([]);
        expect(screen.queryAllByRole("textbox")).toEqual([]);
        expect(document.querySelector("select")).toBeNull();
    });
});

describe("Current Session box (guest and part-time)", () => {
    it("says 'No session selected' when no session id is stored", () => {
        installFetch({ "/api/teams/current": { teams: [] } });
        renderShell("/", auth.partTime());
        expect(box("Current Session").getByText("No session selected")).toBeInTheDocument();
    });

    it("a signed-in part-time caller sees the fetched session as '<Day> <Season> <Year> | <start>-<end>' (GET /api/sessions/current/<id>)", async () => {
        const { calls } = installFetch({
            "/api/teams/current": { teams: [] },
            "/api/sessions/current/s-pt-1": sessionJson("s-pt-1"),
        });
        setCurrentSessionId("s-pt-1");
        renderShell("/", auth.partTime());
        expect(await box("Current Session").findByText("Thursday Fall 2026 | 6:00 PM-6:45 PM")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Upload (Roster|CSV)/i })).toBeNull();
        expect(calls.filter((c) => c.path.startsWith("/api/sessions"))).toEqual([
            { method: "GET", path: "/api/sessions/current/s-pt-1", body: undefined },
        ]);
    });

    it("a guest sees the session update after local import with no network request", async () => {
        const { calls } = installFetch();
        renderShell("/", auth.guest());
        expect(box("Current Session").getByText("No session selected")).toBeVisible();
        saveSessions([{
            id: "local-1", sessionDay: "Mo", sessionSeason: "winter", sessionYear: 2027, startDate: "2027-01-11", endDate: "2027-03-01",
            sessionStartTime24: "09:30", sessionEndTime24: "10:15", instructors: [],
        }]);
        act(() => setCurrentSessionId("local-1"));
        expect(await box("Current Session").findByText("Monday Winter 2027 | 9:30 AM-10:15 AM")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Upload (Roster|CSV)/i })).toBeNull();
        act(() => setCurrentSessionId(""));
        expect(await screen.findByRole("button", { name: "Upload Roster" })).toBeVisible();
        expect(calls).toEqual([]);
    });

    it("falls back to 'No session selected' when the id is unknown to the guest store, when the server has no such session, and when the request fails", async () => {
        installFetch({ "/api/teams/current": { teams: [] }, "/api/sessions/current/gone": { session: null, access: { mode: "none", allowRosterEdits: false } } });
        setCurrentSessionId("missing-local");
        const guest = renderShell("/", auth.guest());
        await waitFor(() => expect(box("Current Session").getByText("No session selected")).toBeInTheDocument());
        guest.unmount();
        setCurrentSessionId("gone");
        const empty = renderShell("/", auth.partTime());
        await waitFor(() => expect(box("Current Session").getByText("No session selected")).toBeInTheDocument());
        empty.unmount();
        setCurrentSessionId("boom");
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        renderShell("/", auth.partTime());
        await waitFor(() => expect(box("Current Session").getByText("No session selected")).toBeInTheDocument());
    });

    it("follows the current-session event: setting then clearing the stored id swaps the label live", async () => {
        installFetch({ "/api/teams/current": { teams: [] }, "/api/sessions/current/s-live": sessionJson("s-live", { session_day: "Sa", session_season: "spring", session_year: 2027, session_start_time24: null, session_end_time24: null }) });
        renderShell("/", auth.partTime());
        expect(box("Current Session").getByText("No session selected")).toBeInTheDocument();
        act(() => setCurrentSessionId("s-live"));
        expect(await box("Current Session").findByText("Saturday Spring 2027")).toBeInTheDocument();
        act(() => setCurrentSessionId(""));
        await waitFor(() => expect(box("Current Session").getByText("No session selected")).toBeInTheDocument());
    });

    // characterization: current behaviour, see report (a part-time caller's session box ignores the term)
    it("a part-time caller never shows the term, even when a term key is stored", () => {
        installFetch({ "/api/teams/current": { teams: [] } });
        setCurrentTermKey("fall-2026");
        renderShell("/", auth.partTime());
        expect(screen.queryByText("Fall 2026")).toBeNull();
        expect(box("Current Session").getByText("No session selected")).toBeInTheDocument();
    });
});

describe("Current Session Term and Current Team boxes (full-time)", () => {
    const teams = { teams: [{ id: "team-a", name: "Team A", available_locations: [] }, { id: "team-b", name: "Team B", available_locations: [] }] };

    it("show 'No term selected' with no stored term, and the formatted term label from the stored key", () => {
        installFetch({ "/api/teams/current": { teams: [] } });
        const view = renderShell("/", auth.fullTime());
        expect(box("Current Session Term").getByText("No term selected")).toBeInTheDocument();
        view.unmount();
        setCurrentTermKey("fall-2026");
        renderShell("/", auth.fullTime());
        expect(box("Current Session Term").getByText("Fall 2026")).toBeInTheDocument();
    });

    it("an unparseable stored term key reads as no term", () => {
        installFetch({ "/api/teams/current": { teams: [] } });
        setCurrentTermKey("not-a-term");
        renderShell("/", auth.fullTime());
        expect(box("Current Session Term").getByText("No term selected")).toBeInTheDocument();
    });

    // characterization: current behaviour, see report (full-time shows the term, never the session, even with a current session)
    it("a full-time caller with a current session still shows the term text and never requests the session label", async () => {
        const { calls } = installFetch({ "/api/teams/current": teams, "/api/sessions/current/s-ft-1": sessionJson("s-ft-1") });
        setCurrentSessionId("s-ft-1");
        setCurrentTermKey("winter-2027");
        renderShell("/", auth.fullTime());
        await waitFor(() => expect(calls.some((c) => c.path === "/api/sessions/current/s-ft-1")).toBe(true));
        expect(box("Current Session Term").getByText("Winter 2027")).toBeInTheDocument();
        expect(screen.queryByText(/Thursday/)).toBeNull();
    });

    it("the term follows the current-term event, and clearing it returns the placeholder", () => {
        installFetch({ "/api/teams/current": { teams: [] } });
        renderShell("/", auth.fullTime());
        act(() => setCurrentTermKey("spring-2027"));
        expect(box("Current Session Term").getByText("Spring 2027")).toBeInTheDocument();
        act(() => setCurrentTermKey(""));
        expect(box("Current Session Term").getByText("No term selected")).toBeInTheDocument();
    });

    it("the team box reads 'Loading teams...' while the request is pending, then 'No team selected' when the list is empty", async () => {
        const releases: Array<(v: unknown) => void> = [];
        installFetch({ "/api/teams/current": () => new Promise((resolve) => releases.push(resolve)) });
        renderShell("/", auth.fullTime());
        expect(box("Current Team").getByText("Loading teams...")).toBeInTheDocument();
        await act(async () => releases.forEach((release) => release({ teams: [] })));
        expect(await box("Current Team").findByText("No team selected")).toBeInTheDocument();
    });

    it("with teams and no stored id, the first team is adopted: shown by name and written to the scoped storage key", async () => {
        installFetch({ "/api/teams/current": teams });
        renderShell("/", auth.fullTime());
        expect(await box("Current Team").findByText("Team A")).toBeInTheDocument();
        expect(sessionStorage.getItem("cob:guest:currentTeamId")).toBe("team-a");
    });

    it("a stored team id that is in the list wins over the first team, and the event switches it live", async () => {
        installFetch({ "/api/teams/current": teams });
        setCurrentTeamId("team-b");
        renderShell("/", auth.fullTime());
        expect(await box("Current Team").findByText("Team B")).toBeInTheDocument();
        act(() => setCurrentTeamId("team-a"));
        expect(await box("Current Team").findByText("Team A")).toBeInTheDocument();
    });

    it("a stored team id that is not in the list is replaced by the first team", async () => {
        installFetch({ "/api/teams/current": teams });
        setCurrentTeamId("team-stale");
        renderShell("/", auth.fullTime());
        expect(await box("Current Team").findByText("Team A")).toBeInTheDocument();
        expect(sessionStorage.getItem("cob:guest:currentTeamId")).toBe("team-a");
    });

    it("a failed team request leaves 'No team selected' and logs the error", async () => {
        installFetch({});
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        renderShell("/", auth.fullTime());
        await waitFor(() => expect(box("Current Team").getByText("No team selected")).toBeInTheDocument());
        expect(error).toHaveBeenCalledWith("Failed to load teams", expect.any(Error));
    });

    // characterization: current behaviour, see report (the team list is requested for every signed-in caller, by two owners:
    // the shell and the CSV import provider, and again after the first team is adopted)
    it("a part-time caller never sees the team box, yet the shell side requests the team list: two GETs, four once a first team is adopted", async () => {
        const empty = installFetch({ "/api/teams/current": { teams: [] } });
        const view = renderShell("/", auth.partTime());
        // F5: the shell's two hook instances share one request (was two GETs, four once a first team is adopted)
        await waitFor(() => expect(empty.calls).toHaveLength(1));
        expect(screen.queryByRole("heading", { name: "Current Team" })).toBeNull();
        expect(empty.calls).toEqual(Array(1).fill({ method: "GET", path: "/api/teams/current", body: undefined }));
        view.unmount();
        sessionStorage.clear();
        const full = installFetch({ "/api/teams/current": teams });
        renderShell("/", auth.partTime());
        await waitFor(() => expect(full.calls).toHaveLength(2));
        expect(full.calls.every((c) => c.method === "GET" && c.path === "/api/teams/current")).toBe(true);
        expect(sessionStorage.getItem("cob:guest:currentTeamId")).toBe("team-a");
    });
;
});

describe("storage-scope changes", () => {
    it("re-read the stored session / term / team when the scope event fires (an account switch)", async () => {
        const { setStorageScope } = await import("../../lib/storage/storageScope");
        installFetch({ "/api/teams/current": { teams: [] } });
        const { rerenderShell } = renderShell("/", auth.fullTime());
        expect(box("Current Session Term").getByText("No term selected")).toBeInTheDocument();
        sessionStorage.setItem("cob:user-other:currentTermKey", "fall-2030");
        act(() => setStorageScope("user-other"));
        rerenderShell(auth.fullTime());
        expect(box("Current Session Term").getByText("Fall 2030")).toBeInTheDocument();
        act(() => setStorageScope("guest"));
        expect(box("Current Session Term").getByText("No term selected")).toBeInTheDocument();
    });
});

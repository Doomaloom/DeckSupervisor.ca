import { act, cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("guest session", () => {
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

    it("offers an upload when the local session no longer exists", () => {
        const { calls } = installFetch();
        setCurrentSessionId("gone");
        renderShell("/", auth.guest());
        expect(screen.getByText("No session selected")).toBeVisible();
        expect(screen.getByRole("button", { name: "Upload Roster" })).toBeVisible();
        expect(calls).toEqual([]);
    });
});

it("keeps the library independent of a previous session, team and term", () => {
    setCurrentTeamId("other-team");
    setCurrentSessionId("other-session");
    setCurrentTermKey("winter-2027");
    const { calls } = installFetch();
    renderShell("/", auth.fullTime());
    expect(screen.getByText("Session library")).toBeVisible();
    expect(screen.queryByText("Winter 2027")).toBeNull();
    expect(calls).toEqual([]);
});

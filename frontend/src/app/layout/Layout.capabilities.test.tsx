import { act, fireEvent, cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { setSelectedDay, setStudentsForDay } from "../../lib/storage/storage";
import type { Student } from "../../types/app";
import { auth, type AuthValue, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";
import type { AccountCapabilities } from "../../lib/serverApi";

vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));
vi.mock("../../features/decksupervisor/Print/services/printCachePrefetch", () => ({
    prefetchSchematicPdfs: vi.fn(),
}));

beforeEach(() => {
    sessionStorage.clear();
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

function expectSidebarTheme() {
    const sidebar = within(screen.getByRole("complementary"));
    const brand = sidebar.getByRole("link", { name: "DeckSupervisor.ca" });
    const toggle = screen.getByRole("button", { name: "Night swim" });
    expect(toggle.parentElement).toBe(brand.parentElement);
    expect(screen.queryByRole("link", { name: "Change session" })).toBeNull();
}

describe("Layout with v2 capabilities", () => {
    it("does not call legacy /api/sessions/current or resolveCustomRosters when capabilities are present", async () => {
        const { calls } = installFetch({
            "/api/teams/current": { teams: [] },
        });
        setCurrentSessionId("legacy-session-id");
        setSelectedDay("Mo");
        setStudentsForDay(
            "Mo",
            [{ id: "s1", code: "C1", day: "Mo", name: "Swimmer", level: "1" } as Student],
            "legacy-session-id",
        );

        renderShell("/", {
            ...auth.unresolved(),
            accountType: null,
            capabilities: {
                accountId: "user-new-1",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: false,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
        } as AuthValue & { capabilities: AccountCapabilities });

        expect(screen.queryByRole("link", { name: "Instructor View" })).toBeNull();
        expectSidebarTheme();
        const navLinks = within(screen.getByRole("navigation")).getAllByRole("link");
        expect(navLinks.map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([
            ["Home", "/"],
            ["Past sessions", "/?past=1"],
            ["Watch tutorials", "/?tutorials=1"],
            ["Activity Library", "/instructor/activity-library"],
            ["Coverage", "/coverage"],
            ["Teams", "/team"],
            ["Account", "/account"],
        ]);
        expect(calls.some((c) => c.path.includes("/api/sessions/current/"))).toBe(false);
        expect(calls.some((c) => c.path.includes("/api/custom-rosters"))).toBe(false);
        expect(calls.some((c) => c.path.includes("/api/schematics"))).toBe(false);
    });

    it("shows staff tools on Home without session-only tools", () => {
        installFetch({ "/api/teams/current": { teams: [] } });
        renderShell("/", {
            ...auth.unresolved(),
            accountType: null,
            capabilities: {
                accountId: "user-new-1",
                emailConfirmed: true,
                roles: [{ role: "programmer", programId: SWIMMING, scopes: [{ centreId: "c-1" }] }],
                designations: [],
                staffLinked: false,
            },
            workflowCapabilities: { instructor: false, supervisor: true },
        } as AuthValue & { capabilities: AccountCapabilities });


        expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
        expect(screen.queryByRole("link", { name: "Manage Session" })).toBeNull();
        expect(screen.getByRole("link", { name: "Staff" })).toHaveAttribute("href", "/staff");
        expect(screen.queryByRole("link", { name: "Instructor" })).toBeNull();
    });
});

const dualRole = {
    ...auth.unresolved(),
    capabilities: { accountId: "user-new-1", emailConfirmed: true, roles: [], designations: [], staffLinked: false },
    workflowCapabilities: { supervisor: true, instructor: true },
};

it("keeps New Session selected when a supervisor starts creation with a previous session selected", async () => {
    installFetch({ "/api/sessions/mine": { sessions: [{ id: "a", weekday: 1, access: "responsible" }] } });
    setCurrentSessionId("a");
    renderShell("/", dualRole);
    const create = screen.getByRole("link", { name: "New Session" });
    expect(create).toHaveAttribute("href", "/manage-sessions?new=1");
    await act(async () => { fireEvent.click(create); });
    expect(screen.getByRole("link", { name: "New Session" })).toHaveAttribute("aria-current", "page");
});

it("shows supervisor tools only for a confirmed creator's own session", async () => {
    installFetch({ "/api/sessions/mine": { sessions: [
        { id: "created", weekday: 1, access: "responsible" },
        { id: "linked", weekday: 1, access: "linked" },
    ] } });
    setCurrentSessionId("created");
    renderShell("/device-exports", { ...dualRole, workflowCapabilities: { instructor: true, supervisor: false } });
    expect(await screen.findByRole("link", { name: "Manage Session" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Full Timer Tools" })).toBeNull();
    act(() => setCurrentSessionId("linked"));
    expect(screen.getByRole("link", { name: "My Classes" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Manage Session" })).toBeNull();
});

it("changes groups with the selected role and keeps Home available", async () => {
    installFetch({ "/api/sessions/mine": { sessions: [
        { id: "a", weekday: 1, access: "responsible" },
        { id: "b", weekday: 2, access: "linked" },
    ] } });
    setCurrentSessionId("a");
    renderShell("/device-exports", dualRole);
    expect(await screen.findByRole("link", { name: "Rosters" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Upload (Roster|CSV)/i })).toBeNull();
    expect(screen.getByRole("link", { name: "Device Exports" })).toHaveAttribute("aria-current", "page");
    act(() => setCurrentSessionId("b"));
    expect(screen.queryByRole("button", { name: /Upload (Roster|CSV)/i })).toBeNull();
    expect(screen.getByRole("link", { name: "My Classes" })).toHaveAttribute("href", "/instructor/my-classes?session=b");
    expect(screen.queryByRole("link", { name: "Rosters" })).toBeNull();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Print" })).toHaveAttribute("href", "/instructor/print?session=b");
});

it("replaces navigation with the reachable setup task list", () => {
    installFetch();
    renderShell("/setup", dualRole);
    expect(screen.queryByRole("navigation")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open setup tasks" }));
    expectSidebarTheme();
    expect(document.getElementById("setup-sidebar")).toBeVisible();
    expect(screen.getByRole("complementary")).not.toHaveClass("max-md:hidden");
});

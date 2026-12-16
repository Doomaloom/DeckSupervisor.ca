import { cleanup, screen, within } from "@testing-library/react";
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

        expect(screen.getAllByText("Instructor").length).toBeGreaterThanOrEqual(2);
        const navLinks = within(screen.getByRole("navigation")).getAllByRole("link");
        expect(navLinks.map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([
            ["Dashboard", "/"],
            ["Instructor", "/instructor"],
            ["Coverage", "/coverage"],
            ["Teams", "/team"],
            ["Account", "/account"],
        ]);
        expect(calls.some((c) => c.path.includes("/api/sessions/current/"))).toBe(false);
        expect(calls.some((c) => c.path.includes("/api/custom-rosters"))).toBe(false);
        expect(calls.some((c) => c.path.includes("/api/schematics"))).toBe(false);
    });

    it("shows Supervisor and Staff nav items for Swimming programmer", () => {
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

        expect(screen.getByText("Staff management")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/");
        expect(screen.getByRole("link", { name: "Manage Session" })).toHaveAttribute("href", "/manage-sessions");
        expect(screen.getByRole("link", { name: "Staff" })).toHaveAttribute("href", "/staff");
        expect(screen.queryByRole("link", { name: "Instructor" })).toBeNull();
    });
});

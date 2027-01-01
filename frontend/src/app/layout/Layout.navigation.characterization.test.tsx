import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));
vi.mock("../../features/decksupervisor/Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: vi.fn() }));

beforeEach(() => {
    sessionStorage.clear();
    installFetch({ "/api/teams/current": { teams: [] } });
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const navLinks = () => within(screen.getByRole("navigation")).getAllByRole("link");
const inventory = () => navLinks().map(a => [a.getAttribute("aria-label"), a.getAttribute("href")]);
const order = (nav: HTMLElement) => Array.from(nav.querySelectorAll("a, h2"), node => node.getAttribute("aria-label") ?? node.textContent);
const mobileSubtitle = () => document.querySelector("[data-component=layout-mobile-header] p")?.textContent;

describe("navigation by role", () => {
    it("groups local tools for guests and highlights the selected page in the mobile drawer", async () => {
        renderShell("/?past=1", auth.guest());
        expect(inventory()).toEqual([
            ["Home", "/"], ["Manage Session", "/manage-sessions"], ["Schematic", "/schematic"],
            ["Session Planning", "/session-planning"], ["Rosters", "/rosters"], ["Report Cards", "/report-cards"],
            ["Notes", "/staff-notes"], ["Print", "/print"], ["Device Exports", "/device-exports"], ["Sign In", "/sign-in"],
        ]);
        expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
        expect(screen.getByRole("heading", { name: "On deck" })).toBeVisible();
        expect(screen.getByRole("complementary")).toContainElement(screen.getByRole("button", { name: "Night swim" }));
        expect(screen.queryByRole("button", { name: /lock workspace|unlock/i })).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
        expect(document.querySelector("main")).toHaveAttribute("inert");
        await userEvent.click(screen.getByRole("link", { name: "Rosters" }));
        expect(document.querySelector("main")).not.toHaveAttribute("inert");
        expect(screen.getByRole("link", { name: "Rosters" })).toHaveAttribute("aria-current", "page");
        expect(mobileSubtitle()).toBe("Guest • Rosters");
    });

    it("uses the same expanded supervisor sections on desktop and in the drawer", async () => {
        setCurrentSessionId("own");
        installFetch({ "/api/sessions/mine": { sessions: [
            { id: "own", centre_name: "Maple", weekday: 1, season: "Winter", year: 2099,
                start_time: "10:00", end_time: "11:00", access: "responsible" },
        ] } });
        renderShell("/rosters", auth.fullTime());
        const nav = await screen.findByRole("navigation", { name: "Supervisor navigation" });
        const expected = [
            "Home", "Session", "Manage Session", "Schematic", "Rosters", "Print",
            "On deck", "Device Exports", "Attendance and Results", "Report Cards", "Notes",
            "Staff", "Coverage", "Teams", "Instructor Requests", "Staff",
            "Other Tools", "Session Planning", "Full Timer Tools", "Account",
        ];
        expect(order(nav)).toEqual(expected);
        await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
        expect(order(nav)).toEqual(expected);
    });

    it("keeps Full Timer Tools with Staff for oversight and omits Session Planning", async () => {
        setCurrentSessionId("managed");
        installFetch({ "/api/sessions/mine": { sessions: [
            { id: "managed", weekday: 1, access: "oversight" },
        ] } });
        renderShell("/staff-notes", auth.fullTime());
        const nav = await screen.findByRole("navigation", { name: "Oversight navigation" });
        expect(order(nav)).toEqual([
            "Home", "Session", "Manage Session", "Session reports",
            "Session review", "Schematics", "Rosters", "Report Cards", "Instructor Requests",
            "Staff", "Coverage", "Teams", "Staff", "Full Timer Tools", "Account",
        ]);
    });

    it("shows an instructor their library and account without staff controls", () => {
        renderShell("/", auth.partTime());
        expect(inventory()).toEqual([
            ["Home", "/"], ["Past sessions", "/?past=1"], ["Watch tutorials", "/?tutorials=1"],
            ["Activity Library", "/instructor/activity-library"], ["Coverage", "/coverage"],
            ["Teams", "/team"], ["Account", "/account"],
        ]);
        expect(screen.getByRole("link", { name: "Account" })).toHaveTextContent("Pat Parttime");
    });

    it("shows programme tools without a session creation link to a swimming programmer", () => {
        renderShell("/", auth.fullTime());
        expect(inventory()).toEqual([
            ["Home", "/"], ["Schematics", "/full-time/schematics"], ["Rosters", "/full-time/rosters"],
            ["Report Cards", "/full-time/report-cards"], ["Instructor Requests", "/requests"], ["Past sessions", "/?past=1"],
            ["Watch tutorials", "/?tutorials=1"], ["Coverage", "/coverage"], ["Teams", "/team"],
            ["Staff", "/staff"], ["Full Timer Tools", "/full-timer-tools"],
            ["Account", "/account"],
        ]);
    });

    it("keeps private controls and page contents hidden while the account is unresolved", () => {
        const { calls } = installFetch();
        const view = renderShell("/requests", auth.unresolved());
        expect(screen.queryByText("page body")).toBeNull();
        expect(screen.queryByRole("navigation")).toBeNull();
        expect(calls).toEqual([]);
        view.rerenderShell(auth.fullTime());
        expect(screen.getByText("page body")).toBeVisible();
    });

    it.each([auth.guest, auth.partTime, auth.fullTime])("uses one named navigation with visible labels and decorative icons", make => {
        renderShell("/", make());
        expect(screen.getByRole("navigation")).toHaveAccessibleName();
        for (const link of navLinks()) {
            const label = link.getAttribute("aria-label");
            expect(label).toBeTruthy();
            expect(link.textContent).toContain(label);
            expect(link.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
        }
        expect(screen.getByRole("main")).toHaveTextContent("page body");
        expect(screen.getAllByRole("complementary")).toHaveLength(1);
    });

    it("opens the local CSV chooser exactly once from the guest navigation", async () => {
        const choose = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
        renderShell("/", auth.guest());
        await userEvent.click(screen.getByRole("button", { name: "Upload Roster" }));
        expect(choose).toHaveBeenCalledTimes(1);
        choose.mockRestore();
    });

    it("signs out once and follows the sign-in link", async () => {
        const account = auth.fullTime();
        renderShell("/", account);
        await userEvent.click(screen.getByRole("button", { name: "Logout" }));
        expect(account.signOut).toHaveBeenCalledOnce();
        expect(screen.getByTestId("location")).toHaveTextContent("/sign-in");
    });

    it.each([auth.fullTime, auth.partTime])("updates the current link after navigating to a query on Home", async make => {
        renderShell("/", make());
        for (const link of navLinks()) {
            const path = link.getAttribute("href");
            if (!path?.startsWith("/?")) continue;
            await userEvent.click(link);
            expect(navLinks().filter(a => a.getAttribute("aria-current") === "page")).toEqual([link]);
            expect(screen.getByTestId("location").textContent).toBe(path);
        }
    });
});

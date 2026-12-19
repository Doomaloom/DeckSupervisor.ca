import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin the CURRENT visible navigation of the real Layout (app/layout/Layout.tsx) per caller:
// nav entries (label, href, order, icon), what is hidden per account type, active state per route, the account block,
// the supervisor->instructor switch, sign in / sign out, Upload Roster and the landmarks.
// Mocked boundaries: the auth context value (useAuth) and global fetch. Everything else is real.
import { ALL_ROUTE_PATHS, auth, type AuthValue, authState, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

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

const STANDARD: Array<[string, string]> = [
    ["Home", "/"],
    ["Manage Session", "/manage-sessions"],
    ["Schematic", "/schematic"],
    ["Device Exports", "/device-exports"],
    ["Attendance and Results", "/results"],
    ["Rosters", "/rosters"],
    ["Print", "/print"],
    ["Session Planning", "/session-planning"],
    ["Report Cards", "/report-cards"],
    ["Notes", "/staff-notes"],
    ["Account", "/account"],
];
const FULL_TIME: Array<[string, string]> = [
    ["Home", "/"],
    ["Requests", "/requests"],
    ["Schematic", "/schematic"],
    ["Device Exports", "/device-exports"],
    ["Attendance and Results", "/results"],
    ["Rosters", "/rosters"],
    ["Session Planning", "/session-planning"],
    ["Report Cards", "/report-cards"],
    ["Notes", "/staff-notes"],
    ["Full Timer Tools", "/full-timer-tools"],
    ["Team", "/team"],
    ["Account", "/account"],
];

const navLinks = () => within(screen.getByRole("navigation")).getAllByRole("link");
const inventory = () => navLinks().map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")]);
const activeLabels = () => navLinks().filter((a) => a.classList.contains("bg-accent")).map((a) => a.getAttribute("aria-label"));
const sidebarSubtitle = () => document.querySelector("#layout-sidebar > div:first-child > p")?.textContent;
const mobileSubtitle = () => document.querySelector("[data-component=layout-mobile-header] p")?.textContent;

describe("navigation inventory per caller", () => {
    const standardCallers: Array<[string, () => AuthValue]> = [
        ["a signed-in caller whose profile is unresolved", auth.unresolved],
        ["a part-time account", auth.partTime],
        ["a part-time account that still has to complete its profile", auth.needsProfile],
    ];
    it.each(standardCallers)("shows the 11-entry standard list, in this order, to %s", (_name, make) => {
        renderShell("/", make());
        expect(inventory()).toEqual(STANDARD);
    });

    it("shows the 12-entry full-time list, in this order, to a full-time account", () => {
        renderShell("/", auth.fullTime());
        expect(inventory()).toEqual(FULL_TIME);
    });

    // characterization: current behaviour, see report
    it("hides (never disables) the entries a caller does not get: standard callers have no Requests, Full Timer Tools or Team; full-time has no Manage Session or Print", () => {
        const { rerenderShell } = renderShell("/", auth.partTime());
        for (const hidden of ["Requests", "Full Timer Tools", "Team"]) {
            expect(screen.queryByRole("link", { name: hidden })).toBeNull();
        }
        navLinks().forEach((a) => expect(a).not.toHaveAttribute("aria-disabled"));
        rerenderShell(auth.fullTime());
        for (const hidden of ["Manage Session", "Print"]) {
            expect(screen.queryByRole("link", { name: hidden })).toBeNull();
        }
        navLinks().forEach((a) => expect(a).not.toHaveAttribute("aria-disabled"));
    });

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

    // characterization: current behaviour, see report
    it("the shell does not consult the instructor capability: with workflowCapabilities all false the list is unchanged", () => {
        const noCaps = { ...auth.partTime(), workflowCapabilities: { instructor: false, supervisor: false } };
        renderShell("/", noCaps);
        expect(inventory()).toEqual(STANDARD);
        expect(screen.getByRole("link", { name: "Instructor View" })).toHaveAttribute("href", "/instructor");
    });

    it("every nav entry carries exactly one decorative icon and its visible text equals its accessible name", () => {
        renderShell("/", auth.fullTime());
        for (const a of navLinks()) {
            expect(a.querySelectorAll("svg")).toHaveLength(1);
            expect(a.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
            expect(a.textContent).toBe(a.getAttribute("aria-label"));
        }
    });

    // characterization: current behaviour, see report
    it("two entries share the same icon component (Schematic and Attendance and Results), checked by identical svg markup", () => {
        renderShell("/", auth.partTime());
        const svgOf = (name: string) => screen.getByRole("link", { name }).querySelector("svg")?.innerHTML;
        expect(svgOf("Schematic")).toBe(svgOf("Attendance and Results"));
        expect(svgOf("Home")).not.toBe(svgOf("Schematic"));
    });
});

describe("headings and sections in the expanded sidebar", () => {
    it("lists the section headings of a part-time caller: h1 brand, Current Session, Account", () => {
        renderShell("/", auth.partTime());
        expect(screen.getAllByRole("heading").map((h) => [h.tagName, h.textContent])).toEqual([
            ["H1", "DeckSupervisor.ca"],
            ["H3", "Current Session"],
            ["H3", "Account"],
        ]);
    });
    it("a full-time caller gets Current Session Term and Current Team headings instead", () => {
        renderShell("/", auth.fullTime());
        expect(screen.getAllByRole("heading").map((h) => [h.tagName, h.textContent])).toEqual([
            ["H1", "DeckSupervisor.ca"],
            ["H3", "Current Session Term"],
            ["H3", "Current Team"],
            ["H3", "Account"],
        ]);
    });
    it("the brand link goes to / and the desktop header link and the mobile header link both read DeckSupervisor.ca", () => {
        renderShell("/account", auth.partTime());
        const brandLinks = screen.getAllByRole("link", { name: "DeckSupervisor.ca" });
        expect(brandLinks.map((a) => a.getAttribute("href"))).toEqual(["/", "/"]);
    });
});

describe("account block and the supervisor / instructor switch", () => {
    it("guest: Guest label, a Sign In link to /sign-in and no instructor link or logout", () => {
        renderShell("/", auth.guest());
        expect(screen.getByText("Guest")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Sign In" })).toHaveAttribute("href", "/sign-in");
        expect(screen.queryByRole("link", { name: "Instructor View" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Logout" })).toBeNull();
    });
    it("loading (no user yet) renders exactly like a guest", () => {
        renderShell("/", auth.loading());
        expect(screen.getByRole("link", { name: "Sign In" })).toBeInTheDocument();
        expect(screen.getByText("Guest")).toBeInTheDocument();
    });
    it("part-time: profile name, Part-time label, Instructor View link to /instructor, Logout button, no Sign In", () => {
        renderShell("/", auth.partTime());
        expect(screen.getByText("Pat Parttime")).toBeInTheDocument();
        expect(screen.getByText("Part-time")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Instructor View" })).toHaveAttribute("href", "/instructor");
        expect(screen.getByRole("button", { name: "Logout" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /lock workspace|unlock/i })).toBeNull();
        expect(screen.queryByRole("link", { name: "Sign In" })).toBeNull();
    });
    it("full-time: profile name and the Full-time label with the same instructor switch", () => {
        renderShell("/", auth.fullTime());
        expect(screen.getByText("Fran Fulltime")).toBeInTheDocument();
        expect(screen.getByText("Full-time")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Instructor View" })).toHaveAttribute("href", "/instructor");
    });
    it("signed in with an unresolved profile: the user's email as the name and the Part-time label", () => {
        renderShell("/", auth.unresolved());
        expect(screen.getByText("new.user@example.test")).toBeInTheDocument();
        // characterization: current behaviour, see report
        expect(screen.getByText("Part-time")).toBeInTheDocument();
    });
    it("a profile with a first name but empty last name shows the trimmed first name only; with no first name it falls back to the profile email", () => {
        const base = auth.partTime();
        const { rerenderShell } = renderShell("/", { ...base, profile: { ...base.profile!, first_name: "Pat", last_name: "" } });
        expect(screen.getByText("Pat", { selector: "p.font-semibold" })).toBeInTheDocument();
        rerenderShell({ ...base, profile: { ...base.profile!, first_name: "", last_name: "Parttime" } });
        expect(screen.getByText("pat.part@example.test", { selector: "p.font-semibold" })).toBeInTheDocument();
    });
    it("Logout calls signOut once then navigates to /sign-in", async () => {
        const value = auth.partTime();
        renderShell("/rosters", value);
        await userEvent.click(screen.getByRole("button", { name: "Logout" }));
        expect(value.signOut).toHaveBeenCalledTimes(1);
        expect(await screen.findByTestId("location")).toHaveTextContent("/sign-in");
    });
    it("Instructor View is a plain link: following it changes the location to /instructor", async () => {
        renderShell("/rosters", auth.partTime());
        await userEvent.click(screen.getByRole("link", { name: "Instructor View" }));
        expect(screen.getByTestId("location")).toHaveTextContent("/instructor");
    });
    it("Sign In follows to /sign-in", async () => {
        renderShell("/", auth.guest());
        await userEvent.click(screen.getByRole("link", { name: "Sign In" }));
        expect(screen.getByTestId("location")).toHaveTextContent("/sign-in");
    });
});

describe("Upload Roster", () => {
    it("opens the hidden .csv file chooser (one click on the input) for a guest and a part-time account", async () => {
        const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
        const { rerenderShell } = renderShell("/", auth.guest());
        const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
        expect(input).toHaveAttribute("accept", ".csv");
        await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
        await userEvent.click(screen.getByRole("button", { name: "Upload Roster" }));
        expect(document.querySelector("main")).not.toHaveAttribute("inert");
        expect(click).toHaveBeenCalledTimes(1);
        rerenderShell(auth.partTime());
        await userEvent.click(screen.getByRole("button", { name: "Upload Roster" }));
        expect(click).toHaveBeenCalledTimes(2);
        click.mockRestore();
    });
    it("a full-time account without a current team gets an error notice instead of the file chooser", async () => {
        const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
        renderShell("/", auth.fullTime());
        await userEvent.click(screen.getByRole("button", { name: "Upload Roster" }));
        expect(click).not.toHaveBeenCalled();
        expect(await screen.findByRole("alert")).toHaveTextContent("Select a team before uploading a roster CSV.");
        click.mockRestore();
    });
});

describe("active state: only a class distinguishes the current entry", () => {
    // characterization: current behaviour, see report (no aria-current is ever set; the active entry carries class bg-accent)
    it("no nav link has aria-current on any route", () => {
        for (const path of ALL_ROUTE_PATHS) {
            const { unmount } = renderShell(path, auth.fullTime());
            navLinks().forEach((a) => expect(a).not.toHaveAttribute("aria-current"));
            unmount();
        }
    });

    // [path, active label, desktop subtitle, mobile subtitle name, document.title]
    const standardRows: Array<[string, string | null, string, string, string]> = [
        ["/", "Home", "Home", "Home", "Home | DeckSupervisor.ca"],
        ["/requests", null, "Requests", "Requests", "Requests | DeckSupervisor.ca"],
        ["/manage-sessions", "Manage Session", "Manage Sessions", "Manage Session", "Manage Sessions | DeckSupervisor.ca"],
        ["/results", "Attendance and Results", "Attendance and Results", "Attendance and Results", "Attendance and Results | DeckSupervisor.ca"],
        ["/device-exports", "Device Exports", "Device Exports", "Device Exports", "Device Exports | DeckSupervisor.ca"],
        ["/rosters", "Rosters", "Class Rosters", "Rosters", "Class Rosters | DeckSupervisor.ca"],
        ["/schematic", "Schematic", "Class Schedule", "Schematic", "Class Schedule | DeckSupervisor.ca"],
        ["/print", "Print", "Print", "Print", "Print | DeckSupervisor.ca"],
        ["/session-planning", "Session Planning", "Session Planning", "Session Planning", "Session Planning | DeckSupervisor.ca"],
        ["/report-cards", "Report Cards", "Report Cards", "Report Cards", "Report Cards | DeckSupervisor.ca"],
        ["/staff-notes", "Notes", "Notes", "Notes", "Notes | DeckSupervisor.ca"],
        ["/full-timer-tools", null, "Full Timer Tools", "Full Timer Tools", "Full Timer Tools | DeckSupervisor.ca"],
        ["/account", "Account", "DeckSupervisor.ca", "Account", "DeckSupervisor.ca"],
        ["/team", null, "DeckSupervisor.ca", "Team", "DeckSupervisor.ca"],
        ["/sign-in", null, "DeckSupervisor.ca", "Sign in", "DeckSupervisor.ca"],
        ["/forgot-password", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/reset-password", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/instructor", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/instructor/my-classes", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/instructor/activity-library", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/instructor/lesson-plans", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/instructor/attendance", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
        ["/instructor/print", null, "DeckSupervisor.ca", "Page", "DeckSupervisor.ca"],
    ];
    it("covers exactly the 23 route paths of routes.tsx", () => {
        expect(standardRows.map((r) => r[0])).toEqual([...ALL_ROUTE_PATHS]);
        expect(standardRows).toHaveLength(23);
    });
    it.each(standardRows)("standard list at %s: active=%s, sidebar subtitle=%s, mobile name=%s, title=%s", (path, active, sub, mobile, title) => {
        renderShell(path, auth.partTime());
        expect(activeLabels()).toEqual(active ? [active] : []);
        expect(sidebarSubtitle()).toBe(sub);
        expect(mobileSubtitle()).toBe(`Supervisor • ${mobile}`);
        expect(document.title).toBe(title);
    });

    const fullRows: Array<[string, string | null, string]> = [
        ["/", "Home", "Home"],
        ["/requests", "Requests", "Requests"],
        ["/manage-sessions", null, "Manage Sessions"],
        ["/results", "Attendance and Results", "Attendance and Results"],
        ["/device-exports", "Device Exports", "Device Exports"],
        ["/rosters", "Rosters", "Rosters"],
        ["/schematic", "Schematic", "Schematic"],
        ["/print", null, "Print"],
        ["/session-planning", "Session Planning", "Session Planning"],
        ["/report-cards", "Report Cards", "Report Cards"],
        ["/staff-notes", "Notes", "Notes"],
        ["/full-timer-tools", "Full Timer Tools", "Full Timer Tools"],
        ["/account", "Account", "Account"],
        ["/team", "Team", "Team"],
        ["/sign-in", null, "Sign in"],
        ["/instructor", null, "Page"],
    ];
    it.each(fullRows)("full-time list at %s: active=%s, mobile name=%s", (path, active, mobile) => {
        renderShell(path, auth.fullTime());
        expect(activeLabels()).toEqual(active ? [active] : []);
        expect(mobileSubtitle()).toBe(`Supervisor • ${mobile}`);
    });

    // characterization: current behaviour, see report
    it.each([
        ["/rosters/", "trailing slash"],
        ["/rosters/123", "nested path"],
        ["/Rosters", "different case"],
        ["/does-not-exist", "the 404 path"],
        ["/account/security", "nested under Account"],
    ])("marks nothing active for %s (%s): the match is exact on pathname", (path) => {
        renderShell(path, auth.partTime());
        expect(activeLabels()).toEqual([]);
        expect(mobileSubtitle()).toBe("Supervisor • Page");
    });
    it("a query string or hash does not change the active entry", () => {
        renderShell("/rosters?x=1#top", auth.partTime());
        expect(activeLabels()).toEqual(["Rosters"]);
    });
    it("the active entry flips when the user navigates with a nav link, and the others take the hover classes", async () => {
        renderShell("/", auth.partTime());
        await userEvent.click(screen.getByRole("link", { name: "Print" }));
        expect(activeLabels()).toEqual(["Print"]);
        expect(screen.getByRole("link", { name: "Home" })).toHaveClass("hover:bg-hover", "hover:text-secondary");
        expect(screen.getByRole("link", { name: "Print" })).not.toHaveClass("hover:bg-hover");
        expect(document.title).toBe("Print | DeckSupervisor.ca");
    });
});

describe("landmarks", () => {
    it("exposes one navigation (unlabelled, id layout-nav), one main (id layout-main), complementary sidebar and a banner header; no skip link", () => {
        renderShell("/", auth.partTime());
        const nav = screen.getByRole("navigation");
        expect(nav).toHaveAttribute("id", "layout-nav");
        expect(nav).not.toHaveAttribute("aria-label");
        expect(screen.getAllByRole("navigation")).toHaveLength(1);
        expect(screen.getByRole("main")).toHaveAttribute("id", "layout-main");
        expect(screen.getAllByRole("main")).toHaveLength(1);
        expect(screen.getByRole("complementary")).toHaveAttribute("id", "layout-sidebar");
        expect(screen.getByRole("banner")).toHaveAttribute("data-component", "layout-mobile-header");
        // characterization: current behaviour, see report (no skip link)
        expect(document.querySelector('a[href^="#"]')).toBeNull();
        expect(screen.queryByRole("link", { name: /skip/i })).toBeNull();
    });
    it("renders the page children inside main, after the notice banner slot", () => {
        renderShell("/", auth.partTime(), { children: <p>marker child</p> });
        expect(within(screen.getByRole("main")).getByText("marker child")).toBeInTheDocument();
    });
    it("the DOM order is sidebar, mobile header, main", () => {
        renderShell("/", auth.partTime());
        const shellEl = document.querySelector("#layout-shell")!;
        expect([...shellEl.children].map((c) => c.tagName)).toEqual(["ASIDE", "HEADER", "MAIN"]);
    });
});

afterEach(() => {
    authState.value = undefined as unknown as AuthValue;
});

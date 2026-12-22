import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin the CURRENT chrome behaviour of the real Layout: desktop sidebar collapse/expand,
// the mobile menu (open/close/Escape/focus/closing on navigation), the popout shell contents, the profile-completion
// prompt and the notice banner rendering.
// Mocked boundaries: the auth context value (useAuth) and global fetch. Everything else is real.
import { showAppNotice } from "../../lib/browser/appNotice";
import { auth, type AuthValue, authState, installFetch, mockedUseAuth, renderShell } from "./__fixtures__/layoutShell";

vi.mock("../providers/AuthContext", () => ({ useAuth: () => mockedUseAuth() }));
vi.mock("../../features/decksupervisor/Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: vi.fn() }));

beforeEach(() => {
    sessionStorage.clear();
    installFetch({ "/api/teams/current": { teams: [] } });
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    authState.value = undefined as unknown as AuthValue;
});

const user = () => userEvent.setup();
const sidebar = () => document.querySelector<HTMLElement>("#layout-sidebar")!;
const navNames = () => within(screen.getByRole("navigation")).getAllByRole("link").map((a) => a.getAttribute("aria-label"));
const storageSnapshot = () => JSON.stringify(Object.entries(sessionStorage).sort());

describe("desktop sidebar collapse", () => {
    it("starts expanded: control named Collapse sidebar showing the left chevron, wide sidebar, brand heading, subtitle, sections and Upload Roster", () => {
        renderShell("/rosters", auth.partTime());
        const button = screen.getByRole("button", { name: "Collapse sidebar" });
        expect(button).toHaveTextContent("‹");
        expect(button).toHaveAttribute("type", "button");
        // characterization: current behaviour, see report (the control has no aria-expanded / aria-pressed)
        expect(button).not.toHaveAttribute("aria-expanded");
        expect(button).not.toHaveAttribute("aria-pressed");
        expect(sidebar()).toHaveClass("w-72");
        expect(sidebar()).not.toHaveClass("w-[84px]");
        expect(screen.getByRole("heading", { level: 1, name: "DeckSupervisor.ca" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Upload Roster" })).toBeInTheDocument();
    });

    it("collapsing flips the control to Expand sidebar with the right chevron, narrows the sidebar and removes everything except the nav icons and the toggle", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        const expand = screen.getByRole("button", { name: "Expand sidebar" });
        expect(expand).toHaveTextContent("›");
        expect(screen.queryByRole("button", { name: "Collapse sidebar" })).toBeNull();
        expect(sidebar()).toHaveClass("w-[84px]");
        expect(sidebar()).not.toHaveClass("w-72");
        expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
        expect(screen.queryAllByRole("heading")).toEqual([]);
        expect(document.querySelector("#layout-sidebar > div:first-child > p")).toBeNull();
        expect(screen.queryByRole("button", { name: "Upload Roster" })).toBeNull();
        // characterization: current behaviour, see report (collapsing also hides the account block, i.e. Logout / Sign In / Instructor View)
        expect(screen.queryByRole("button", { name: "Logout" })).toBeNull();
        expect(screen.queryByRole("link", { name: "Instructor View" })).toBeNull();
        expect(screen.queryByText("Pat Parttime")).toBeNull();
    });

    it("collapsed nav keeps all 11 links, same order, hrefs and accessible names, with the label moved into an sr-only span and the centered classes", async () => {
        renderShell("/rosters", auth.partTime());
        const expanded = navNames();
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        expect(navNames()).toEqual(expanded);
        expect(navNames()).toHaveLength(11);
        const rosters = screen.getByRole("link", { name: "Rosters" });
        expect(rosters).toHaveAttribute("href", "/rosters");
        expect(rosters.querySelector("span.sr-only")).toHaveTextContent("Rosters");
        expect(rosters.querySelectorAll("svg")).toHaveLength(1);
        expect(rosters).toHaveClass("justify-center", "px-0");
        expect(rosters).toHaveClass("bg-accent");
    });

    it("a full-time account's collapsed nav still has its 12 links and loses the Current Team block", async () => {
        renderShell("/team", auth.fullTime());
        expect(screen.getByRole("heading", { name: "Current Team" })).toBeInTheDocument();
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        expect(navNames()).toHaveLength(12);
        expect(screen.queryByRole("heading", { name: "Current Team" })).toBeNull();
    });

    it("expanding again restores the full sidebar", async () => {
        renderShell("/", auth.partTime());
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        await user().click(screen.getByRole("button", { name: "Expand sidebar" }));
        expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Logout" })).toBeInTheDocument();
        expect(sidebar()).toHaveClass("w-72");
    });

    // characterization: current behaviour, see report (collapse is plain component state: nothing is written to storage and nothing is restored)
    it("writes nothing to sessionStorage when collapsing, and a fresh mount is expanded again", async () => {
        const first = renderShell("/", auth.partTime());
        const before = storageSnapshot();
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        expect(storageSnapshot()).toBe(before);
        expect(JSON.stringify(Object.keys(window.localStorage ?? {}))).toBe("[]");
        first.unmount();
        renderShell("/", auth.partTime());
        expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
    });

    // characterization: current behaviour, see report (the collapsed state belongs to the Layout instance, not to the account)
    it("keeps legacy accounts collapsed but shows the full guest rail", async () => {
        const { rerenderShell } = renderShell("/", auth.partTime());
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        rerenderShell(auth.fullTime());
        expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
        expect(navNames()).toHaveLength(12);
        rerenderShell(auth.guest());
        expect(screen.getByRole("navigation", { name: "Guest navigation" })).toBeVisible();
        expect(screen.getByRole("button", { name: "Upload Roster" })).toBeVisible();
    });

    it("clicking a nav link while collapsed navigates and keeps the sidebar collapsed", async () => {
        renderShell("/", auth.partTime());
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        await user().click(screen.getByRole("link", { name: "Print" }));
        expect(screen.getByTestId("location")).toHaveTextContent("/print");
        expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    });
});

describe("mobile menu", () => {
    const openButton = () => screen.getByRole("button", { name: "Open menu" });

    it("starts closed: Open menu control with aria-expanded=false pointing at the sidebar, sidebar carrying the max-md:hidden class, no backdrop", () => {
        renderShell("/rosters", auth.partTime());
        const button = openButton();
        expect(button).toHaveAttribute("aria-expanded", "false");
        expect(button).toHaveAttribute("aria-controls", "layout-sidebar");
        expect(button).toHaveAttribute("type", "button");
        expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
        // characterization: current behaviour, see report (hidden only by a responsive CSS class; the content is always in the DOM)
        expect(sidebar()).toHaveClass("max-md:hidden");
        expect(document.querySelector('[aria-hidden="true"].fixed')).toBeNull();
        expect(document.body.style.overflow).toBe("");
    });

    it("the mobile header shows the brand link and 'Supervisor • <page>'", () => {
        renderShell("/rosters", auth.partTime());
        const header = screen.getByRole("banner");
        expect(within(header).getByRole("link", { name: "DeckSupervisor.ca" })).toHaveAttribute("href", "/");
        expect(within(header).getByText("Supervisor • Rosters")).toBeInTheDocument();
    });

    it("opening flips the control to Close menu / aria-expanded=true, shows the sidebar, adds the backdrop and moves focus to the first link of the sidebar (the brand link)", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        const close = screen.getByRole("button", { name: "Close menu" });
        expect(close).toHaveAttribute("aria-expanded", "true");
        expect(sidebar()).not.toHaveClass("max-md:hidden");
        expect(document.querySelector('div[aria-hidden="true"].fixed')).not.toBeNull();
        const brand = within(sidebar()).getByRole("link", { name: "DeckSupervisor.ca" });
        expect(document.activeElement).toBe(brand);
    });

    // characterization: current behaviour, see report (no body scroll lock, no focus trap, no inert/aria-modal)
    it("does not lock body scroll or mark the page modal while open", async () => {
        renderShell("/", auth.partTime());
        await user().click(openButton());
        expect(document.body.style.overflow).toBe("");
        expect(document.body.className).toBe("");
        expect(screen.getByRole("main")).not.toHaveAttribute("inert");
        expect(sidebar()).not.toHaveAttribute("aria-modal");
        expect(sidebar()).not.toHaveAttribute("role");
    });

    it("the Close menu control closes without moving focus anywhere else", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        await user().click(screen.getByRole("button", { name: "Close menu" }));
        expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false");
        expect(sidebar()).toHaveClass("max-md:hidden");
        expect(document.querySelector('div[aria-hidden="true"].fixed')).toBeNull();
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open menu" }));
    });

    it("Escape closes the menu and returns focus to the menu button", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        await user().keyboard("{Escape}");
        const button = screen.getByRole("button", { name: "Open menu" });
        expect(button).toHaveAttribute("aria-expanded", "false");
        expect(document.activeElement).toBe(button);
    });

    it("other keys do not close it, and Escape while closed does nothing (no listener, no focus move)", async () => {
        const add = vi.spyOn(window, "addEventListener");
        renderShell("/rosters", auth.partTime());
        const keydownAdds = () => add.mock.calls.filter(([type]) => type === "keydown").length;
        expect(keydownAdds()).toBe(0);
        await user().keyboard("{Escape}");
        expect(document.activeElement).toBe(document.body);
        await user().click(openButton());
        expect(keydownAdds()).toBe(1);
        await user().keyboard("a{ArrowDown}");
        expect(screen.getByRole("button", { name: "Close menu" })).toBeInTheDocument();
    });

    it("the keydown listener is removed when the menu closes and when the shell unmounts while open", async () => {
        const remove = vi.spyOn(window, "removeEventListener");
        const removed = () => remove.mock.calls.filter(([type]) => type === "keydown").length;
        const view = renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        await user().click(screen.getByRole("button", { name: "Close menu" }));
        expect(removed()).toBe(1);
        await user().click(openButton());
        view.unmount();
        expect(removed()).toBe(2);
    });

    it("clicking a nav entry closes the menu and navigates", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        await user().click(within(screen.getByRole("navigation")).getByRole("link", { name: "Print" }));
        expect(screen.getByTestId("location")).toHaveTextContent("/print");
        expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute("aria-expanded", "false");
        expect(sidebar()).toHaveClass("max-md:hidden");
    });

    it("clicking the backdrop closes the menu (focus is not returned to the button)", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        await user().click(document.querySelector('div[aria-hidden="true"].fixed')!);
        expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
        expect(sidebar()).toHaveClass("max-md:hidden");
    });

    it("Upload Roster, Sign In and Instructor View each close the menu", async () => {
        const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
        const view = renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        await user().click(screen.getByRole("button", { name: "Upload Roster" }));
        expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
        await user().click(openButton());
        await user().click(screen.getByRole("link", { name: "Instructor View" }));
        expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
        view.unmount();
        renderShell("/rosters", auth.guest());
        await user().click(screen.getByRole("button", { name: "Open menu" }));
        await user().click(screen.getByRole("link", { name: "Sign In" }));
        expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
        click.mockRestore();
    });

    it("any pathname change closes the menu, even one not caused by a nav click (the mobile header brand link)", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(openButton());
        // the brand link inside the closed-over header stays clickable; the pathname change alone must close the menu
        await user().click(within(screen.getByRole("banner")).getByRole("link", { name: "DeckSupervisor.ca" }));
        expect(screen.getByTestId("location")).toHaveTextContent("/");
        expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
    });

    it("a search-string-only change does not close the menu (only pathname is watched)", async () => {
        // same pathname, new query, reached through a child link inside the same mounted shell
        renderShell("/rosters", auth.partTime(), { children: <Link to="/rosters?x=1">query only</Link> });
        await user().click(openButton());
        await user().click(screen.getByRole("link", { name: "query only" }));
        expect(screen.getByRole("button", { name: "Close menu" })).toBeInTheDocument();
    });

    // characterization: current behaviour, see report (the menu button un-collapses the sidebar and nothing re-collapses it)
    it("opening the menu from a collapsed sidebar expands the sidebar", async () => {
        renderShell("/rosters", auth.partTime());
        await user().click(screen.getByRole("button", { name: "Collapse sidebar" }));
        await user().click(openButton());
        expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Logout" })).toBeInTheDocument();
    });

    it("the mobile menu and the desktop sidebar are one element: same nav, same account block", async () => {
        renderShell("/", auth.fullTime());
        await user().click(openButton());
        expect(navNames()).toHaveLength(12);
        expect(within(sidebar()).getByRole("link", { name: "Instructor View" })).toHaveAttribute("href", "/instructor");
        expect(screen.getAllByRole("complementary")).toHaveLength(1);
    });

    it("releases the page on rotation to desktop without remounting the grouped menu or the page", async () => {
        const desktop = Object.assign(new EventTarget(), { matches: false });
        vi.stubGlobal("matchMedia", (query: string) => query === "(min-width: 48rem)" ? desktop : new EventTarget());
        renderShell("/", auth.guest(), { children: <input aria-label="Draft" /> });
        const draft = screen.getByLabelText("Draft");
        const navigation = screen.getByRole("navigation");
        const button = openButton();
        await user().type(draft, "In progress");
        await user().click(button);
        expect(screen.getByRole("main")).toHaveAttribute("inert");
        expect(sidebar()).not.toHaveClass("max-md:hidden");

        desktop.matches = true;
        act(() => { desktop.dispatchEvent(new Event("change")); });
        expect(screen.getByRole("main")).not.toHaveAttribute("inert");
        expect(button).toHaveAttribute("aria-expanded", "false");
        expect(screen.getByRole("navigation")).toBe(navigation);
        expect(screen.getByLabelText("Draft")).toBe(draft);
        expect(draft).toHaveValue("In progress");

        desktop.matches = false;
        act(() => { desktop.dispatchEvent(new Event("change")); });
        expect(sidebar()).toHaveClass("max-md:hidden");
        await user().click(button);
        expect(sidebar()).toContainElement(navigation);
        expect(button).toHaveAttribute("aria-expanded", "true");
    });
});

describe("popout shell (/session-planning?popout=1)", () => {
    it("renders only the popout shell with a popout main, the notice slot and the page children", () => {
        renderShell("/session-planning?popout=1", auth.partTime(), { children: <p>planner body</p> });
        const popout = document.querySelector("#layout-popout-shell")!;
        expect(popout).toHaveAttribute("data-component", "layout-popout-shell");
        const main = screen.getByRole("main");
        expect(main).toHaveAttribute("id", "layout-popout-main");
        expect(main).toHaveAttribute("data-component", "layout-popout-main");
        expect(within(main).getByText("planner body")).toBeInTheDocument();
        expect([...popout.children].map((c) => c.tagName)).toEqual(["MAIN"]);
    });

    it("has none of the shell chrome: no sidebar, navigation, banner/header, headings, account block, upload, menu or collapse controls", () => {
        renderShell("/session-planning?popout=1", auth.fullTime());
        expect(document.querySelector("#layout-shell")).toBeNull();
        expect(screen.queryByRole("navigation")).toBeNull();
        expect(screen.queryByRole("complementary")).toBeNull();
        expect(screen.queryByRole("banner")).toBeNull();
        expect(screen.queryAllByRole("heading")).toEqual([]);
        expect(screen.queryAllByRole("link")).toEqual([]);
        expect(screen.queryAllByRole("button")).toEqual([]);
        expect(screen.queryByText("Fran Fulltime")).toBeNull();
        // the hidden CSV input of the import flow provider remains in the document
        expect(document.querySelector("input[type=file]")).not.toBeNull();
    });

    it("still sets the document title from the path and still shows notices", async () => {
        renderShell("/session-planning?popout=1", auth.partTime());
        expect(document.title).toBe("Session Planning | DeckSupervisor.ca");
        act(() => showAppNotice("Planner shared.", "success"));
        expect(await screen.findByRole("status")).toHaveTextContent("Planner shared.");
    });

    it("still shows the profile prompt over the popout when the profile is incomplete", () => {
        renderShell("/session-planning?popout=1", auth.needsProfile());
        expect(screen.getByRole("heading", { level: 2, name: "Complete your profile" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Save Profile" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Instructor View" })).toHaveAttribute("href", "/instructor");
        expect(screen.getByRole("button", { name: "Sign Out" })).toBeInTheDocument();
    });

    it("preserves an unsaved profile name when switching to the planner popout", async () => {
        renderShell("/session-planning", auth.needsProfile(), { children: <Link to="?popout=1">Open planner</Link> });
        const name = screen.getByPlaceholderText("First name");
        await user().clear(name);
        await user().type(name, "Dana");
        await user().click(screen.getByRole("link", { name: "Open planner" }));
        expect(screen.getByRole("main")).toHaveAttribute("id", "layout-popout-main");
        expect(screen.getByPlaceholderText("First name")).toHaveValue("Dana");
        expect(screen.getByPlaceholderText("First name")).not.toHaveClass("max-md:min-h-11");
    });

    it("the full shell returns as soon as the query leaves popout mode (same Layout, new search)", () => {
        renderShell("/session-planning?popout=0", auth.partTime());
        expect(document.querySelector("#layout-popout-shell")).toBeNull();
        expect(screen.getByRole("navigation")).toBeInTheDocument();
    });
});

describe("profile-completion prompt", () => {
    const promptRoot = () => screen.getByRole("heading", { name: "Complete your profile" }).parentElement!.parentElement!;

    it("is absent for guests, for resolved profiles and while the profile is merely unresolved", () => {
        for (const make of [auth.guest, auth.partTime, auth.fullTime, auth.unresolved, auth.loading]) {
            const view = renderShell("/", make());
            expect(screen.queryByText("Complete your profile")).toBeNull();
            view.unmount();
        }
    });

    it("shows the exact copy, empty-name inputs prefilled from the profile, and the three actions", () => {
        renderShell("/", auth.needsProfile());
        expect(screen.getByRole("heading", { level: 2, name: "Complete your profile" })).toBeInTheDocument();
        expect(screen.getByText("Add your first and last name so full-time users can invite you to teams.")).toBeInTheDocument();
        expect(screen.getByPlaceholderText("First name")).toHaveValue("");
        expect(screen.getByPlaceholderText("Last name")).toHaveValue("");
        const root = within(promptRoot());
        expect(root.getByRole("button", { name: "Save Profile" })).toBeInTheDocument();
        expect(root.getByRole("link", { name: "Instructor View" })).toHaveAttribute("href", "/instructor");
        expect(root.getByRole("button", { name: "Sign Out" })).toBeInTheDocument();
    });

    // characterization: current behaviour, see report (an overlay div, not a dialog: no role, no aria-modal, no focus move, the app stays reachable)
    it("is a plain overlay, not an accessible dialog, and does not take focus", () => {
        renderShell("/", auth.needsProfile());
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(promptRoot()).not.toHaveAttribute("aria-modal");
        expect(document.activeElement).toBe(document.body);
        expect(screen.getByRole("navigation")).toBeInTheDocument();
    });

    it("prefills the one name the profile has", () => {
        const base = auth.needsProfile();
        renderShell("/", { ...base, profile: { ...base.profile!, first_name: "Nina", last_name: "" } });
        expect(screen.getByPlaceholderText("First name")).toHaveValue("Nina");
        expect(screen.getByPlaceholderText("Last name")).toHaveValue("");
    });

    it("Save Profile with a missing or blank name shows the error and does not call completeProfile; a valid pair clears it and sends trimmed values", async () => {
        const value = auth.needsProfile();
        renderShell("/", value);
        await user().click(screen.getByRole("button", { name: "Save Profile" }));
        expect(screen.getByText("Please enter your first and last name.")).toBeInTheDocument();
        await user().type(screen.getByPlaceholderText("First name"), "   ");
        await user().type(screen.getByPlaceholderText("Last name"), "Nameless");
        await user().click(screen.getByRole("button", { name: "Save Profile" }));
        expect(value.completeProfile).not.toHaveBeenCalled();
        await user().clear(screen.getByPlaceholderText("First name"));
        await user().type(screen.getByPlaceholderText("First name"), "  Nina ");
        await user().clear(screen.getByPlaceholderText("Last name"));
        await user().type(screen.getByPlaceholderText("Last name"), " Nameless  ");
        await user().click(screen.getByRole("button", { name: "Save Profile" }));
        expect(value.completeProfile).toHaveBeenCalledTimes(1);
        expect(value.completeProfile).toHaveBeenCalledWith("Nina", "Nameless");
        expect(screen.queryByText("Please enter your first and last name.")).toBeNull();
    });

    it("Sign Out in the prompt calls signOut then navigates to /sign-in", async () => {
        const value = auth.needsProfile();
        renderShell("/rosters", value);
        await user().click(within(promptRoot()).getByRole("button", { name: "Sign Out" }));
        expect(value.signOut).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId("location")).toHaveTextContent("/sign-in");
    });

    it("disappears when the profile becomes complete (needsProfile false) and re-seeds inputs when the profile object changes", () => {
        const { rerenderShell } = renderShell("/", auth.needsProfile());
        const base = auth.needsProfile();
        rerenderShell({ ...base, profile: { ...base.profile!, first_name: "Nina", last_name: "Nameless" } });
        expect(screen.getByPlaceholderText("First name")).toHaveValue("Nina");
        rerenderShell(auth.partTime());
        expect(screen.queryByText("Complete your profile")).toBeNull();
    });
});

describe("notice banner rendering", () => {
    const notice = (message: string, tone?: "info" | "success" | "error") => act(() => showAppNotice(message, tone));

    it("renders nothing until a notice arrives, and no live region exists", () => {
        renderShell("/", auth.partTime());
        expect(document.querySelector("[data-component=app-notice]")).toBeNull();
        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("info is a polite status with the info classes; the default tone is info", () => {
        renderShell("/", auth.partTime());
        notice("Roster saved.");
        const banner = screen.getByRole("status");
        expect(banner).toHaveTextContent("Roster saved.");
        expect(banner).toHaveAttribute("data-component", "app-notice");
        expect(banner).toHaveClass("border-secondary/30", "bg-accent", "text-secondary");
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("success is a status with the success classes", () => {
        renderShell("/", auth.partTime());
        notice("Upload complete.", "success");
        expect(screen.getByRole("status")).toHaveClass("border-primary/30", "bg-primary/10");
    });

    it("error is an alert with the danger classes", () => {
        renderShell("/", auth.partTime());
        notice("Upload failed.", "error");
        const banner = screen.getByRole("alert");
        expect(banner).toHaveTextContent("Upload failed.");
        expect(banner).toHaveClass("border-danger/40", "bg-danger/10", "text-danger");
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("sits inside main before the page children and carries a Dismiss message button that removes it", async () => {
        renderShell("/", auth.partTime(), { children: <p>marker child</p> });
        notice("Heads up.");
        const main = screen.getByRole("main");
        expect(main.firstElementChild).toBe(screen.getByRole("status"));
        const dismiss = within(screen.getByRole("status")).getByRole("button", { name: "Dismiss message" });
        expect(dismiss).toHaveTextContent("×");
        await user().click(dismiss);
        expect(screen.queryByRole("status")).toBeNull();
        expect(within(main).getByText("marker child")).toBeInTheDocument();
    });

    it("a newer notice replaces the current one (no stacking) and may change the role with its tone", () => {
        renderShell("/", auth.partTime());
        notice("First.", "info");
        notice("Second.", "error");
        expect(screen.queryByText("First.")).toBeNull();
        expect(screen.getAllByRole("alert")).toHaveLength(1);
        expect(screen.getByRole("alert")).toHaveTextContent("Second.");
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("a notice is never auto-dismissed (still present after ten minutes)", () => {
        vi.useFakeTimers();
        try {
            renderShell("/", auth.partTime());
            notice("Stays.");
            act(() => void vi.advanceTimersByTime(10 * 60 * 1000));
            expect(screen.getByRole("status")).toHaveTextContent("Stays.");
        } finally {
            vi.useRealTimers();
        }
    });

    it("navigating does not clear a notice, because the banner lives in the shell", async () => {
        renderShell("/", auth.partTime());
        notice("Persistent.");
        await user().click(screen.getByRole("link", { name: "Print" }));
        expect(screen.getByRole("status")).toHaveTextContent("Persistent.");
    });

    it("a blank message produces no notice", () => {
        renderShell("/", auth.partTime());
        notice("   ");
        expect(document.querySelector("[data-component=app-notice]")).toBeNull();
    });
});

it("offers a profile retry without prompting for names after a failed read", async () => {
    const value = { ...auth.unresolved(), profileLoadFailed: true, refreshProfile: vi.fn() };
    const { rerenderShell } = renderShell("/", value);
    expect(screen.queryByText("Complete your profile")).toBeNull();
    await user().click(screen.getByRole("button", { name: "Retry" }));
    expect(value.refreshProfile).toHaveBeenCalledOnce();
    rerenderShell(auth.partTime());
    expect(screen.queryByText("Complete your profile")).toBeNull();
    expect(value.completeProfile).not.toHaveBeenCalled();
});

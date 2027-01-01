import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestSiteInvitation from "./TestSiteInvitation";

const auth = vi.hoisted(() => ({ loading: false, needsProfile: false }));
vi.mock("./AuthContext", () => ({ useAuth: () => auth }));

function invitation(path = "/") {
    return (
        <MemoryRouter initialEntries={[path]}>
            <TestSiteInvitation />
        </MemoryRouter>
    );
}

describe("test site invitation", () => {
    beforeEach(() => {
        auth.loading = auth.needsProfile = false;
        const persistent = new Map<string, string>();
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => persistent.get(key),
            setItem: (key: string, value: string) => persistent.set(key, value),
        });
        // jsdom lacks the modal dialog API.
        HTMLDialogElement.prototype.showModal = function () { this.open = true; };
        HTMLDialogElement.prototype.close = function () { this.open = false; };
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
        Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
        sessionStorage.clear();
    });

    it("waits for profile setup and focuses the invitation heading", () => {
        auth.loading = true;
        const view = render(invitation());
        expect(screen.queryByRole("dialog")).toBeNull();
        auth.loading = false;
        auth.needsProfile = true;
        view.rerender(invitation());
        expect(screen.queryByRole("dialog")).toBeNull();
        auth.needsProfile = false;
        view.rerender(invitation());
        expect(screen.getByRole("heading", { name: "Help test the new DeckSupervisor" })).toHaveFocus();
        expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
            "Try the new version and let me know what you think. test.decksupervisor.ca opens in a new tab.",
        );
    });

    it.each(["/forgot-password", "/reset-password", "/session-planning?popout=1"])(
        "skips %s", (path) => {
            render(invitation(path));
            expect(screen.queryByRole("dialog")).toBeNull();
        },
    );

    it("skips the test site", () => {
        vi.stubGlobal("location", new URL("https://test.decksupervisor.ca/"));
        render(invitation());
        expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each(["Dismiss", "cancel", "backdrop", "Go to test site"])(
        "dismisses for this tab on %s", (action) => {
            const open = vi.spyOn(window, "open").mockReturnValue(null);
            const view = render(invitation());
            const dialog = screen.getByRole("dialog");
            if (action === "cancel") fireEvent(dialog, new Event("cancel"));
            else if (action === "backdrop") fireEvent.click(dialog);
            else fireEvent.click(screen.getByRole("button", { name: action }));
            if (action === "Go to test site") {
                expect(open).toHaveBeenCalledWith(
                    "https://test.decksupervisor.ca/", "_blank", "noopener,noreferrer",
                );
            } else expect(open).not.toHaveBeenCalled();
            expect(screen.queryByRole("dialog")).toBeNull();
            view.unmount();
            render(invitation("/instructor"));
            expect(screen.queryByRole("dialog")).toBeNull();
            sessionStorage.clear();
            render(invitation());
            expect(screen.getByRole("dialog")).toBeVisible();
        },
    );

    it("keeps the browser opt-out across sessions", () => {
        const view = render(invitation());
        fireEvent.click(screen.getByRole("button", { name: "Don’t show again" }));
        view.unmount();
        sessionStorage.clear();
        render(invitation());
        expect(screen.queryByRole("dialog")).toBeNull();
    });
});

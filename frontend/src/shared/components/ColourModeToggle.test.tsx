import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "../../test/render";
import { ColourModeToggle } from "./ColourModeToggle";

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete document.documentElement.dataset.scheme;
    vi.unstubAllGlobals();
});

it("switches from Pool blue by keyboard and remembers the choice across layouts", async () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { setItem });
    const user = userEvent.setup();
    const view = render(<ColourModeToggle />);
    const toggle = screen.getByRole("button", { name: "Night swim", pressed: false });
    toggle.focus();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveFocus();
    expect(document.documentElement.dataset.scheme).toBe("night");
    expect(setItem).toHaveBeenLastCalledWith("decksupervisor.scheme", "night");
    view.unmount();
    render(<ColourModeToggle />);
    await user.click(screen.getByRole("button", { name: "Night swim", pressed: true }));
    expect(document.documentElement.dataset.scheme).toBe("pool");
    expect(setItem).toHaveBeenLastCalledWith("decksupervisor.scheme", "pool");
});

it("keeps working when storage writes are denied", async () => {
    vi.stubGlobal("localStorage", {
        setItem() {
            throw new DOMException("Storage disabled", "SecurityError");
        },
    });
    render(<ColourModeToggle />);
    await userEvent.click(screen.getByRole("button", { name: "Night swim" }));
    expect(document.documentElement.dataset.scheme).toBe("night");
});


it("keeps desktop and mobile controls in sync", async () => {
    render(<><ColourModeToggle /><ColourModeToggle /></>);
    const toggles = screen.getAllByRole("button", { name: "Night swim" });
    await userEvent.click(toggles[0]);
    expect(toggles[1]).toHaveAttribute("aria-pressed", "true");
});

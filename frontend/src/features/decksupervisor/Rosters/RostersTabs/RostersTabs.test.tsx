import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { expect, it } from "vitest";
import RostersTabs from "./RostersTabs.component";

function Page() {
    const location = useLocation();
    const navigate = useNavigate();
    return (
        <main>
            <button onClick={() => navigate(-1)}>Back</button>
            <button onClick={() => navigate(1)}>Forward</button>
            <output>{location.search}{location.hash}</output>
            <RostersTabs
                classCount={8}
                customCount={2}
                classes={<input aria-label="Filter" />}
                custom={<input aria-label="Draft" />}
            />
        </main>
    );
}

it("preserves both panels and their scroll positions through browser history", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={["/rosters?day=Sa#here"]}><Page /></MemoryRouter>);
    const main = screen.getByRole("main");
    await user.type(screen.getByRole("textbox"), "Coach");
    fireEvent.scroll(main, { target: { scrollTop: 480 } });
    await user.click(screen.getByRole("tab", { name: "Custom Rosters 2" }));
    expect(main.scrollTop).toBe(0);
    expect(screen.getByText("?day=Sa&view=custom#here")).toBeVisible();
    await user.type(screen.getByRole("textbox"), "Group");
    fireEvent.scroll(main, { target: { scrollTop: 90 } });
    await user.click(screen.getByText("Back"));
    expect(screen.getByRole("textbox")).toHaveValue("Coach");
    expect(main.scrollTop).toBe(480);
    await user.click(screen.getByText("Forward"));
    expect(screen.getByRole("textbox")).toHaveValue("Group");
    expect(main.scrollTop).toBe(90);
});

it("opens custom links and activates the associated panel with roving keyboard focus", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={["/rosters?view=custom"]}><Page /></MemoryRouter>);
    const custom = screen.getByRole("tab", { selected: true, name: "Custom Rosters 2" });
    const classes = screen.getByRole("tab", { name: "Classes 8" });
    expect(classes.tabIndex).toBe(-1);
    expect(custom.getAttribute("aria-controls")).toBe(screen.getByRole("tabpanel").id);
    custom.focus();
    await user.keyboard("{ArrowRight}");
    expect(classes).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Classes 8");
    await user.keyboard("{ArrowLeft}");
    expect(custom).toHaveFocus();
    await user.keyboard("{Home}");
    expect(classes).toHaveFocus();
    await user.keyboard("{End}");
    expect(custom).toHaveFocus();
    expect(custom.tabIndex).toBe(0);
});

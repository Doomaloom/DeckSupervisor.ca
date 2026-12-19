import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MobileRosters from "./MobileRosters";
import { searchClasses, initialFilters } from "./mobileSearch";
import { buildRosterGroups, buildAttendancePrintItems } from "./utils";

function fixture() {
    const student = {
        name: "Aria Patel",
        id: "aria",
        service_name: "Splash 1",
        level: "Splash 3",
        registered_level: "Splash 1",
        code: "4101",
        instructor: "Jamie Wong",
        time: "09:30 - 10:00",
        phone: "905-555-8142",
        location: "Blue gate",
        day: "Mo",
        waitlist: false,
        schedule: "",
    };
    const groups = buildRosterGroups([
        student,
        { ...student, name: "Zoe Aster", id: "zoe", level: "Splash 1", phone: "" },
        {
            ...student,
            name: "Lee Patel",
            id: "lee",
            level: "Splash 2",
            registered_level: "Splash 2",
            code: "4102",
            service_name: "Splash 2",
            instructor: "Kim",
            phone: "",
        },
    ]);
    return {
        sortedRosterItems: groups.map((roster) => ({ roster, isCustom: false })),
        canViewContacts: true,
        canEditRosters: true,
        sessionLabel: "Pool · Monday",
        emptyMessage: "Empty",
        saveStates: {},
        handleClassLevelChange: vi.fn(),
        handleStudentLevelChange: vi.fn(),
        handleSetAllToLevel: vi.fn(),
        updateCustomRosterLevel: vi.fn(),
        handlePrintRoster: vi.fn(),
        retrySave: vi.fn(),
    };
}

it.each(["pool", "night"])("restores results and prints every booked swimmer in %s", (scheme) => {
    const model = fixture();
    render(
        <main data-scheme={scheme}>
            <MobileRosters model={model} />
        </main>,
    );
    const search = screen.getByRole("searchbox");
    const main = screen.getByRole("main");
    fireEvent.change(search, { target: { value: "pat" } });
    expect(screen.getByRole("status")).toHaveTextContent("2 classes · 2 swimmers");
    const card = within(screen.getAllByRole("article")[0]);
    expect(card.getByText(/1 of 2 swimmers/)).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: /Aria/ }));
    expect(card.getByText(/905-555-8142/)).toBeVisible();
    fireEvent.change(card.getByLabelText("Aria Patel level"), { target: { value: "Splash 4" } });
    expect(model.handleStudentLevelChange).toHaveBeenCalledWith("aria", "Splash 4");
    fireEvent.click(card.getByText("Print"));
    const printed = buildAttendancePrintItems(model.handlePrintRoster.mock.calls[0][0]);
    expect(printed.flatMap((item) => item.roster.students.map((s) => s.name)).sort()).toEqual([
        "Aria Patel",
        "Zoe Aster",
    ]);
    main.scrollTop = 156;
    fireEvent.click(card.getByText("View full class"));
    expect(screen.getByText("Zoe Aster")).toBeVisible();
    expect(screen.queryByText("Lee Patel")).toBeNull();
    main.scrollTop = 12;
    fireEvent.click(screen.getByText(/Back to results/));
    expect(main.scrollTop).toBe(156);
    expect(search).toHaveValue("pat");
    expect(card.getByLabelText("Aria Patel level")).toBeVisible();
    fireEvent.click(card.getByText("View full class"));
    fireEvent.change(search, { target: { value: "Kim" } });
    expect(screen.getByText("Lee Patel")).toBeVisible();
    expect(screen.queryByText("Zoe Aster")).toBeNull();
});

it("combines terms and filters, sorts both ways and indexes only authorized contact suffixes", () => {
    const items = fixture().sortedRosterItems;
    const find = (q: string, contacts = true, filters = initialFilters) =>
        searchClasses(items, q, filters, contacts, null).flatMap((r) => r.matches.map((s) => s.name));
    expect(find("9:30 Wong blue #4101")).toEqual(["Zoe Aster", "Aria Patel"]);
    expect(find("4101", true, { ...initialFilters, sort: "First name" })).toEqual([
        "Aria Patel",
        "Zoe Aster",
    ]);
    expect(find("Patel Splash 1")).toEqual(["Aria Patel"]);
    expect(find("Patel Splash 3")).toEqual(["Aria Patel"]);
    expect(
        find("pat", true, {
            ...initialFilters,
            instructor: "Jamie Wong",
            time: "09:30",
            level: "Splash 3",
        }),
    ).toEqual(["Aria Patel"]);
    expect(find("8142")).toEqual(["Aria Patel"]);
    expect(find("9055")).toEqual([]);
    expect(find("8142", false)).toEqual([]);
});

it("does not expose contacts or level controls in a restricted view", () => {
    render(<MobileRosters model={{ ...fixture(), canViewContacts: false, canEditRosters: false }} />);
    fireEvent.click(screen.getByRole("button", { name: /Aria/ }));
    expect(screen.queryByText(/905-555-8142/)).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
});

it("closes after applying or resetting filters and discards cancelled changes", () => {
    render(<MobileRosters model={fixture()} />);
    const dialog = screen.getByRole("dialog", { hidden: true }) as HTMLDialogElement;
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");
    const open = () => fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    open();
    fireEvent.change(within(dialog).getByLabelText("Instructor"), { target: { value: "Kim" } });
    fireEvent.click(within(dialog).getByText("Apply"));
    expect(dialog.open).toBe(false);
    expect(screen.queryByText("Aria Patel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Lee Patel/ }));
    open();
    fireEvent.change(within(dialog).getByLabelText("Instructor"), { target: { value: "Jamie Wong" } });
    fireEvent.click(within(dialog).getByText("Cancel"));
    expect(dialog.open).toBe(false);
    expect(screen.queryByText("Aria Patel")).toBeNull();
    open();
    expect(within(dialog).getByLabelText("Instructor")).toHaveValue("Kim");
    fireEvent.click(within(dialog).getByText("Reset"));
    expect(dialog.open).toBe(false);
    expect(screen.getByText("Aria Patel")).toBeVisible();
});

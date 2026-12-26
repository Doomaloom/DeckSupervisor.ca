import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";
import RosterCard from "./RosterCard/RosterCard.component";
import MobileRosterCard from "./MobileRosterCard";
import type { Student } from "../../../types/app";

beforeAll(() => {
    const prototype = HTMLDialogElement.prototype;
    const { showModal, close } = prototype;
    prototype.showModal = function () { this.setAttribute("open", ""); };
    prototype.close = function () { this.removeAttribute("open"); };
    return () => { Object.assign(prototype, { showModal, close }); };
});

const original: Student = {
    id: "1", name: '"Ana King"', level: "Splash 1", waitlist: false,
    service_name: "Private Lesson", code: "123", day: "Mo", time: "11:30",
    location: "Pool", schedule: "", phone: "", instructor: "Sky",
};
const manual = { ...original, id: "2", name: "Lee King", manual: true };
const roster = {
    serviceName: "Private Lesson", level: "Splash 1", students: [original, manual],
    code: "123", time: "11:30", instructor: "Sky", location: "Pool", schedule: "",
};

function desktop() {
    return {
        roster,
        privateStudents: { add: vi.fn(), remove: vi.fn(), busy: false },
        onClassLevelChange: vi.fn(),
        onStudentLevelChange: vi.fn(),
        onPrint: vi.fn(),
    };
}

it("validates private additions, preserves failed edits and submits the chosen level", async () => {
    const props = desktop();
    const { add } = props.privateStudents;
    add.mockRejectedValueOnce(new Error("Could not save."));
    render(<RosterCard {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Add student" }));
    const dialog = within(screen.getByRole("dialog"));
    const input = dialog.getByLabelText("Student name");
    const submit = dialog.getByRole("button", { name: "Add student" });
    fireEvent.change(input, { target: { value: " ana  KING " } });
    fireEvent.click(submit);
    expect(dialog.getByRole("alert")).toHaveTextContent("already");
    expect(add).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: " Sam King " } });
    fireEvent.change(dialog.getByLabelText("Teaching level"), { target: { value: "Splash 2A" } });
    fireEvent.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent("Could not save.");
    expect(add).toHaveBeenCalledWith(roster, "Sam King", "Splash 2A");
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(add).toHaveBeenCalledTimes(2);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("restricts editing to regular private lessons with a booked original", () => {
    const props = desktop();
    const { rerender } = render(<RosterCard {...props} isCustom />);
    const hidden = () => expect(screen.queryByRole("button", { name: /Add student|Remove/ })).toBeNull();
    hidden();
    rerender(<RosterCard {...props} canEdit={false} />);
    hidden();
    rerender(<RosterCard {...props} roster={{ ...roster, serviceName: "Splash 1" }} />);
    hidden();
    rerender(<RosterCard {...props} roster={{ ...roster, students: [{ ...original, waitlist: true }, manual] }} />);
    hidden();
});

it.each(["desktop", "mobile"])("confirms removal of only the manual swimmer on %s", async (layout) => {
    const props = desktop();
    if (layout === "desktop") render(<RosterCard {...props} />);
    else render(
        <MobileRosterCard
            model={{
                canEditRosters: true, canViewContacts: false, saveStates: {},
                privateStudents: props.privateStudents,
                handleClassLevelChange: vi.fn(), handleStudentLevelChange: vi.fn(),
                handleSetAllToLevel: vi.fn(), handlePrintRoster: vi.fn(),
                retrySave: vi.fn(), updateCustomRosterLevel: vi.fn(),
            }}
            match={{ roster, matches: roster.students, isCustom: false }}
            expanded={JSON.stringify([roster.code, manual.id])}
            toggle={vi.fn()}
        />,
    );
    expect(screen.getByRole("button", { name: "Add student" })).toBeVisible();
    expect(screen.getByText(/Added manually/)).toBeVisible();
    const remove = screen.getByRole("button", { name: /Remove/ });
    fireEvent.click(remove);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.privateStudents.remove).not.toHaveBeenCalled();
    fireEvent.click(remove);
    fireEvent.click(screen.getByRole("button", { name: "Remove student" }));
    expect(props.privateStudents.remove).toHaveBeenCalledWith(roster, manual);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

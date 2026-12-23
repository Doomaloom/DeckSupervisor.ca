import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import SessionInstructorsEditor from "./SessionInstructorsEditor.component";

const row = { id: "row-a", name: "Alex" };
const props = {
    instructors: [row],
    onCountChange: vi.fn(() => true),
    onNameChange: vi.fn(),
};

beforeEach(() => { vi.clearAllMocks(); });

it("edits the count only on blur or Enter and accepts zero", async () => {
    const user = userEvent.setup();
    render(<SessionInstructorsEditor {...props} />);
    const input = screen.getByLabelText("Number of instructors");
    await user.clear(input);
    await user.type(input, "3");
    expect(props.onCountChange).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(props.onCountChange).toHaveBeenCalledWith(3);
    await user.clear(input);
    await user.type(input, "0");
    await user.tab();
    expect(props.onCountChange).toHaveBeenCalledWith(0);
});
it("rejects invalid counts and restores the count after a canceled reduction", async () => {
    const user = userEvent.setup();
    props.onCountChange.mockReturnValueOnce(false);
    render(<SessionInstructorsEditor {...props} />);
    const input = screen.getByLabelText("Number of instructors");
    await user.clear(input);
    await user.type(input, "-1");
    await user.tab();
    expect(await screen.findByRole("alert")).toHaveTextContent("whole number");
    expect(props.onCountChange).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, "0");
    await user.keyboard("{Enter}");
    expect(input).toHaveValue(1);
});
it("edits guest names by row and never offers account search", async () => {
    const user = userEvent.setup();
    render(<SessionInstructorsEditor {...props} instructors={[row, { ...row, id: "row-b" }]} />);
    const first = within(screen.getByRole("group", { name: "Instructor 1" }));
    const second = within(screen.getByRole("group", { name: "Instructor 2" }));
    expect(first.getByLabelText("Instructor 1 name")).toHaveValue("Alex");
    await user.type(second.getByLabelText("Instructor 2 name"), "a");
    expect(props.onNameChange).toHaveBeenCalledWith(1, "Alexa");
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
});

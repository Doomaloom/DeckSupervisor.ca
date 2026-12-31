import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { readSchematicFile, type SchematicSheet } from "./schematicFile";
import SchematicUpload from "./SchematicUpload";

vi.mock("./schematicFile", () => ({ readSchematicFile: vi.fn() }));

const rosters = ["123456", "234567", "345678"].map(code => ({
    code, serviceName: "Otter", day: "", time: "16:00-16:30", location: "", schedule: "", instructor: "", students: [],
}));
const best = { name: "Monday", rows: [["Avery", ""], ["123456", "234567"], ["345678", "345678"], ["999999"]] };
const other = { name: "Tuesday", rows: [["Morgan"], ["234567"]] };

function upload(name: string) {
    fireEvent.change(screen.getByLabelText(/Schematic file/), { target: { files: [new File([], name)] } });
}

function correctionsButton() {
    return screen.getByRole("button", { name: "Make assignment corrections", expanded: false });
}

describe("SchematicUpload", () => {
    const lookup = { userId: "manager", byName: false };
    const account = { id: "account", display_name: "Avery Lee", detail: "North" };
    const extra = { id: "other", display_name: "Morgan Chen", detail: "South" };
    const consecutive = [rosters[0], rosters[1], { ...rosters[2], time: "16:30-17:00" }];

    it.each([false, true])("confirms access with the schedule name intact (save for later = %s)", later => {
        const onImport = vi.fn();
        render(<SchematicUpload rosters={consecutive} disabled={false} onImport={onImport} lookup={lookup}
            savedDraft={{ excel: false, index: 0, histories: {}, manual: { names: ["Coach A", "", "Coach M"], sources: [] },
                linksBySource: { manual: [account, null, extra] } }} />);
        const submit = screen.getByText(later ? "Save for later" : /Create session and continue/);
        fireEvent.click(submit);
        const dialog = screen.getByRole("dialog", { name: "Confirm instructor access" });
        const assignments = within(dialog).getAllByRole("listitem");
        expect(assignments).toHaveLength(2);
        expect(assignments[0]).toHaveTextContent("Instructor 1 · Coach A → Avery Lee · North");
        expect(assignments[0]).toHaveTextContent("2 classes · 123456, 345678");
        expect(assignments[1]).toHaveTextContent("Instructor 3 · Coach M → Morgan Chen · South");
        expect(assignments[1]).toHaveTextContent("0 classes");
        expect(dialog).not.toHaveTextContent("234567");
        fireEvent.click(screen.getByText("Keep reviewing"));
        expect(onImport).not.toHaveBeenCalled();
        fireEvent.click(submit);
        fireEvent.click(screen.getByText(later ? "Confirm and save for later" : "Confirm and create session"));
        expect(onImport).toHaveBeenCalledWith(undefined, ["Coach A", "", "Coach M"], later, [account, null, extra]);
    });

    it("confirms worksheet assignments separately from classes grouped in a blank column", async () => {
        vi.mocked(readSchematicFile).mockResolvedValueOnce([other]);
        render(<SchematicUpload rosters={consecutive} disabled={false} onImport={vi.fn()} lookup={lookup}
            savedDraft={{ excel: true, index: 0, source: { file: new File([], "schedule.xlsx") },
                histories: { 0: [{ names: ["Morgan", "Avery"], sources: [0, null] }] },
                linksBySource: { 0: [extra, account] } }} />);
        await screen.findByDisplayValue("Morgan");
        fireEvent.click(screen.getByText(/Create session and continue/));
        const assignments = within(screen.getByRole("dialog")).getAllByRole("listitem");
        expect(assignments[0]).toHaveTextContent("1 class · 234567");
        expect(assignments[1]).toHaveTextContent("2 classes · 123456, 345678");
    });

    it("invalidates a link when the source cell changes even if the name is identical and the edit is undone", async () => {
        const onImport = vi.fn();
        vi.mocked(readSchematicFile).mockResolvedValueOnce([{ name: "Sheet", rows: [["Avery"], ["Avery"], ["123456"]] }]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={onImport} lookup={lookup}
            savedDraft={{ excel: true, index: 0, histories: {}, source: { file: new File([], "schedule.xlsx") },
                linksBySource: { 0: [account] } }} />);
        await screen.findByDisplayValue("Avery");
        fireEvent.click(correctionsButton());
        const current = screen.getByLabelText("A1, Avery");
        fireEvent.click(current.getAttribute("aria-pressed") === "true" ? screen.getByLabelText("A2, Avery") : current);
        fireEvent.click(screen.getByText("Undo"));
        fireEvent.click(screen.getByText("Save for later"));
        expect(onImport).toHaveBeenCalledWith(expect.anything(), ["Avery", "", ""], true);
    });

    it.each(["manual", "worksheet"])("validates the trimmed 200-character limit for %s names before either action", async source => {
        const onImport = vi.fn();
        const valid = "A".repeat(199) + "𠮷";
        const invalid = valid + "B";
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={onImport} />);
        if (source === "worksheet") {
            vi.mocked(readSchematicFile).mockResolvedValueOnce([{
                name: "Sheet", rows: [[invalid], [valid], ["123456"]],
            }]);
            upload("instructors.xlsx");
            await screen.findByDisplayValue(invalid);
            fireEvent.click(correctionsButton());
        } else {
            fireEvent.change(screen.getByLabelText("Instructor 1"), { target: { value: invalid } });
        }
        const field = screen.getByRole("textbox", { name: "Instructor 1" });
        expect(field).toHaveValue(invalid);
        expect(field).toBeInvalid();
        expect(field).toHaveAccessibleDescription("Instructor 1 must be 200 characters or fewer.");
        const create = screen.getByRole("button", { name: /Create session and continue/ });
        const save = screen.getByRole("button", { name: "Save for later" });
        expect(create).toBeDisabled();
        expect(save).toBeDisabled();
        fireEvent.click(create);
        fireEvent.click(save);
        expect(onImport).not.toHaveBeenCalled();
        if (source === "worksheet") fireEvent.click(screen.getByLabelText("A2, " + valid));
        else fireEvent.change(field, { target: { value: " " + valid + " " } });
        expect(field).toBeValid();
        expect(screen.queryByRole("alert")).toBeNull();
        expect(create).toBeEnabled();
        expect(save).toBeEnabled();
        fireEvent.click(create);
        expect(onImport.mock.calls[0][1]).toEqual([valid, "", ""]);
    });

    it("preserves both drafts and supports partial saves, manual extras and complete submission", async () => {
        const onImport = vi.fn();
        vi.mocked(readSchematicFile).mockResolvedValueOnce([other]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={onImport} />);
        const edit = (i: number, value: string) => fireEvent.change(screen.getByLabelText("Instructor " + i), { target: { value } });
        expect(screen.getByText(/Create session and continue/)).toBeDisabled();
        edit(1, " Ari ");
        expect(screen.getByText("Blank columns will stay unassigned.")).toBeVisible();
        fireEvent.click(screen.getByText(/Create session and continue/));
        expect(onImport).toHaveBeenCalledWith(undefined, ["Ari", "", ""]);
        fireEvent.click(screen.getByText("Save for later"));
        expect(onImport).toHaveBeenCalledWith(undefined, ["Ari", "", ""], true);
        upload("schedule.xlsx");
        await screen.findByDisplayValue("Morgan");
        edit(1, "Alex");
        fireEvent.click(correctionsButton());
        fireEvent.click(screen.getByText("Use manual entry"));
        expect(screen.getByLabelText("Instructor 1")).toHaveValue(" Ari ");
        fireEvent.click(screen.getByText("Resume Excel import"));
        expect(correctionsButton()).toBeVisible();
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Alex");
        fireEvent.click(screen.getByText("Use manual entry"));
        edit(2, "Sam");
        edit(3, "Jo");
        fireEvent.click(screen.getByText(/Add another instructor/));
        expect(screen.getByText(/Create session and continue/)).toBeEnabled();
        edit(4, "Lee");
        fireEvent.click(screen.getByText(/Create session and continue/));
        expect(onImport).toHaveBeenLastCalledWith(undefined, ["Ari", "Sam", "Jo", "Lee"]);
    });

    it("applies worksheet changes only to targeted slots and undoes edits", async () => {
        vi.mocked(readSchematicFile).mockResolvedValueOnce([{
            name: "Names", rows: [["Instructor/Level"], ["Sam", "Jo"], ["Ari", "Lee"], ["123456", "234567"]],
        }]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        upload("names.xlsx");
        await screen.findByDisplayValue("Sam");
        expect(screen.queryByLabelText("Use row 3 for all names")).toBeNull();
        fireEvent.click(correctionsButton());
        fireEvent.click(screen.getByLabelText("Use row 3 for all names"));
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Ari");
        expect(screen.getByLabelText("Instructor 2")).toHaveValue("Lee");
        expect(screen.getByText(/B3 · 1 class/)).toBeVisible();
        fireEvent.change(screen.getByLabelText("Instructor 1"), { target: { value: "Kim" } });
        expect(screen.getByLabelText("A3, Ari")).toHaveAttribute("aria-pressed", "false");
        fireEvent.click(screen.getByLabelText("B2, Jo"));
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Kim");
        expect(screen.getByLabelText("Instructor 2")).toHaveValue("Jo");
        fireEvent.click(screen.getByText("Hide worksheet"));
        expect(screen.queryByLabelText("B2, Jo")).toBeNull();
        fireEvent.click(screen.getByText("Undo"));
        expect(screen.getByLabelText("Instructor 2")).toHaveValue("Lee");
        fireEvent.click(screen.getByText("Reset to auto"));
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Sam");
        expect(screen.getByLabelText("Instructor 2")).toHaveValue("Jo");
    });

    it("collapses the worksheet when replacing a schematic", async () => {
        vi.mocked(readSchematicFile).mockResolvedValueOnce([best]).mockResolvedValueOnce([other]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        upload("first.xlsx");
        fireEvent.click(await screen.findByText("Make assignment corrections"));
        upload("second.xlsx");
        await screen.findByDisplayValue("Morgan");
        expect(correctionsButton()).toBeVisible();
    });

    it("reviews the best match and imports only the confirmed worksheet", async () => {
        const onImport = vi.fn();
        vi.mocked(readSchematicFile).mockResolvedValueOnce([other, best, { name: "Notes", rows: [] }]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={onImport} />);
        upload("schedule.xlsx");
        expect(await screen.findByText(/Monday · 2 of 3/)).toBeTruthy();
        expect(screen.getByText(/Avery · 1 class/)).toBeTruthy();
        expect(screen.getByLabelText("Instructor 2")).toHaveValue("");
        expect(screen.getByText(/Ambiguous codes skipped: 345678/)).toBeTruthy();
        expect(screen.getByText(/Unrecognized codes: 999999/)).toBeTruthy();
        expect(screen.getAllByRole("option")).toHaveLength(2);
        fireEvent.click(correctionsButton());
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
        expect(correctionsButton()).toBeVisible();
        expect(onImport).not.toHaveBeenCalled();
        expect(screen.getByRole("button", { name: /Create session and continue/ })).toBeEnabled();
        fireEvent.change(screen.getByLabelText("Instructor 2"), { target: { value: "Sam" } });
        fireEvent.change(screen.getByLabelText("Instructor 3"), { target: { value: "Jo" } });
        fireEvent.click(screen.getByRole("button", { name: /Create session and continue/ }));
        expect(onImport).toHaveBeenCalledWith(expect.objectContaining({
            name: "Tuesday", columns: [{ name: "Morgan", codes: ["234567"] }],
        }), ["Morgan", "Sam", "Jo"]);
    });

    it("shows the actual class codes when two sheets have equal counts but different assignments", async () => {
        vi.mocked(readSchematicFile).mockResolvedValueOnce([
            { name: "First", rows: [["Sam", "Jo"], ["123456", "234567"]] },
            { name: "Second", rows: [["Sam", "Jo"], ["234567", "123456"]] },
        ]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        upload("assignments.xlsx");
        const worksheet = await screen.findByRole("combobox");
        fireEvent.click(screen.getByText("Class assignments"));
        expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Sam · 1 class · 123456");
        expect(screen.getByText(/blank instructor columns/)).toHaveTextContent("345678");
        fireEvent.change(worksheet, { target: { value: "1" } });
        expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Sam · 1 class · 234567");
        expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("Jo · 1 class · 123456");
    });

    it("keeps conflicting assignments visible and allows switching to a valid worksheet", async () => {
        vi.mocked(readSchematicFile).mockResolvedValueOnce([
            { name: "Conflict", rows: [["Sam"], ["123456"], ["234567"]] }, best,
        ]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        fireEvent.change(screen.getByLabelText("Instructor 1"), { target: { value: "Manual draft" } });
        upload("overlap.xlsx");
        expect(await screen.findByRole("alert")).toHaveTextContent(/123456, 234567.*separate instructor columns/);
        expect(screen.getByRole("listitem")).toHaveTextContent("Sam · 2 classes · 123456, 234567");
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Manual draft");
        expect(screen.queryByRole("button", { name: /Create session and continue/ })).toBeNull();
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Avery");
        expect(screen.getByRole("button", { name: /Create session and continue/ })).toBeEnabled();
    });

    it("keeps manual names editable through unusable uploads and requires an explicit switch before saving", async () => {
        const onImport = vi.fn();
        vi.mocked(readSchematicFile).mockRejectedValueOnce(new Error("Invalid file"))
            .mockResolvedValueOnce([{ name: "Other", rows: [["Sam"], ["987654"]] }]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={onImport} />);
        fireEvent.change(screen.getByLabelText("Instructor 1"), { target: { value: "Ari" } });
        upload("invalid.xlsx");
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Ari");
        await screen.findByText("Invalid file");
        expect(screen.queryByRole("button", { name: /Create session and continue|Save for later/ })).toBeNull();
        fireEvent.change(screen.getByLabelText("Instructor 2"), { target: { value: "Jo" } });
        upload("other.xlsx");
        await screen.findByText(/No matching classes/);
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Ari");
        expect(screen.getByLabelText("Instructor 2")).toHaveValue("Jo");
        expect(screen.queryByRole("button", { name: /Create session and continue|Save for later/ })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Use manual entry" }));
        expect(onImport).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
        expect(onImport).toHaveBeenCalledWith(undefined, ["Ari", "Jo", ""], true);
    });

    it("retries the same file after a read failure", async () => {
        const user = userEvent.setup();
        const file = new File(["Sam\n234567"], "try-again.csv", { type: "text/csv" });
        vi.mocked(readSchematicFile).mockRejectedValueOnce(new Error("Read failed")).mockResolvedValueOnce([other]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        const input = screen.getByLabelText(/Schematic file/);
        await user.upload(input, file);
        await screen.findByText("Read failed");
        await user.upload(input, file);
        await screen.findByText(/Tuesday · 1 of 3/);
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("ignores stale reads and clears previous choices when replacements fail or have no matches", async () => {
        let finish!: (sheets: SchematicSheet[]) => void;
        vi.mocked(readSchematicFile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
            .mockResolvedValueOnce([other]).mockRejectedValueOnce(new Error("Invalid file"))
            .mockResolvedValueOnce([{ name: "Empty", rows: [] }]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        upload("old.csv");
        await waitFor(() => expect(finish).toBeDefined());
        upload("new.csv");
        await screen.findByText(/Tuesday · 1 of 3/);
        await act(async () => finish([best]));
        expect(screen.getByText(/Tuesday · 1 of 3/)).toBeTruthy();
        upload("invalid.csv");
        expect(screen.queryByRole("button", { name: /Create session and continue/ })).toBeNull();
        await screen.findByText("Invalid file");
        upload("empty.csv");
        await screen.findByText(/No matching classes/);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("button", { name: /Create session and continue/ })).toBeNull();
    });
});

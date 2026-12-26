import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("SchematicUpload", () => {
    it("reviews the best match and imports only the confirmed worksheet", async () => {
        const onImport = vi.fn();
        vi.mocked(readSchematicFile).mockResolvedValueOnce([other, best, { name: "Notes", rows: [] }]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={onImport} />);
        upload("schedule.xlsx");
        expect(await screen.findByText(/Monday · 2 of 3/)).toBeTruthy();
        expect(screen.getByText(/Avery · 1 class/)).toBeTruthy();
        expect(screen.getByText(/add name next/)).toBeTruthy();
        expect(screen.getByText(/Ambiguous codes skipped: 345678/)).toBeTruthy();
        expect(screen.getByText(/Unrecognized codes: 999999/)).toBeTruthy();
        expect(screen.getAllByRole("option")).toHaveLength(2);
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
        expect(onImport).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Use schematic" }));
        expect(onImport).toHaveBeenCalledWith(expect.objectContaining({
            name: "Tuesday", columns: [{ name: "Morgan", codes: ["234567"] }],
        }));
    });

    it("shows the actual class codes when two sheets have equal counts but different assignments", async () => {
        vi.mocked(readSchematicFile).mockResolvedValueOnce([
            { name: "First", rows: [["Sam", "Jo"], ["123456", "234567"]] },
            { name: "Second", rows: [["Sam", "Jo"], ["234567", "123456"]] },
        ]);
        render(<SchematicUpload rosters={rosters} disabled={false} onImport={vi.fn()} />);
        upload("assignments.xlsx");
        const worksheet = await screen.findByRole("combobox");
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
        upload("overlap.xlsx");
        expect(await screen.findByRole("alert")).toHaveTextContent(/123456, 234567.*separate instructor columns/);
        expect(screen.getByRole("listitem")).toHaveTextContent("Sam · 2 classes · 123456, 234567");
        expect(screen.queryByRole("button", { name: "Use schematic" })).toBeNull();
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.getByRole("button", { name: "Use schematic" })).toBeEnabled();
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
        expect(screen.queryByRole("button", { name: "Use schematic" })).toBeNull();
        await screen.findByText("Invalid file");
        upload("empty.csv");
        await screen.findByText(/No matching classes/);
        expect(screen.queryByRole("alert")).toBeNull();
        expect(screen.queryByRole("button", { name: "Use schematic" })).toBeNull();
    });
});

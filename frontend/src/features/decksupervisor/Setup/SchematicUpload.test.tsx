import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readSchematicFile, type SchematicSheet } from "./schematicFile";
import SchematicUpload from "./SchematicUpload";

vi.mock("./schematicFile", () => ({ readSchematicFile: vi.fn() }));

const rosters = ["123456", "234567", "345678"].map(code => ({
    code, serviceName: "Otter", day: "", time: "", location: "", schedule: "", instructor: "", students: [],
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

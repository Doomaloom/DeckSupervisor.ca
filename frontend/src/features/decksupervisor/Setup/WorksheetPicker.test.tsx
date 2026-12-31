import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WorksheetPicker from "./WorksheetPicker";
import type { SheetMatch } from "./schematicMatch";

function fixture(): SheetMatch {
    const rows = Array.from({ length: 5000 }, () => [] as string[]);
    rows[20][1] = "  Avery  ";
    rows[21][26] = "Morgan";
    rows[4999][1] = "Quinn";
    return {
        name: "Monday", matched: 2, unmatchedCodes: [], ambiguousCodes: [],
        columns: [{ name: "Avery", codes: ["123456"] }, { name: "", codes: ["234567"] }],
        worksheet: { rows, columns: [1, 26], nameRow: 20 },
    };
}

describe("WorksheetPicker", () => {
    it("distinguishes replacing a row from changing one source, including blanks", () => {
        const onChange = vi.fn();
        render(<WorksheetPicker sheet={fixture()} sources={[null, 21]} disabled={false} onChange={onChange} />);
        expect(screen.getByRole("button", { name: "AA22, Morgan", pressed: true })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "B21, Avery" }));
        expect(onChange).toHaveBeenLastCalledWith([20, 21], 0);
        fireEvent.click(screen.getByRole("button", { name: "AA21, clear name" }));
        expect(onChange).toHaveBeenLastCalledWith([null, 20], 1);
        fireEvent.click(screen.getByRole("button", { name: "Use row 21 for all names" }));
        expect(onChange).toHaveBeenLastCalledWith([20, 20]);
    });

    it("bounds the rendered rows, jumps to the last row and resets on worksheet change", () => {
        const sheet = fixture();
        const props = { sheet, sources: [20, 20], disabled: false, onChange: vi.fn() };
        const { rerender } = render(<WorksheetPicker {...props} />);
        expect(screen.getAllByRole("row")).toHaveLength(7);
        fireEvent.change(screen.getByLabelText("Jump to row"), { target: { value: "5000" } });
        expect(screen.getByText("Quinn")).toBeTruthy();
        fireEvent.click(screen.getByText("Previous rows"));
        expect(screen.queryByText("Quinn")).toBeNull();
        fireEvent.click(screen.getByText("Next rows"));
        expect(screen.getByText("Quinn")).toBeTruthy();
        rerender(<WorksheetPicker {...props} sheet={{ ...sheet, name: "Tuesday" }} disabled />);
        fireEvent.click(screen.getByRole("button", { name: "Use row 21 for all names", pressed: true }));
        fireEvent.click(screen.getByText("Avery"));
        expect(props.onChange).not.toHaveBeenCalled();
    });
});

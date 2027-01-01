import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { WeekPicker } from "./WeekPicker";

it("keeps the location, time and supervisor across days and exposes every shift", () => {
    const saturday = { id: "1", pool: "East", name: "Sam", day: "Saturday", period: "PM", time: "2–5" };
    const sunday = { ...saturday, id: "2", day: "Sunday" };
    const rows = [saturday, { ...saturday, id: "3", name: "Kim" }, { ...sunday, id: "4", pool: "West" },
        { ...sunday, id: "5", period: "AM" }, { ...sunday, id: "6", name: "Kim" }, sunday];
    const pick = vi.fn();
    render(<WeekPicker row={saturday} rows={rows} pick={pick} />);
    expect(screen.getByRole("button", { name: "Friday" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Kim/ }));
    expect(pick).toHaveBeenCalledWith(rows[1]);
    fireEvent.click(screen.getByRole("button", { name: "Sunday" }));
    expect(pick).toHaveBeenLastCalledWith(sunday);
});

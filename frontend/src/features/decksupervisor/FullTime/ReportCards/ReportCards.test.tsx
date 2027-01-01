import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { reviewSession } from "../reviews";
import ReportCards from ".";
import { instructors, summarize } from "./totals";

function session(id: string, levels: Record<string, number> | null) {
    return reviewSession({
        id, season: "Fall", year: 2026, centre_id: id, centre_name: id,
        supervisor: "Lee", responsible: false, weekday: 7, start_date: "2026-09-13", end_date: "2026-12-06",
        start_time: "12:00", end_time: "13:00",
        assignments: [{ instructorId: id, classIds: [id], lane: 0, order: 0 }],
        instructors: [{ id, account_id: "linked", display_name: "River", position: 1 }],
        classes: [{ id, code: "42", level: "Private", start_time: "12:00", end_time: "12:30",
            session_instructor_id: id, levels }],
    });
}

it("traces eight levels to two locations once and refreshes after a roster change", () => {
    const east = session("East", { Splash1: 1, Splash2: 2, Splash3: 3, Splash4: 4 });
    const west = session("West", { Splash5: 5, Splash6: 6, Splash7: 7, Splash8: 8 });
    west.changed = true;
    west.classes[0].teacher = "Riv";
    const { rerender } = render(<ReportCards rows={[east, east, west]} />);
    fireEvent.click(screen.getByRole("button", { name: /River 36 cards/ }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getAllByRole("term")).toHaveLength(8);
    fireEvent.click(dialog.getByText("View source sessions"));
    expect(dialog.getByText(/East · Sunday/)).toBeVisible();
    expect(dialog.getByText("10 cards")).toBeVisible();
    expect(dialog.getByText(/West · Sunday/)).toBeVisible();
    expect(dialog.getByText("26 cards")).toBeVisible();
    expect(dialog.getByText("Roster changed since last refresh").closest("section")).toHaveTextContent("West");
    fireEvent.click(dialog.getByText("Close"));
    rerender(<ReportCards rows={[east, session("West", { Splash1: 1 })]} />);
    expect(screen.getByText("11 cards")).toBeVisible();
});

it("keeps blank linked slots together, separate from a genuinely unassigned class", () => {
    const east = session("East", { Splash1: 2 });
    east.instructors[0].display_name = " ";
    east.classes.push({ ...east.classes[0], id: "free", levels: { Splash2: 3 } });
    const blank = reviewSession(east);
    const west = session("West", { Splash3: 4 });
    const { rerender } = render(<ReportCards rows={[blank]} />);
    expect(screen.getByRole("button", { name: "Linked instructor 2 cards" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Unassigned 3 cards" })).toBeVisible();
    rerender(<ReportCards rows={[blank, west]} />);
    expect(screen.getByRole("button", { name: "River 6 cards" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Unassigned 3 cards" })).toBeVisible();
});

it("distinguishes empty, zero, unavailable, partial and provisional counts", () => {
    const zero = session("East", {});
    const missing = session("West", null);
    const { rerender } = render(<ReportCards rows={[{ ...zero, classes: [] }]} />);
    expect(screen.getByText(/No classes/)).toBeVisible();
    rerender(<ReportCards rows={[missing]} />);
    expect(screen.getByText("Unavailable")).toBeVisible();
    rerender(<ReportCards rows={[zero]} />);
    expect(screen.getByText("0 cards")).toBeVisible();
    expect(screen.queryByText("Partial")).toBeNull();
    rerender(<ReportCards rows={[zero, { ...missing, assignments: null }]} />);
    expect(screen.getByText("Partial · Provisional")).toBeVisible();
});

it("separates ambiguous unlinked instructors, leaving unassigned classes last", () => {
    const row = session("East", { Splash1: 1 });
    row.instructors = ["a", "b"].map(id => ({ ...row.instructors[0], id, account_id: null }));
    row.classes = ["a", "b", null].map((instructorId, i) => ({
        ...row.classes[0], id: String(i), instructorId, teacher: instructorId ? "River" : "Unassigned",
    }));
    const teachers = instructors([row]);
    expect(teachers.map(t => t.name)).toEqual(["River", "River (2)", "Unassigned"]);
    for (const teacher of teachers) expect(summarize(teacher.sources.get("East")!.courses).total).toBe(1);
});

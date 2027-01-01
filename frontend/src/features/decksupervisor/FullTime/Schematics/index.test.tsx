import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ManagedSession } from "../../../../lib/api/sessions/managedReviews";
import { reviewSession, type ReviewClass } from "../reviews";
import Schematics from "./index";

vi.mock("../Rosters/ClassRosterDialog", () => ({
    ClassRosterDialog: ({ course, close }: { course: ReviewClass; close: () => void }) =>
        <button onClick={close}>Close roster {course.id}</button>,
}));

const session: ManagedSession = {
    id: "morning", season: "Fall", year: 2026, centre_id: "west", centre_name: "West",
    supervisor: "Kim", responsible: false, weekday: 6, start_date: "2026-09-12", end_date: "2026-12-05",
    start_time: "09:05:00", end_time: "10:00:00",
    instructors: [{ id: "m", account_id: null, display_name: "Mina", position: 1 }],
    assignments: [{ instructorId: "m", lane: 0, order: 0, classIds: ["a"] }],
    classes: ["a", "b"].map((id, i) => ({
        id, code: "K" + i, level: "Splash 1", start_time: "09:05", end_time: "09:35",
        session_instructor_id: "m", levels: i ? null : {},
    })),
};

it("inspects saved placements, including omitted classes, with no editing controls", () => {
    render(<Schematics row={reviewSession(session)} />);
    expect(screen.getByText(/West · Saturday 9:05 AM/)).toBeTruthy();
    expect(screen.getByText(/Kim · Saved schematic/)).toBeTruthy();
    expect(screen.getByText("Unassigned")).toBeTruthy();
    expect(screen.getByText("Mina")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText("Add column")).toBeNull();
    const missing = screen.getByRole("button", { name: /K1 Unavailable/ });
    fireEvent.keyDown(missing, { key: "Enter" });
    fireEvent.click(screen.getByText("Close roster b"));
    fireEvent.click(screen.getByRole("button", { name: /K0 0 of 6/ }));
    fireEvent.click(screen.getByText("Close roster a"));
});

it("keeps an empty instructor column and labels the linked instructor on the populated column", () => {
    const row = reviewSession({
        ...session,
        instructors: [...session.instructors, { id: "j", display_name: " ", account_id: "linked", position: 2 }],
        assignments: [{ instructorId: "m" }, { instructorId: "j", classIds: ["a"], order: 1 }],
    });
    expect(row.classes[0].teacher).toBe("Linked instructor");
    render(<Schematics row={row} />);
    expect(screen.getByText("Mina")).toBeVisible();
    expect(screen.getByText("Linked instructor")).toBeVisible();
    expect(screen.getByText("1 unassigned")).toBeVisible();
    expect(screen.getByRole("button", { name: /K0 0 of 6/ })).toBeVisible();
});

it("keeps simultaneous roster classes visible and clears dialogs when the shift changes", () => {
    const { rerender } = render(<Schematics row={reviewSession({ ...session, assignments: null })} />);
    expect(screen.getByText(/Missing schematic/)).toBeTruthy();
    expect(screen.getAllByText("Mina")).toHaveLength(2);
    expect(screen.getByText(/2 overlapping classes/)).toBeTruthy();
    fireEvent.click(screen.getByText("View classes"));
    fireEvent.click(within(screen.getByRole("dialog")).getByText(/Splash 1 · K1/));
    fireEvent.click(screen.getByText("Close roster b"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    rerender(<Schematics row={reviewSession({ ...session, id: "afternoon", supervisor: "Ali",
        start_time: "14:00", end_time: "15:00", classes: [], assignments: null })} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(/Ali · Missing schematic/)).toBeTruthy();
    expect(screen.getByText("No classes in this session.")).toBeTruthy();
});

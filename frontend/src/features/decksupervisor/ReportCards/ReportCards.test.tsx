import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearParticipantStorage } from "../../../lib/storage/participantStorage";
import { setStudentsForDay } from "../../../lib/storage/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import ReportCardsPage from "./ReportCards.component";

const state = vi.hoisted(() => ({
    auth: { isGuest: true, user: null as { id: string } | null },
    day: "Mo",
    sessionId: "guest-1",
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => state.auth }));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: state.day }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => ({ sessionId: state.sessionId }) }));

const student = {
    id: "student", service_name: "Splash 2", code: "123", day: "Mo", time: "09:00-09:30",
    location: "Pool", schedule: "Morning", name: "Guest swimmer", phone: "",
    instructor: "Coach A", level: "Splash 3", waitlist: false,
};
beforeEach(() => {
    setStorageScope("guest");
    state.auth = { isGuest: true, user: null };
    state.day = "Mo";
    state.sessionId = "guest-1";
    vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
    clearParticipantStorage();
    vi.unstubAllGlobals();
});

it("shows day and roster prompts for guests without making a request", () => {
    state.day = "";
    const view = render(<ReportCardsPage />);
    expect(screen.getByRole("heading", { name: "Report Cards" })).toBeVisible();
    expect(screen.getByText("Select a day to see report card counts.")).toBeVisible();
    state.day = "Mo";
    view.rerender(<ReportCardsPage />);
    expect(screen.getByText("No students found for this day.")).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
});

it("follows the local schematic and level edits for the selected session, excluding the waitlist", () => {
    const view = render(<ReportCardsPage />);
    act(() => setStudentsForDay("Mo", [student, { ...student, id: "waiting", instructor: "Waiting", waitlist: true }], "guest-1"));
    expect(screen.getByRole("heading", { name: "Total 1" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Total for Coach A: 1" })).toHaveTextContent("Total 1");
    expect(screen.queryByRole("button", { name: "Review and save" })).toBeNull();
    screen.getByText(/Day totals by level/).click();
    expect(screen.getByText("Coach A")).toBeVisible();
    expect(screen.queryByText("Waiting")).toBeNull();
    expect(screen.getAllByText("Splash 3")).toHaveLength(2);
    act(() => setStudentsForDay("Mo", [{ ...student, instructor: "Coach B" }], "guest-2"));
    expect(screen.queryByText("Coach B")).toBeNull();
    state.sessionId = "guest-2";
    view.rerender(<ReportCardsPage />);
    expect(screen.getByText("Coach B")).toBeVisible();
    expect(screen.queryByText("Coach A")).toBeNull();
    act(() => setStudentsForDay("Mo", [{ ...student, instructor: "", level: "Splash 4" }], "guest-2"));
    expect(screen.getByText("Unassigned")).toBeVisible();
    expect(screen.getAllByText("Splash 4")).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
});

it("keeps a guest roster hidden when account access is unavailable", () => {
    setStudentsForDay("Mo", [student], "guest-1");
    state.auth = { isGuest: false, user: { id: "signed-in" } };
    render(<ReportCardsPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Report card counts are unavailable");
    expect(screen.queryByText("Coach A")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});

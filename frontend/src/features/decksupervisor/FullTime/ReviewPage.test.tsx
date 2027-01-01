import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { managedReviews, type ManagedSession } from "../../../lib/api/sessions/managedReviews";
import ReviewPage from "./ReviewPage";

const access = vi.hoisted(() => ({ accountId: "viewer", designations: ["east", "west"] }));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ user: { id: access.accountId }, capabilities: access }),
}));
vi.mock("../../../state/api/sessions/sessionsScope", () => ({ useSessionGeneration: () => 1 }));
vi.mock("../../../lib/api/sessions/managedReviews", () => ({ managedReviews: vi.fn() }));

beforeEach(() => {
    access.designations = ["east", "west"];
});

function sample(key: string, count: number, period: "AM" | "PM" = "AM"): ManagedSession {
    const start = period === "AM" ? "08:00" : "14:00";
    return {
        id: key, supervisor: "Sam", supervisor_key: key, responsible: false,
        centre_id: "east", centre_name: "East", season: "Spring", year: 2026,
        start_date: "2026-03-01", end_date: "2026-05-31", weekday: 6,
        start_time: start, end_time: period === "AM" ? "09:00" : "15:00", assignments: null,
        instructors: [{ id: "j", display_name: "Jordan", account_id: "linked", position: 1 }],
        classes: [{ id: key, code: key, level: "Splash 1", start_time: start, end_time: period === "AM" ? "08:30" : "14:30",
            session_instructor_id: "j", levels: { "Splash 1": count } }],
    };
}

it("filters supervisors with the same name independently, refreshes totals and clears a revoked scope", async () => {
    vi.mocked(managedReviews)
        .mockResolvedValueOnce({ sessions: [sample("one", 3), sample("two", 4)] })
        .mockResolvedValueOnce({ sessions: [sample("one", 5), sample("two", 4)] })
        .mockResolvedValueOnce({ sessions: [] });
    const page = render(<ReviewPage page="Report Cards" />);
    expect(await screen.findByText("7 cards")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByRole("option", { name: "Sam (2)" })).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Supervisor" }), { target: { value: "one" } });
    expect(screen.getByText("3 cards")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("5 cards")).toBeVisible();
    expect(await screen.findByText(/changed in 1 session/)).toBeVisible();
    access.designations = ["west"];
    page.rerender(<ReviewPage page="Report Cards" />);
    expect(screen.queryByText("5 cards")).toBeNull();
    expect(await screen.findByText(/No active swimming sessions/)).toBeVisible();
});

it("keeps the selected Saturday shift when changing locations and falls back to the same weekday", async () => {
    const west = { centre_id: "west", centre_name: "West" };
    vi.mocked(managedReviews).mockResolvedValueOnce({ sessions: [
        { ...sample("east-am", 2), supervisor: "Jo", assignments: [] },
        { ...sample("east-pm", 3, "PM"), supervisor: "Lee", assignments: [{ instructorId: "j", classIds: ["east-pm"] }] },
        { ...sample("west-mon", 4), supervisor: "Pat", ...west, weekday: 1 },
        { ...sample("west-am", 5), supervisor: "Kim", ...west },
        { ...sample("west-pm", 6, "PM"), supervisor: "Mel", ...west },
        { ...sample("east-mon", 7), supervisor: "Ari", weekday: 1 },
    ] });
    render(<ReviewPage page="Schematics" />);
    fireEvent.click(await screen.findByRole("button", { name: "Saturday" }));
    expect(screen.getByText(/Jo · Saved schematic/)).toBeVisible();
    expect(screen.getByText("1 unassigned")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Lee/ }));
    expect(screen.getByText(/Lee · Saved schematic/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Location" }), { target: { value: "west" } });
    expect(screen.getByText(/Mel · Missing schematic/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Saturday" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Time" }), { target: { value: "AM" } });
    expect(screen.getByText(/Kim · Missing schematic/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Monday" }));
    expect(screen.getByText(/Pat · Missing schematic/)).toBeVisible();
});

import { StrictMode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import { setStorageScope } from "../../../lib/storage/storageScope";
import LessonPlans from "./LessonPlans.component";

vi.mock("../session/useInstructorClasses", () => {
    const classes = ["A", "B"].map(id => ({
        id, code: id, level: "Splash 1", start_time: "09:00", end_time: "09:30", instructor: "Teacher",
    }));
    const session = { id: "s", weeks: ["2099-01-01", "2099-01-08"] };
    return { default: () => ({ supportsSnapshot: true, loading: false, classes, session, sessionId: "s" }) };
});
afterEach(() => {
    setStorageScope("guest");
    vi.unstubAllGlobals();
});

it("switches classes and weeks using one read, then saves once against the correct revision", async () => {
    setStorageScope("teacher");
    const backend = installFakeBackend();
    const plan = {
        session_id: "s", class_id: "B", week: "2099-01-08", revision: 7,
        rows: [{ skill: "", activity: "Floating", location: "Lane", duration: 5 }],
    };
    backend.route("POST /api/instructor/sessions/s/plans/read", () => jsonResponse({ plans: [plan], rosters: [] }));
    backend.route("PUT /api/instructor/sessions/s/classes/B/plans/2099-01-08", () => jsonResponse({
        plan: { ...plan, revision: 8, rows: [{ ...plan.rows[0], activity: "Glide" }] },
    }));
    const router = createMemoryRouter([{ path: "/", element: <LessonPlans /> }]);
    render(<StrictMode><RouterProvider router={router} /></StrictMode>);
    await screen.findByRole("button", { name: "Add activity" });
    fireEvent.click(screen.getByRole("button", { name: /Splash 1 · B/ }));
    await screen.findByRole("button", { name: "Add activity" });
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    const activity = await screen.findByLabelText("Activity / drill 1");
    expect(activity).toHaveValue("Floating");
    expect(backend.calls).toHaveLength(1);
    fireEvent.change(activity, { target: { value: "Glide" } });
    await vi.waitFor(() => expect(backend.calls).toHaveLength(2));
    expect(backend.calls[1].method).toBe("PUT");
    expect(new Headers(backend.fetchMock.mock.calls[1][1]?.headers).get("X-Lesson-Plan-Revision")).toBe("7");
});

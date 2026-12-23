import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import LessonPlans from "./LessonPlans.component";

vi.mock("../session/useInstructorClasses", () => {
    const classes = [
        {
            id: "one",
            code: "101",
            level: "Splash 1",
            start_time: "09:00",
            end_time: "09:30",
            instructor: "Teacher",
        },
        {
            id: "two",
            code: "102",
            level: "Splash 1",
            start_time: "09:30",
            end_time: "10:00",
            instructor: "Teacher",
        },
    ];
    const session = { id: "session", weeks: ["2099-01-01", "2099-01-08"] };
    return {
        default: () => ({
            loading: false,
            error: "",
            sessionId: "session",
            classes,
            session,
            refresh: vi.fn(),
        }),
    };
});

beforeEach(() => setStorageScope("teacher"));
afterEach(() => {
    cleanup();
    setStorageScope("guest");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it.each(["week", "class"])(
    "honours discard on a %s switch without flushing the old draft",
    async (target) => {
        const backend = installFakeBackend();
        const plans = [
            ["one", "2099-01-01", "Original"],
            ["one", "2099-01-08", "Next week"],
            ["two", "2099-01-01", "Other class"],
        ].map(([class_id, week, activity]) => ({
            session_id: "session",
            class_id,
            week,
            revision: 1,
            rows: [{ skill: "", activity, location: "Lane", duration: 5 }],
        }));
        backend.route("POST /api/instructor/sessions/session/plans/read", () =>
            jsonResponse({ plans, rosters: [] }),
        );
        render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <LessonPlans /> }])} />);
        const activity = await screen.findByLabelText("Activity / drill 1");
        expect(activity).toHaveValue("Original");
        vi.useFakeTimers();
        fireEvent.change(activity, { target: { value: "Discard this change" } });
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        const selectTarget = () =>
            target === "week"
                ? screen.getByRole("button", { name: "Next week" })
                : screen.getByRole("button", { name: /Splash 1 · 102/ });
        fireEvent.click(selectTarget());
        expect(confirm).toHaveBeenCalled();
        expect(screen.getByLabelText("Activity / drill 1")).toHaveValue("Discard this change");
        confirm.mockReturnValue(true);
        fireEvent.click(selectTarget());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(screen.getByLabelText("Activity / drill 1")).toHaveValue(
            target === "week" ? "Next week" : "Other class",
        );
        expect(backend.calls).toHaveLength(1);
        expect(backend.calls[0].method).toBe("POST");
    },
);

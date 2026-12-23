import { act, render, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT "instructor-draft" window event (boolean detail) from the lesson editor.
import { useLessonEditorLogic } from "./LessonEditor.logic";

const api = vi.hoisted(() => ({ loadPlan: vi.fn(), saveLessonPlan: vi.fn() }));
vi.mock("../../../../lib/serverApi", () => api);

const row = { skill: "Fake skill", activity: "Fake activity", location: "Lane", duration: 5 };
let details: unknown[];
let logic: ReturnType<typeof useLessonEditorLogic>;
const listener = (e: Event) => details.push((e as CustomEvent).detail);

function Probe() {
    logic = useLessonEditorLogic({ loadPlan: api.loadPlan, sessionId: "s1", classId: "c1", week: "2026-10-05", level: "", lessonDuration: 30 });
    return null;
}
function mount() {
    const router = createMemoryRouter([{ path: "/", element: <Probe /> }]);
    return render(<RouterProvider router={router} />);
}

beforeEach(() => {
    details = [];
    window.addEventListener("instructor-draft", listener);
    api.loadPlan.mockReset().mockResolvedValue({ plan: { rows: [row], curriculum_level: null } });
    api.saveLessonPlan.mockReset().mockResolvedValue({});
});
afterEach(() => {
    window.removeEventListener("instructor-draft", listener);
    vi.restoreAllMocks();
});

describe("instructor-draft event", () => {
    it("announces false on mount, true when the plan becomes dirty, false after the autosave, and false on unmount", async () => {
        const view = mount();
        await waitFor(() => expect((logic as { view: string }).view).toBe("ready"));
        expect(details.every((d) => typeof d === "boolean")).toBe(true);
        expect(details).toEqual([false]);

        await act(async () => (logic as { edit: (i: number, p: object) => void }).edit(0, { duration: 10 }));
        expect(details[details.length - 1]).toBe(true);
        expect(details.filter((d) => d === true)).toHaveLength(1);

        await waitFor(() => expect(api.saveLessonPlan).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(details[details.length - 1]).toBe(false));
        expect(api.saveLessonPlan.mock.calls[0].slice(0, 3)).toEqual(["s1", "c1", "2026-10-05"]);

        // Each dirty change first runs the previous effect's cleanup (false), then announces the new value.
        expect(details).toEqual([false, false, true, false, false]);
        view.unmount();
        expect(details).toEqual([false, false, true, false, false, false]);
    });

    it("unmounting while dirty clears the draft flag with a final false", async () => {
        api.saveLessonPlan.mockReturnValue(new Promise(() => {}));
        const view = mount();
        await waitFor(() => expect((logic as { view: string }).view).toBe("ready"));
        await act(async () => (logic as { edit: (i: number, p: object) => void }).edit(0, { duration: 10 }));
        expect(details[details.length - 1]).toBe(true);
        view.unmount();
        expect(details[details.length - 1]).toBe(false);
    });
});

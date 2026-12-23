import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearParticipantStorage } from "../../../lib/storage/participantStorage";
import { getScheduleForDay, getStudentsForDay, setStudentsForDay } from "../../../lib/storage/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import SchematicPage from "./Schematic.component";

const guest = vi.hoisted(() => ({
    auth: { isGuest: true, user: null as { id: string } | null },
    current: {
        access: { mode: "guest" }, loading: false, sessionId: "local",
        session: { id: "local", instructors: [{ id: "a", name: "Sam" }, { id: "b", name: "Sam" }] },
    },
    prefetch: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => guest.auth }));
vi.mock("../../../app/providers/DayContext", () => ({ useDay: () => ({ selectedDay: "Mo" }) }));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => guest.current }));
vi.mock("../Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: guest.prefetch }));
vi.mock("../../../lib/cache/printPdfCache", () => ({ invalidateCachedSchematicPdfs: async () => {} }));

beforeEach(() => {
    setStorageScope("guest");
    guest.auth = { isGuest: true, user: null };
    vi.stubGlobal("fetch", vi.fn());
    setStudentsForDay("Mo", [{
        id: "1", service_name: "Swimmer 1", code: "0123", day: "Mo", time: "09:00-09:30",
        location: "Pool", schedule: "Morning", name: "Guest Swimmer", phone: "",
        instructor: "", level: "Swimmer 1", waitlist: false,
    }], "local");
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearParticipantStorage();
    sessionStorage.clear();
});

function renderPage() {
    const router = createMemoryRouter([
        { path: "/schematic", element: <SchematicPage /> },
        { path: "/rosters", element: <p>Rosters page</p> },
    ], { initialEntries: ["/schematic"] });
    const view = render(<RouterProvider router={router} />);
    return { router, view };
}

it("saves a guest assignment locally and restores the selected instructor even with duplicate names", async () => {
    const { view } = renderPage();
    expect(await screen.findByText("0123")).toBeVisible();
    const select = screen.getByRole("combobox");
    fireEvent.change(select, { target: { value: "b" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));
    await waitFor(() => expect(guest.prefetch).toHaveBeenCalledWith(expect.objectContaining({ day: "Mo", sessionId: "local" })));
    expect(getScheduleForDay("Mo")).toMatchObject({ codes: ["0123"], instructorIds: ["b"], instructors: ["Sam"] });
    expect(getStudentsForDay("Mo", "local")[0].instructor).toBe("Sam");
    view.unmount();
    renderPage();
    expect(await screen.findByDisplayValue("Sam (Instructor 2)")).toHaveValue("b");
    expect(fetch).not.toHaveBeenCalled();
});

it("asks before navigating away or refreshing with unsaved guest edits", async () => {
    const { router } = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Add column" }));
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => { await router.navigate("/rosters"); });
    expect(confirm).toHaveBeenCalledWith("Discard unsaved schematic changes?");
    expect(screen.getByText("0123")).toBeVisible();

    confirm.mockReturnValue(true);
    await act(async () => { await router.navigate("/rosters"); });
    expect(await screen.findByText("Rosters page")).toBeVisible();
});

it("leaves an unchanged guest schedule without prompting", async () => {
    const { router } = renderPage();
    const confirm = vi.spyOn(window, "confirm");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    await act(async () => { await router.navigate("/rosters"); });
    expect(await screen.findByText("Rosters page")).toBeVisible();
    expect(confirm).not.toHaveBeenCalled();
});

it("keeps the guest roster hidden when signed-in access is unavailable", () => {
    guest.auth = { isGuest: false, user: { id: "signed-in" } };
    renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("Session data is unavailable.");
    expect(screen.queryByText("0123")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save Schedule" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});

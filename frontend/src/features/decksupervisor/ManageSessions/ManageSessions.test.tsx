import { MemoryRouter, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DayProvider } from "../../../app/providers/DayContext";
import { setCsvImportDatasetForSession } from "../../../lib/storage/csvImportDatasetStorage";
import { getExtractedClassesForSession, setExtractedClassesForSession } from "../../../lib/storage/extractedClassesStorage";
import { clearParticipantStorage } from "../../../lib/storage/participantStorage";
import {
    getCurrentSessionId, loadSessions, saveSessions, setCurrentSessionId, type StoredSessionEntry,
} from "../../../lib/storage/sessionStorage";
import {
    getInstructorCoursesForDay, getScheduleForDay, getStudentsForDay,
    setScheduleForDay, setStudentsForDay,
} from "../../../lib/storage/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { act, customRender, fireEvent, screen } from "../../../test/render";
import type { ExtractedClass } from "../../../types/app";
import ManageSessionsPage from "./ManageSessions.component";

const mocks = vi.hoisted(() => ({ useAuth: vi.fn(), fetch: vi.fn() }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: mocks.useAuth }));

const session: StoredSessionEntry = {
    id: "guest-1", sessionDay: "Tu", sessionSeason: "Winter", sessionYear: 2026,
    startDate: "2026-01-06", endDate: "2026-03-03", location: "Pool", sourceLocations: ["Pool"],
    instructors: [{ id: "row-a", name: "Alex" }], rosterFileName: "example.csv",
};
const lesson: ExtractedClass = {
    sessionKey: "s", dayOfWeek: "Tu", sessionSeason: "Winter", sessionYear: 2026,
    courseCode: "100", serviceName: "Splash", location: "Pool", startTime24: "09:00",
    endTime24: "10:00", durationMinutes: 60, studentCount: 1, waitlistCount: 0,
};

function renderPage() {
    return customRender(
        <MemoryRouter initialEntries={["/manage-sessions"]}>
            <DayProvider>
                <Routes>
                    <Route path="/manage-sessions" element={<ManageSessionsPage />} />
                    <Route path="/" element={<div>Guest Home</div>} />
                </Routes>
            </DayProvider>
        </MemoryRouter>,
    );
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
    sessionStorage.clear();
    clearParticipantStorage();
    setStorageScope("guest");
    saveSessions([session]);
    setCurrentSessionId(session.id);
    mocks.useAuth.mockReturnValue({ isGuest: true, user: null, loading: false });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("loads guest times from local classes and saves instructor changes across the schedule and roster", async () => {
    setExtractedClassesForSession(session.id, [lesson]);
    setScheduleForDay("Tu", { instructors: ["Alex"], codes: ["100"], instructorIds: ["row-a"] });
    setStudentsForDay("Tu", [{
        id: "student-1", service_name: "Splash", code: "100", day: "Tu", time: "09:00",
        location: "Pool", schedule: "", name: "Student", phone: "", instructor: "Alex",
        level: "Splash", waitlist: false,
    }], session.id);
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByLabelText("Session Start Time")).toHaveValue("09:00");
    expect(screen.getByLabelText("Session End Time")).toHaveValue("10:00");
    expect(screen.getByText("Roster: example.csv")).toBeVisible();
    expect(screen.queryByLabelText("Team")).toBeNull();
    expect(screen.queryByLabelText(/Account email/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Classes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    const input = screen.getByLabelText("Instructor 1 name");
    await user.clear(input);
    await user.type(input, "Morgan");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Session updated.")).toBeVisible();
    expect(loadSessions()[0]).toMatchObject({
        sessionStartTime24: "09:00", sessionEndTime24: "10:00",
        instructors: [{ id: "row-a", name: "Morgan" }],
    });
    expect(getExtractedClassesForSession(session.id)).toEqual([lesson]);
    expect(getScheduleForDay("Tu")).toMatchObject({ instructors: ["Morgan"], codes: ["100"] });
    expect(getInstructorCoursesForDay("Tu")?.instructors).toEqual([{ name: "Morgan", codes: ["100"] }]);
    expect(getStudentsForDay("Tu", session.id)[0].instructor).toBe("Morgan");
    expect(mocks.fetch).not.toHaveBeenCalled();
});

it("blocks duplicate instructor names and removing a scheduled location", async () => {
    const user = userEvent.setup();
    saveSessions([{
        ...session, sourceLocations: ["Pool", "Annex"], instructors: [{ name: "Alex" }, { name: "Blair" }],
    }]);
    setCsvImportDatasetForSession(session.id, {
        fileName: "guest.csv", importedAt: "2026-01-01", candidates: [], rostersByCandidate: {},
        classesBySession: { s: [lesson, { ...lesson, courseCode: "200", location: "Annex" }] },
    });
    setScheduleForDay("Tu", { instructors: ["Alex"], codes: ["100"] });
    renderPage();
    const input = screen.getByLabelText("Instructor 2 name");
    fireEvent.change(input, { target: { value: "Alex" } });
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText(/Two instructors are named/)).toBeVisible();
    expect(loadSessions()[0].instructors[1].name).toBe("Blair");
    fireEvent.change(input, { target: { value: "Blair" } });
    await user.click(screen.getByRole("button", { name: "Pool ×" }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText(/already placed in the schematic/)).toBeVisible();
    expect(loadSessions()[0].sourceLocations).toEqual(["Pool", "Annex"]);
    expect(mocks.fetch).not.toHaveBeenCalled();
});

it("autosaves only the active session after changing selection", async () => {
    vi.useFakeTimers();
    const other = { ...session, id: "guest-2", location: "Annex" };
    saveSessions([session, other]);
    renderPage();
    fireEvent.change(screen.getByLabelText("Display Location"), { target: { value: "Old draft" } });
    act(() => setCurrentSessionId(other.id));
    expect(screen.getByLabelText("Display Location")).toHaveValue("Annex");
    fireEvent.change(screen.getByLabelText("Display Location"), { target: { value: "North" } });
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(loadSessions().map((row) => row.location)).toEqual(["Pool", "North"]);
    expect(mocks.fetch).not.toHaveBeenCalled();
});

it("deletes only the confirmed guest session and returns Home", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Delete Session" }));
    expect(loadSessions()).toEqual([session]);
    await user.click(screen.getByRole("button", { name: "Delete Session" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Guest Home")).toBeVisible();
    expect(loadSessions()).toEqual([]);
    expect(getCurrentSessionId()).toBe("");
    expect(mocks.fetch).not.toHaveBeenCalled();
});

it.each([
    { loading: true },
    { capabilities: undefined },
    { profile: { id: "other" } },
    { capabilities: { accountId: "other", roles: [], designations: [], emailConfirmed: true } },
    { capabilities: { accountId: "user-1", roles: [], designations: [], emailConfirmed: false } },
    { isGuest: true },
])("keeps guest data hidden and skips requests for an unverified account (%o)", (state) => {
    mocks.useAuth.mockReturnValue({
        user: { id: "user-1" }, isGuest: false, profile: { id: "user-1" },
        capabilities: { accountId: "user-1", roles: [], designations: [], emailConfirmed: true },
        workflowCapabilities: { supervisor: true, instructor: false },
        ...state,
    });
    renderPage();
    expect(screen.getByRole(state.loading ? "status" : "alert")).toBeVisible();
    expect(screen.queryByText("Roster: example.csv")).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
});

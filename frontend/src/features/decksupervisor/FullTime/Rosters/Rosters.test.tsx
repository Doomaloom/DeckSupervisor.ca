import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { customRostersApi } from "../../../../lib/serverApi";
import { managedReviews } from "../../../../lib/api/sessions/managedReviews";
import ReviewPage from "../ReviewPage";
import { reviewSession } from "../reviews";
import { csvNames } from "./csvNames";
import Rosters from ".";

const workspace = {
    accountId: "viewer",
    isLocked: false,
    listRosterHandles: async (workId: string) => [{ workId }],
    loadRoster: async ({ workId }: { workId: string }) => ({
        sessionId: workId,
        students: [
            { class_id: workId + "-1", code: "42", name: "Ali " + workId, enrolment_id: "a", level: "Swimmer 1" },
            { class_id: workId + "-1", code: "42", name: "Kay " + workId, enrolment_id: "b", manual: true, level: "Swimmer 2" },
            { class_id: workId + "-1", code: "42", name: "Waiting", waitlist: true },
            { class_id: "other", code: "42", name: "Other class" },
        ],
    }),
    onClear: vi.fn((_callback: () => void) => () => {}),
};
vi.mock("../../Rosters/hooks/useRosterIdentity", () => ({
    useRosterIdentity: () => ({ accountId: "viewer", locked: false, workspace }),
}));
const access = vi.hoisted(() => ({ accountId: "viewer", roles: ["East", "West"] }));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ user: { id: access.accountId }, capabilities: access }),
}));
vi.mock("../../../../state/api/sessions/sessionsScope", () => ({ useSessionGeneration: () => 1 }));
vi.mock("../../../../lib/api/sessions/managedReviews", () => ({ managedReviews: vi.fn() }));
afterEach(() => {
    vi.restoreAllMocks();
    workspace.accountId = "viewer";
    access.roles = ["East", "West"];
});

function session(id: string, responsible = false) {
    return reviewSession({
        id, season: "Fall", year: 2026, centre_id: id, centre_name: id, supervisor: "Lee", responsible,
        weekday: 7, start_date: "2026-09-13", end_date: "2026-12-06", start_time: "12:00", end_time: "13:00",
        assignments: null, instructors: [{ id: "m", display_name: "Mina", position: 1, account_id: null }],
        classes: [{ id: id + "-1", code: "42", level: "Private", start_time: "12:00", end_time: "12:30",
            session_instructor_id: "m", levels: { "Swimmer 1": 1, "Swimmer 2": 1 } }],
    });
}

it("isolates family and custom group membership by shift, permission and enrollment", async () => {
    const east = session("East"), west = session("West", true);
    const rows = [east, west];
    const list = vi.spyOn(customRostersApi, "review").mockResolvedValueOnce({ groups: [] }).mockResolvedValue({ groups: [{
        id: "g", session_id: "West", label: "Blue group", class_ids: ["West-1"], enrolment_ids: ["a"], revision: 1,
    }] });
    const { rerender } = render(<Rosters row={east} rows={rows} query="" />);
    expect(list).toHaveBeenCalledWith("East", expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: /Private/ }));
    expect(await screen.findByText("Kay East")).toBeVisible();
    expect(screen.getByText(/Family member/)).toBeVisible();
    expect(screen.queryByText(/Waiting|Other class/)).toBeNull();
    fireEvent.click(screen.getByText("Close"));
    rerender(<Rosters row={west} rows={rows} query="" />);
    fireEvent.click(await screen.findByText("Blue group"));
    expect(await screen.findByText("Ali West")).toBeVisible();
    expect(screen.queryByText(/Kay West|Kay East/)).toBeNull();
    act(() => workspace.onClear.mock.calls.at(-1)![0]());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("West · Sunday")).toBeVisible();
    expect(list).toHaveBeenCalledWith("West", expect.any(AbortSignal));
});

it("shows only authorized coverage groups and invalidates an open group when the same session refreshes", async () => {
    const row = session("West");
    const group = { id: "g", session_id: "West", label: "Cover group", class_ids: ["West-1"], enrolment_ids: ["a"], revision: 1 };
    vi.spyOn(customRostersApi, "review").mockResolvedValueOnce({ groups: [
        group, { ...group, id: "other", session_id: "East", label: "Other session" },
        { ...group, id: "sat", weekday: 6, label: "Other day" },
    ] }).mockResolvedValueOnce({ groups: [] });
    const { rerender } = render(<Rosters row={row} rows={[row]} query="" />);
    fireEvent.click(await screen.findByText("Cover group"));
    expect(await screen.findByText("Ali West")).toBeVisible();
    expect(screen.queryByText(/Other session|Other day|Kay West/)).toBeNull();
    const refreshed = session("West");
    rerender(<Rosters row={refreshed} rows={[refreshed]} query="" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Ali West|Cover group/)).toBeNull();
});

it("searches scoped shifts and never reveals another workspace's data", () => {
    const rows = [session("East"), session("West")];
    workspace.accountId = "previous";
    render(<Rosters row={rows[0]} rows={rows} query="#42" />);
    expect(screen.getByRole("status")).toHaveTextContent("2 classes found");
    const buttons = screen.getAllByRole("button", { name: /Mina/ });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(screen.getByText("Private roster unavailable.")).toBeVisible();
    expect(screen.queryByLabelText(/CSV/)).toBeNull();
});

it("clears only search and closes the selected roster when that pool is revoked", async () => {
    const east = session("East"), west = session("West");
    const saturday = { ...east, id: "EastSat", weekday: 6 };
    vi.mocked(managedReviews)
        .mockResolvedValueOnce({ sessions: [saturday, east, west] })
        .mockResolvedValueOnce({ sessions: [west] });
    vi.spyOn(customRostersApi, "review").mockResolvedValue({ groups: [] });
    const page = render(<ReviewPage page="Rosters" />);
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const pool = screen.getByRole("combobox", { name: "Location" });
    fireEvent.change(pool, { target: { value: "East" } });
    fireEvent.click(screen.getByRole("button", { name: "Sunday" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "absent" } });
    expect(screen.getByText("No classes match this search.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(pool).toHaveValue("East");
    expect(screen.getByRole("button", { name: "Sunday" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Private/ }));
    expect(await screen.findByText("Kay East")).toBeVisible();
    access.roles = ["West"];
    page.rerender(<ReviewPage page="Rosters" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Kay East")).toBeNull();
    expect(await screen.findByText("West · Sunday")).toBeVisible();
});

it("limits the CSV preview to one unambiguous booked class and rejects conflicting service rows", () => {
    const row = session("East");
    const course = row.classes[0];
    const header = "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeeStatus";
    const line = "0042,Private,Sunday,12:00 - 12:30,From 2026-09-13 to 2026-12-06,East,Test Person,Confirmed";
    const csv = [header, line, line.replace("Test Person,Confirmed", "Other Person,Waiting")].join("\n");
    expect(csvNames(csv, row, course)).toEqual([{ name: "Test Person", level: "Private" }]);
    for (const field of ["0042", "Private", "Sunday", "12:30", "2026-09-13", "East"]) {
        expect(csvNames(header + "\n" + line.replace(field, "wrong"), row, course)).toBeNull();
    }
    expect(csvNames(csv + "\n" + line.replace("Private", "Other"), row, course)).toBeNull();
    expect(csvNames(csv, row, { ...course, csvAmbiguous: true })).toBeNull();
    expect(csvNames(csv, { ...row, season: "Spring" }, course)).toBeNull();
});

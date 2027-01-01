import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { customRostersApi } from "../../../../lib/api/rosters/customRosters";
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
afterEach(() => { vi.restoreAllMocks(); workspace.accountId = "viewer"; });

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
    const list = vi.spyOn(customRostersApi, "list").mockResolvedValue({ groups: [{
        id: "g", session_id: "West", label: "Blue group", class_ids: ["West-1"], enrolment_ids: ["a"], revision: 1,
    }] });
    const { rerender } = render(<Rosters row={east} rows={rows} query="" />);
    expect(list).not.toHaveBeenCalled();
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
    expect(list).toHaveBeenCalledWith("West");
});

it("searches scoped shifts and never reveals another workspace's data", () => {
    const rows = [session("East"), session("West")];
    workspace.accountId = "previous";
    render(<Rosters row={rows[0]} rows={rows} query="#42" />);
    const buttons = screen.getAllByRole("button", { name: /Mina/ });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(screen.getByText("Private roster unavailable.")).toBeVisible();
    expect(screen.queryByLabelText(/CSV/)).toBeNull();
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

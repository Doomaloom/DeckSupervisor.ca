import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { rosterEditsApi, type RosterEdits, type SwimmingSessionDetail } from "../../../../lib/serverApi";
import { getStudentsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { gate } from "../../../../test/fakeBackend";
import { installLocalStorage } from "../../../../test/storage";
import type { RosterStudent } from "../types";
import { useRosterData } from "./useRosterData";
import { useRosterEdits } from "./useRosterEdits";

vi.mock("../../../../lib/serverApi", () => ({
    rosterEditsApi: { list: vi.fn(), setStudentLevel: vi.fn() },
}));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ user: { id: "user-1" }, isGuest: false, capabilities: { accountId: "user-1" } }),
}));
const workspace = vi.hoisted(() => ({
    isLocked: false,
    accountId: "user-1",
    pendingEditsSummary: { items: [] },
    listRosterHandles: async () => [{ workId: "session-1" }],
    loadRoster: vi.fn(),
}));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => workspace,
}));

const SESSION = "session-1";
const student = (id: string): RosterStudent => ({
    id,
    class_id: "class-id",
    enrolment_id: "enrolment-" + id,
    service_name: "Splash 4",
    code: "1001",
    day: "Th",
    time: "09:00-09:30",
    location: "Pool A",
    schedule: "Morning",
    name: "Swimmer " + id,
    phone: "",
    instructor: "Coach Amy",
    level: "Splash 4",
    registered_level: "Splash 4",
    waitlist: false,
});
const detail = (name: string) =>
    ({
        session: { id: SESSION },
        access: { mode: "responsible" },
        classes: [{ id: "class-id", code: "1001", session_instructor_id: "coach" }],
        instructors: [{ id: "coach", display_name: name }],
        edits: { classes: [], enrolments: [] },
    }) as unknown as SwimmingSessionDetail;

function mountPage() {
    return renderHook(
        ({ day, current }) => {
            const data = useRosterData(day, SESSION, current);
            const edits = useRosterEdits({
                selectedDay: day,
                students: data.students,
                setStudents: data.setStudents,
                sessionId: SESSION,
                currentUserId: "user-1",
                canEdit: data.verified,
            });
            return { data, edits };
        },
        { initialProps: { day: "Th", current: detail("Coach Amy") } },
    );
}

beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear();
    vi.clearAllMocks();
    workspace.loadRoster.mockResolvedValue({ sessionId: SESSION, students: [student("a"), student("b")] });
    vi.mocked(rosterEditsApi.setStudentLevel).mockResolvedValue(undefined);
});

it("keeps a new local choice while applying a pending day refresh to other swimmers", async () => {
    const refresh = gate<RosterEdits>();
    vi.mocked(rosterEditsApi.list).mockReturnValue(refresh.promise);
    const { result, rerender } = mountPage();
    await waitFor(() => expect(result.current.data.verified).toBe(true));

    // Show an already prepared page before refreshing the day.
    const current = detail("Coach Amy");
    rerender({ day: "Th", current });
    await waitFor(() => expect(result.current.data.verified).toBe(true));
    rerender({ day: "Fr", current });
    await waitFor(() => expect(rosterEditsApi.list).toHaveBeenCalledOnce());
    act(() => result.current.edits.handleStudentLevelChange("a", "Splash 5"));
    expect(result.current.data.students[0].level).toBe("Splash 5");
    await act(async () =>
        refresh.release({
            classes: [{ class_id: "class-id", level: "Splash 6" }],
            enrolments: [],
        }),
    );
    expect(rosterEditsApi.setStudentLevel).toHaveBeenCalledWith("class-id", "enrolment-a", "Splash 5");
    expect(result.current.data.students.map((row) => row.level)).toEqual(["Splash 5", "Splash 6"]);
});

it("a changed instructor assignment does not write a failed level edit to guest storage", async () => {
    setStudentsForDay("Th", [student("a")], SESSION);
    vi.mocked(rosterEditsApi.setStudentLevel).mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result, rerender } = mountPage();
    await waitFor(() => expect(result.current.data.verified).toBe(true));
    act(() => result.current.edits.handleStudentLevelChange("a", "Splash 5"));
    await waitFor(() => expect(result.current.edits.saveStates["1001"]?.failures).toHaveLength(1));
    rerender({ day: "Th", current: detail("Coach Bo") });
    await waitFor(() => expect(result.current.data.students[0]?.instructor).toBe("Coach Bo"));
    expect(getStudentsForDay("Th", SESSION)).toEqual([student("a")]);
});

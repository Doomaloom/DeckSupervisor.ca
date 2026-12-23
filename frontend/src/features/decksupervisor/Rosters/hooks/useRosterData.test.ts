import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SwimmingSessionDetail } from "../../../../lib/serverApi";
import { setInstructorsForDay, setStudentsForDay } from "../../../../lib/storage/storage";
import { installLocalStorage } from "../../../../test/storage";
import type { Student } from "../../../../types/app";
import { useRosterData } from "./useRosterData";

const auth = vi.hoisted(() => ({ guest: false, accountId: "user" }));
const workspace = vi.hoisted(() => ({
    isLocked: false,
    accountId: "user",
    listRosterHandles: vi.fn(),
    loadRoster: vi.fn(),
}));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () =>
        auth.guest
            ? { isGuest: true, user: null }
            : { isGuest: false, user: { id: "user" }, capabilities: { accountId: auth.accountId } },
}));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => workspace,
}));

const detail = {
    session: { id: "session-1" },
    access: { mode: "responsible" },
    classes: [],
    instructors: ["Jordan Rivers", "Priya Shah", "", " Jordan Rivers "].map((display_name, index) => ({
        id: String(index),
        display_name,
    })),
} as unknown as SwimmingSessionDetail;

const swimmer = (id: string): Student => ({
    id,
    name: "Sample",
    code: "101",
    level: "Splash 4",
    service_name: "Splash 4",
    day: "Th",
    time: "",
    schedule: "",
    location: "",
    phone: "",
    instructor: "",
    waitlist: false,
});

beforeEach(() => {
    installLocalStorage();
    window.sessionStorage.clear();
    auth.guest = false;
    auth.accountId = "user";
    workspace.accountId = "user";
    workspace.listRosterHandles.mockReset().mockResolvedValue([]);
});

it("lists the verified session's distinct instructors without a separate layout request", async () => {
    const { result, rerender } = renderHook(
        (current: SwimmingSessionDetail | null) => useRosterData("Th", "session-1", current),
        { initialProps: null as SwimmingSessionDetail | null },
    );
    expect(result.current.instructorOptions).toEqual([]);
    rerender(detail);
    await waitFor(() => expect(result.current.verified).toBe(true));
    expect(result.current.instructorOptions).toEqual(["Jordan Rivers", "Priya Shah"]);
    expect(workspace.listRosterHandles).toHaveBeenCalledTimes(1);
});

it("a guest sees local day updates only for the selected session", () => {
    auth.guest = true;
    workspace.accountId = "";
    setStudentsForDay("Th", [swimmer("first")], "session-1");
    setInstructorsForDay("Th", { names: ["Jordan Rivers"], codes: ["101"] });
    const { result, rerender } = renderHook((day: string) => useRosterData(day, "session-1", null), {
        initialProps: "Th",
    });
    expect(result.current.instructorOptions).toEqual(["Jordan Rivers"]);
    expect(result.current.students).toEqual([swimmer("first")]);
    act(() => setStudentsForDay("Th", [swimmer("other")], "session-2"));
    expect(result.current.students).toEqual([swimmer("first")]);
    act(() => setStudentsForDay("Th", [swimmer("latest")], "session-1"));
    expect(result.current.students).toEqual([swimmer("latest")]);
    rerender("Fr");
    expect(result.current.students).toEqual([]);
    expect(workspace.listRosterHandles).not.toHaveBeenCalled();
});

it.each(["capabilities", "workspace"])(
    "a mismatched %s account cannot load private or guest data",
    (mismatch) => {
        if (mismatch === "workspace") workspace.accountId = "other";
        else auth.accountId = "other";
        setStudentsForDay("Th", [swimmer("guest")], "session-1");
        const { result } = renderHook(() => useRosterData("Th", "session-1", detail));
        expect(result.current.students).toEqual([]);
        expect(result.current.instructorOptions).toEqual([]);
        expect(result.current.verified).toBe(false);
        expect(workspace.listRosterHandles).not.toHaveBeenCalled();
    },
);

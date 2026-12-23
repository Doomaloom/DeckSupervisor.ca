import { installLocalStorage } from "../../../../test/storage";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePlannerShareSession } from "./usePlannerShareSession";

const api = vi.hoisted(() => ({
    create: vi.fn(), join: vi.fn(), poll: vi.fn(), leave: vi.fn(),
}));
vi.mock("../../../../lib/serverApi", () => ({ plannerSharesApi: api }));

const navigate = vi.fn();
const setError = vi.fn();
const dataset = {
    sourceFileName: "private.csv", importedAt: "2026-10-01",
    classes: [], sessions: [], participants: [], callRecords: {},
};
const snapshot = {
    hostParticipantId: "host-1", dataset, participants: [], version: 1,
    locationOverrides: {}, callbackPhoneNumber: "", ccEmail: "", expiresAt: "2026-10-02",
};

function mount(search = "") {
    return renderHook(() =>
        usePlannerShareSession({
            location: { pathname: "/planner", search, hash: "", state: null, key: "k" },
            navigate, localDataset: dataset, setError, accountId: "user-1",
        })
    );
}

beforeEach(() => {
    sessionStorage.clear();
    installLocalStorage();
    vi.resetAllMocks();
    api.poll.mockImplementation(() => new Promise(() => {}));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
});

it("ignores old contact preferences and keeps all contact edits in memory", () => {
    sessionStorage.setItem("plannerShareDisplayName", "old");
    sessionStorage.setItem("plannerShareLocationOverrides", "{bad");
    sessionStorage.setItem("plannerShareCcEmail", "old@example.test");
    sessionStorage.setItem("plannerSharePhoneNumber", "555-0909");
    const reads = vi.spyOn(Object.getPrototypeOf(sessionStorage), "getItem");
    const writes = vi.spyOn(Object.getPrototypeOf(sessionStorage), "setItem");
    const { result } = mount();
    expect(result.current.shareDisplayName).toBe("");
    expect(result.current.sharePhoneNumber).toBe("");
    expect(result.current.shareCcEmail).toBe("");
    expect(result.current.shareLocationOverrides).toEqual({});
    act(() => {
        result.current.setShareDisplayName("Host");
        result.current.setSharePhoneNumber("555-0303");
        result.current.setShareCcEmail("new@example.test");
        result.current.setShareLocationOverrides({ Pool: "Test pool" });
    });
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
});

it("stores only the participant ID and preserves the popout query on creation", async () => {
    api.create.mockResolvedValue({ ...snapshot, code: "ABC123", participantId: "host-1" });
    const { result } = mount("?popout=1");
    act(() => {
        result.current.setShareDisplayName(" Host ");
        result.current.setSharePhoneNumber(" 555-0303 ");
        result.current.setShareAllowedAccountIds(["invited-account"]);
    });
    await act(async () => result.current.startSharing());
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
        displayName: "Host", callbackPhoneNumber: "555-0303", allowedAccountIds: ["invited-account"],
    }));
    expect(sessionStorage.getItem("plannerShareParticipant:ABC123")).toBe("host-1");
    expect(sessionStorage.length).toBe(1);
    expect(localStorage.length).toBe(0);
    expect(navigate).toHaveBeenCalledWith(
        { pathname: "/planner", search: "?popout=1&share=ABC123" },
        { replace: true },
    );
});

it("discards an incomplete first poll without substituting a local dataset", async () => {
    sessionStorage.setItem("plannerShareParticipant:ABC", "old-id");
    api.poll.mockResolvedValue({ ...snapshot, unchanged: true, dataset: null });
    const { result } = mount("?share=abc");
    await waitFor(() => expect(setError).toHaveBeenCalledWith("The shared planner returned an incomplete snapshot."));
    expect(api.poll).toHaveBeenCalledWith("ABC", "old-id", 0);
    expect(result.current.shareSession).toBeNull();
    expect(sessionStorage.length).toBe(0);
});

it("forgets a joined room even when the leave request fails", async () => {
    api.join.mockResolvedValue({ ...snapshot, participantId: "member-1" });
    api.leave.mockRejectedValue(new Error("Leave unavailable"));
    const { result } = mount("?share=abc");
    await act(async () => result.current.joinSharedPlanner());
    expect(sessionStorage.getItem("plannerShareParticipant:ABC")).toBe("member-1");
    expect(api.poll).toHaveBeenCalledWith("ABC", "member-1", 1);
    await act(async () => result.current.leaveSharedPlannerSession());
    expect(sessionStorage.length).toBe(0);
    expect(result.current.shareSession).toBeNull();
    expect(setError).toHaveBeenLastCalledWith("Leave unavailable");
});

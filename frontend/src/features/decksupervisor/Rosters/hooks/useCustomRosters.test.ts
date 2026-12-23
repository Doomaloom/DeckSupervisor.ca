import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { showAppNotice } from "../../../../lib/browser/appNotice";
import { customRostersApi } from "../../../../lib/serverApi";
import type { CustomRoster } from "../../../../types/app";
import { useCustomRosters } from "./useCustomRosters";

vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ user: { id: "user-1" }, isGuest: false, capabilities: { accountId: "user-1" } }),
}));
vi.mock("../../../../lib/browser/appNotice", () => ({ showAppNotice: vi.fn() }));
vi.mock("../../../../lib/serverApi", () => ({
    customRostersApi: { list: vi.fn().mockResolvedValue({ groups: [] }), save: vi.fn() },
}));
const { save: saveCustomRoster } = customRostersApi;

const roster: CustomRoster = {
    id: "custom-1",
    serviceName: "Splash 1",
    instructor: "Jordan Rivers",
    sourceCodes: ["98001"],
    studentIds: ["s1"],
    createdAt: "2026-10-01T00:00:00Z",
};

beforeEach(() => {
    vi.mocked(showAppNotice).mockReset();
    vi.mocked(saveCustomRoster).mockReset();
});

it("tells the user when a custom roster could not be saved (R2-W81)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(saveCustomRoster).mockRejectedValue(new Error("Failed to fetch"));
    const { result } = renderHook(() => useCustomRosters("Th", [], "session-1"));
    await act(async () => {
        await result.current.saveCustomRosters([roster]);
    });
    expect(showAppNotice).toHaveBeenCalledWith(expect.stringContaining("not saved"), "error");
});

it("shows no error when the save works", async () => {
    vi.mocked(saveCustomRoster).mockImplementation(async (input) => ({ group: { ...input, revision: 1 } }));
    const { result } = renderHook(() => useCustomRosters("Th", [], "session-1"));
    await act(async () => {
        await result.current.saveCustomRosters([roster]);
    });
    expect(showAppNotice).not.toHaveBeenCalled();
    expect(result.current.customRosters[0]?.revision).toBe(1);
});

it("rejects invalid labels before starting an optimistic save", async () => {
    const { result } = renderHook(() => useCustomRosters("Th", [], "session-1"));
    await act(async () => result.current.saveCustomRosters([{ ...roster, serviceName: "!!!" }]));
    expect(showAppNotice).toHaveBeenCalledWith(expect.stringContaining("valid custom roster name"), "error");
    expect(saveCustomRoster).not.toHaveBeenCalled();
    expect(result.current.customRosters).toEqual([]);
});

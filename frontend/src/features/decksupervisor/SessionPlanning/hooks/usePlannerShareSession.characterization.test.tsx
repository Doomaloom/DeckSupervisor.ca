import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT planner share storage keys (session storage, unscoped, no cob: prefix).
import { usePlannerShareSession } from "./usePlannerShareSession";

const api = vi.hoisted(() => ({
    closePlannerShare: vi.fn(), createPlannerShare: vi.fn(), fetchPlannerShare: vi.fn(),
    joinPlannerShare: vi.fn(), leavePlannerShare: vi.fn(), updatePlannerShareDetails: vi.fn(),
}));
vi.mock("../../../../lib/serverApi", () => api);

type Call = { op: "get" | "set" | "remove"; key: string; value?: string };

function instrument(name: "sessionStorage" | "localStorage") {
    const values = new Map<string, string>();
    const calls: Call[] = [];
    const behaviour: { get?: () => never; set?: () => never } = {};
    const original = Object.getOwnPropertyDescriptor(window, name);
    Object.defineProperty(window, name, {
        configurable: true,
        value: {
            getItem(key: string) {
                calls.push({ op: "get", key });
                behaviour.get?.();
                return values.get(key) ?? null;
            },
            setItem(key: string, value: string) {
                calls.push({ op: "set", key, value });
                behaviour.set?.();
                values.set(key, value);
            },
            removeItem(key: string) {
                calls.push({ op: "remove", key });
                values.delete(key);
            },
        },
    });
    return {
        values,
        calls,
        behaviour,
        writes: () => calls.filter((c) => c.op === "set"),
        restore: () => {
            if (original) Object.defineProperty(window, name, original);
        },
    };
}

const securityError = () => {
    throw new DOMException("blocked", "SecurityError");
};
const quotaError = () => {
    throw new DOMException("full", "QuotaExceededError");
};
let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
const navigate = vi.fn();
const setDataset = vi.fn();
const setError = vi.fn();
const dataset = { fake: true } as never;
const sessionData = (code: string) => ({
    code, hostParticipantId: "host-1", dataset, locationOverrides: {}, callbackPhoneNumber: "", ccEmail: "",
    participants: [],
}) as never;

function mount(search = "") {
    return renderHook(() =>
        usePlannerShareSession({
            location: { pathname: "/planner", search, hash: "", state: null, key: "k" } as never,
            navigate, dataset, setDataset, setError, loadLocalDataset: () => null,
        })
    );
}
beforeEach(() => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    Object.values(api).forEach((fn) => fn.mockReset());
    navigate.mockReset();
    setDataset.mockReset();
    setError.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.restoreAllMocks();
});

describe("planner share storage", () => {
    it("on mount reads the four profile keys in order and restores their values", async () => {
        session.values.set("plannerShareDisplayName", "Fake Host");
        session.values.set("plannerShareLocationOverrides", '{"Pool A":"Pool B"}');
        session.values.set("plannerSharePhoneNumber", "555-0100");
        session.values.set("plannerShareCcEmail", "fake@example.invalid");
        const { result } = mount();
        await waitFor(() => expect(result.current.shareDisplayName).toBe("Fake Host"));
        expect(session.calls.filter((c) => c.op === "get").map((c) => c.key)).toEqual([
            "plannerShareDisplayName", "plannerShareLocationOverrides", "plannerSharePhoneNumber", "plannerShareCcEmail",
        ]);
        expect(result.current.shareLocationOverrides).toEqual({ "Pool A": "Pool B" });
        expect(result.current.sharePhoneNumber).toBe("555-0100");
        expect(result.current.shareCcEmail).toBe("fake@example.invalid");
        expect(local.calls).toEqual([]);
        // The final stored values are unchanged.
        expect(session.values.get("plannerShareLocationOverrides")).toBe('{"Pool A":"Pool B"}');
        expect(session.values.get("plannerShareDisplayName")).toBe("Fake Host");
    });

    // characterization: current behaviour, see report
    it("on mount the overrides key is first overwritten with {} (before the stored value is restored and written back)", async () => {
        session.values.set("plannerShareLocationOverrides", '{"Pool A":"Pool B"}');
        const { result } = mount();
        await waitFor(() => expect(result.current.shareLocationOverrides).toEqual({ "Pool A": "Pool B" }));
        expect(session.writes().map((c) => [c.key, c.value])).toEqual([
            ["plannerShareLocationOverrides", "{}"],
            ["plannerShareLocationOverrides", '{"Pool A":"Pool B"}'],
        ]);
    });

    it("an empty store writes only the overrides key, as {}", async () => {
        mount();
        await waitFor(() => expect(session.writes()).toHaveLength(1));
        expect(session.writes()).toEqual([{ op: "set", key: "plannerShareLocationOverrides", value: "{}" }]);
    });

    it("edited profile fields are stored trimmed under their own keys; blank values are not written", async () => {
        const { result } = mount();
        session.calls.length = 0;
        act(() => {
            result.current.setShareDisplayName("  Fake Name  ");
            result.current.setSharePhoneNumber("  555-0101 ");
            result.current.setShareCcEmail("   ");
        });
        await waitFor(() => expect(session.values.get("plannerShareDisplayName")).toBe("Fake Name"));
        expect(session.values.get("plannerSharePhoneNumber")).toBe("555-0101");
        expect(session.values.has("plannerShareCcEmail")).toBe(false);
    });

    it("malformed stored overrides log and are ignored", async () => {
        session.values.set("plannerShareLocationOverrides", "{bad");
        const { result } = mount();
        await waitFor(() => expect(console.error).toHaveBeenCalledWith("Failed to parse planner location overrides", expect.any(SyntaxError)));
        expect(result.current.shareLocationOverrides).toEqual({});
    });

    it("startSharing stores the host name and plannerShareParticipant:<code>, then updates the query", async () => {
        api.createPlannerShare.mockResolvedValue({ participantId: "participant-1", session: sessionData("ABC123") });
        api.fetchPlannerShare.mockResolvedValue({ session: sessionData("ABC123") });
        const { result } = mount();
        session.calls.length = 0;
        await act(async () => result.current.startSharing());
        expect(session.writes().map((c) => [c.key, c.value])).toEqual(expect.arrayContaining([
            ["plannerShareDisplayName", "Host"],
            ["plannerShareParticipant:ABC123", "participant-1"],
        ]));
        expect(navigate).toHaveBeenCalledWith({ pathname: "/planner", search: "?share=ABC123" }, { replace: true });
        expect(local.calls).toEqual([]);
    });

    it("?share=<code> upper-cases the code in the participant key and restores the participant from it", async () => {
        session.values.set("plannerShareParticipant:ABC123", "participant-9");
        api.fetchPlannerShare.mockResolvedValue({ session: sessionData("ABC123") });
        const { result } = mount("?share=abc123");
        await waitFor(() => expect(result.current.shareParticipantId).toBe("participant-9"));
        expect(session.calls).toContainEqual({ op: "get", key: "plannerShareParticipant:ABC123" });
        expect(api.fetchPlannerShare).toHaveBeenCalledWith("ABC123", "participant-9");
    });

    it("a failed share lookup removes the stored participant key and reports the error", async () => {
        session.values.set("plannerShareParticipant:ABC123", "participant-9");
        api.fetchPlannerShare.mockRejectedValue(new Error("gone"));
        const { result } = mount("?share=ABC123");
        await waitFor(() => expect(session.values.has("plannerShareParticipant:ABC123")).toBe(false));
        expect(session.calls).toContainEqual({ op: "remove", key: "plannerShareParticipant:ABC123" });
        expect(setError).toHaveBeenCalledWith("gone");
        await waitFor(() => expect(result.current.shareParticipantId).toBe(""));
    });

    it("joining stores the guest name and participant key; leaving removes the participant key even if the server call fails", async () => {
        api.joinPlannerShare.mockResolvedValue({ participantId: "participant-2", session: sessionData("ABC123") });
        api.fetchPlannerShare.mockResolvedValue({ session: sessionData("ABC123") });
        api.leavePlannerShare.mockRejectedValue(new Error("offline"));
        const { result } = mount("?share=ABC123");
        await act(async () => result.current.joinSharedPlanner());
        expect(session.values.get("plannerShareParticipant:ABC123")).toBe("participant-2");
        expect(session.values.get("plannerShareDisplayName")).toBe("Guest");
        await waitFor(() => expect(result.current.shareParticipantId).toBe("participant-2"));
        await act(async () => result.current.leaveSharedPlannerSession());
        expect(session.values.has("plannerShareParticipant:ABC123")).toBe(false);
        expect(session.values.get("plannerShareDisplayName")).toBe("Guest");
    });
});

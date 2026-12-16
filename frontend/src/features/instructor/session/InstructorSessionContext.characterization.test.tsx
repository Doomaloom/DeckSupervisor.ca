import { act, screen, waitFor } from "@testing-library/react";
import { customRender } from "../../../test/render";
import { readyStore } from "../../../test/readyStore";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT instructor-session:<userId> persistence (session storage, unscoped, per user).
import { InstructorSessionProvider, useInstructorSession } from "./InstructorSessionContext";

const api = vi.hoisted(() => ({ fetchInstructorSessions: vi.fn(), fetchInstructorClasses: vi.fn() }));
const auth = vi.hoisted(() => ({ userId: "user-a" }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => ({ user: { id: auth.userId } }) }));
vi.mock("../../../lib/serverApi", () => api);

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

const sessions = ["s1", "s2"].map((id) => ({
    id, session_day: "Monday", session_season: "Fall", session_year: 2026, location: "Pool",
    start_date: "2026-10-05", end_date: "2026-10-26", weeks: ["2026-10-05"],
}));
let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
let select: (id: string) => void;

function Probe() {
    const state = useInstructorSession();
    select = state.selectSession;
    return <>
        <div data-testid="state">{state.sessionsLoading ? "loading" : "ready"}|{state.sessionId}</div>
        <div data-testid="classes">{state.classes.map((item) => item.code).join(",")}</div>
    </>;
}
async function mount(path = "/") {
    customRender(
        <MemoryRouter initialEntries={[path]}>
            <InstructorSessionProvider>
                <Probe />
            </InstructorSessionProvider>
        </MemoryRouter>,
        { store: readyStore() },
    );
    await waitFor(() => expect(screen.getByTestId("state").textContent).toMatch(/^ready/));
}

beforeEach(() => {
    session = instrument("sessionStorage");
    local = instrument("localStorage");
    auth.userId = "user-a";
    api.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions });
    api.fetchInstructorClasses.mockReset().mockResolvedValue({ classes: [] });
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("instructor-session:<userId>", () => {
    it("with nothing stored and no link, selects nothing and removes the (absent) key once the sessions load", async () => {
        await mount();
        expect(screen.getByTestId("state").textContent).toBe("ready|");
        expect(session.calls.filter((c) => c.op !== "get")).toEqual([{ op: "remove", key: "instructor-session:user-a" }]);
        expect(local.calls).toEqual([]);
    });

    it("restores a stored, still-valid session and writes the same raw id back to the unscoped per-user key", async () => {
        session.values.set("instructor-session:user-a", "s2");
        await mount();
        expect(screen.getByTestId("state").textContent).toBe("ready|s2");
        expect(session.calls.filter((c) => c.op === "get")).toContainEqual({ op: "get", key: "instructor-session:user-a" });
        expect(session.writes()).toEqual([{ op: "set", key: "instructor-session:user-a", value: "s2" }]);
    });

    it("drops a stored id that is no longer one of the user's sessions", async () => {
        session.values.set("instructor-session:user-a", "gone");
        await mount();
        expect(screen.getByTestId("state").textContent).toBe("ready|");
        expect(session.values.has("instructor-session:user-a")).toBe(false);
    });

    it("does not read another user's key", async () => {
        session.values.set("instructor-session:user-b", "s2");
        await mount();
        expect(screen.getByTestId("state").textContent).toBe("ready|");
        expect(session.calls.filter((c) => c.op === "get").map((c) => c.key)).toEqual(["instructor-session:user-a"]);
        expect(session.values.get("instructor-session:user-b")).toBe("s2");
    });

    it("a ?session= link wins over the stored id and is then persisted", async () => {
        session.values.set("instructor-session:user-a", "s1");
        await mount("/?session=s2");
        await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("ready|s2"));
        await waitFor(() => expect(session.values.get("instructor-session:user-a")).toBe("s2"));
    });

    it("selecting a session writes it once; the key is never prefixed with cob:<scope>:", async () => {
        await mount();
        session.calls.length = 0;
        await act(async () => select("s1"));
        await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("ready|s1"));
        expect(session.writes()).toEqual([{ op: "set", key: "instructor-session:user-a", value: "s1" }]);
        expect([...session.values.keys()].every((k) => !k.startsWith("cob:"))).toBe(true);
    });

    // characterization: current behaviour, see report
    it("nothing is written while the session list is still loading or when it fails to load", async () => {
        api.fetchInstructorSessions.mockReset().mockRejectedValue(new Error("offline"));
        session.values.set("instructor-session:user-a", "s1");
        customRender(
            <MemoryRouter>
                <InstructorSessionProvider>
                    <Probe />
                </InstructorSessionProvider>
            </MemoryRouter>,
            { store: readyStore() },
        );
        await waitFor(() => expect(screen.getByTestId("state").textContent).toMatch(/^ready/));
        expect(session.writes()).toEqual([]);
        expect(session.calls.some((c) => c.op === "remove")).toBe(false);
        expect(session.values.get("instructor-session:user-a")).toBe("s1");
    });
});

it("discards covered classes at the deadline and reloads a mixed session's permanent class", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T08:30:00Z"));
    api.fetchInstructorSessions.mockResolvedValueOnce({
        sessions: [{ ...sessions[0], windowEnd: "2026-06-15T08:30:01Z" }],
    });
    api.fetchInstructorClasses.mockResolvedValueOnce({
        classes: [{ code: "Permanent" }, { code: "Temporary" }],
    });
    let resolveSessions!: (response: { sessions: typeof sessions }) => void;
    api.fetchInstructorSessions.mockImplementationOnce(() => new Promise((resolve) => { resolveSessions = resolve; }));
    api.fetchInstructorClasses.mockResolvedValueOnce({ classes: [{ code: "Permanent" }] });

    customRender(
        <MemoryRouter initialEntries={["/?session=s1"]}>
            <InstructorSessionProvider><Probe /></InstructorSessionProvider>
        </MemoryRouter>,
        { store: readyStore() },
    );
    await act(async () => {});
    expect(screen.getByTestId("classes")).toHaveTextContent("Permanent,Temporary");

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByTestId("classes")).toBeEmptyDOMElement();
    await act(async () => { resolveSessions({ sessions }); });
    expect(screen.getByTestId("state")).toHaveTextContent("ready|s1");
    expect(screen.getByTestId("classes")).toHaveTextContent("Permanent");
    expect(screen.getByTestId("classes")).not.toHaveTextContent("Temporary");
});

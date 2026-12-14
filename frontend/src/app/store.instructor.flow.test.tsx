// F5 (instructor reads) on the production path: the real serverApi and fetch (a fake backend), the real store with the
// real middleware, the real provider. The request itself, key and tag, gate, guest -> A -> B -> A with delayed answers,
// same-user refresh, outage, unmount while pending, privacy scan, storage writes.
import { act, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "./store";
import { InstructorSessionProvider, useInstructorSession } from "../features/instructor/session/InstructorSessionContext";
import { fetchInstructorClasses, fetchInstructorSessions } from "../lib/serverApi";
import { authResolved, identityChanged } from "../state/actions";
import { scopeSelectionsLoaded } from "../state/slices/selectionSlice";
import { selectInstructorSessionsArg, projectInstructorSessions, instructorSessionsFailureText } from "../state/api/instructorSessions";
import { pendingInstructorClassReads } from "../state/api/instructorClasses";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../test/fakeBackend";
import { createStoreRecorder, MARKERS } from "../test/storeRecorder";

const auth = vi.hoisted(() => ({ userId: "00000000-0000-4000-8000-00000000aaa1" }));
vi.mock("./AuthContext", () => ({ useAuth: () => ({ user: { id: auth.userId } }) }));

const USER_A = "00000000-0000-4000-8000-00000000aaa1";
const USER_B = "00000000-0000-4000-8000-00000000bbb1";
const S1 = "00000000-0000-4000-8000-0000000000a1";
const S2 = "00000000-0000-4000-8000-0000000000a2";
const sessionRow = (id: string, location: string) => ({
    id, session_day: "Monday", session_season: "Fall", session_year: 2026, location, start_date: "2026-10-05",
    end_date: "2026-10-26", weeks: ["2026-10-05"], session_start_time24: "09:00", session_end_time24: "10:00",
});
// A person's data a future server might add to the list; the projection must drop it.
const noisy = (row: ReturnType<typeof sessionRow>) => ({ ...row, instructor_name: MARKERS.name, email: MARKERS.email, note: MARKERS.freeText });
const klass = (sessionId: string, name: string) => ({
    id: `class-${sessionId.slice(-2)}`, session_id: sessionId, assignment_id: "as-1", instructor: name, code: "C1",
    level: "Splash 1", start_time: "09:00:00", end_time: "09:30:00",
});
const classesPath = (id: string) => `/api/instructor/sessions/${id}/classes`;

let backend: ReturnType<typeof installFakeBackend>;
let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;
let state: ReturnType<typeof useInstructorSession>;

function Probe() {
    state = useInstructorSession();
    return (
        <div data-testid="state">
            {[state.sessionsLoading ? "loading" : "ready", state.sessionId, state.error, state.sessions.map((s) => s.location).join(","), state.classes.map((c) => c.instructor).join(",")].join("|")}
        </div>
    );
}
const tree = (strict = false) => {
    const inner = (
        <Provider store={store}>
            <MemoryRouter>
                <InstructorSessionProvider key={auth.userId}>
                    <Probe />
                </InstructorSessionProvider>
            </MemoryRouter>
        </Provider>
    );
    return strict ? <StrictModeWrapper>{inner}</StrictModeWrapper> : inner;
};
import { StrictMode, type ReactNode } from "react";
const StrictModeWrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
const text = () => screen.getByTestId("state").textContent;
const signIn = (userId: string) => {
    auth.userId = userId;
    store.dispatch(identityChanged("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
};
const gets = (path: string) => backend.calls.filter((c) => c.method === "GET" && c.path === path).length;
const queries = () => store.getState().api.queries as Record<string, { status: string; data?: unknown; error?: unknown } | undefined>;

beforeEach(() => {
    sessionStorage.clear();
    backend = installFakeBackend();
    recorder = createStoreRecorder({ markers: [USER_A, USER_B] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    store.dispatch(authResolved("authenticated"));
    store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
    auth.userId = USER_A;
    backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [noisy(sessionRow(S1, "Pool A")), noisy(sessionRow(S2, "Pool A2"))] }));
    backend.route(`GET ${classesPath(S1)}`, () => jsonResponse({ classes: [klass(S1, MARKERS.name)] }));
    backend.route(`GET ${classesPath(S2)}`, () => jsonResponse({ classes: [klass(S2, MARKERS.name)] }));
});
afterEach(() => {
    recorder.restoreConsole();
    vi.restoreAllMocks();
});

describe("the request itself", () => {
    it("the store read sends the same request as the service without a signal, plus the signal and nothing else", async () => {
        await fetchInstructorSessions();
        await fetchInstructorClasses(S1);
        render(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        const inits = backend.fetchMock.mock.calls.map(([input, init]): [string, RequestInit] => [String(input), init as RequestInit]);
        const plain = inits[0][1];
        const viaStore = inits.find(([path], i) => path === "/api/instructor/sessions" && i > 1)![1];
        expect(Object.keys(plain).sort()).toEqual(["body", "credentials", "headers"]);
        expect(plain).toMatchObject({ credentials: "include", headers: { "Content-Type": "application/json" } });
        expect(plain.method).toBeUndefined();
        expect(Object.keys(viaStore).sort()).toEqual(["body", "credentials", "headers", "signal"]);
        expect({ ...viaStore, signal: undefined }).toEqual({ ...plain, signal: undefined });
        expect(inits[1][0]).toBe(classesPath(S1));
        expect(Object.keys(inits[1][1]).sort()).toEqual(["body", "credentials", "headers"]);
    });
});

describe("key, tag and cache content", () => {
    it("the key and the tag hold the generation and nothing else; the cache holds the projection only", async () => {
        render(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        expect(Object.keys(queries())).toEqual(['instructorSessionList({"generation":0})']);
        expect(store.getState().api.provided.tags!.InstructorSessions).toHaveProperty("0");
        expect(JSON.stringify(queries())).not.toMatch(/Zelda|example\.invalid|kiwis/);
        expect(Object.keys((queries()['instructorSessionList({"generation":0})']!.data as object[])[0]).sort()).toEqual([
            "end_date", "id", "location", "session_day", "session_end_time24", "session_season", "session_start_time24", "session_year", "start_date", "weeks",
        ]);
        expect(recorder.scan()).toEqual({});
    });

    it("an identity change moves to a new generation key and empties the old cache", async () => {
        const view = render(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        signIn(USER_B);
        view.rerender(tree());
        await waitFor(() => expect(Object.keys(queries())).toEqual(['instructorSessionList({"generation":1})']));
    });

    it("the projection refuses a response without the shape", () => {
        for (const bad of [null, "x", {}, { sessions: "x" }, { sessions: [null] }, { sessions: [{ id: 7 }] }, { sessions: [{ ...sessionRow(S1, "x"), weeks: "x" }] }, { sessions: [{ ...sessionRow(S1, "x"), location: "x".repeat(600) }] }]) {
            expect(projectInstructorSessions(bad)).toBeNull();
        }
        expect(projectInstructorSessions({ sessions: [] })).toEqual([]);
    });

    it("a response without the shape is a fixed 'invalid_response' code and the screen says what the server's text would have said", async () => {
        backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: MARKERS.freeText }));
        render(tree());
        await waitFor(() => expect(text()).toBe("ready||Unable to load sessions||"));
        expect(Object.values(queries())[0]).toMatchObject({ status: "rejected", error: { code: "invalid_response" } });
        expect(recorder.scan()).toEqual({});
    });
});

describe("gate", () => {
    it("no request before identity and selections are resolved, and none for a guest; the read starts when the gate opens", async () => {
        store = createAppStore();
        render(tree());
        await act(async () => { await Promise.resolve(); });
        expect(backend.calls).toEqual([]);
        expect(text()).toBe("loading||||");
        act(() => { store.dispatch(authResolved("guest")); store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" })); });
        await act(async () => { await Promise.resolve(); });
        expect(backend.calls).toEqual([]);
        act(() => { store.dispatch(identityChanged("authenticated")); store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" })); });
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        expect(gets("/api/instructor/sessions")).toBe(1);
    });

    it("the gate selector needs ready AND signed in", () => {
        const fresh = createAppStore();
        expect(selectInstructorSessionsArg(fresh.getState())).toBeNull();
        fresh.dispatch(authResolved("guest"));
        fresh.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
        expect(selectInstructorSessionsArg(fresh.getState())).toBeNull();
        fresh.dispatch(identityChanged("authenticated"));
        fresh.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
        expect(selectInstructorSessionsArg(fresh.getState())).toEqual({ generation: 1 });
    });
});

describe("guest -> A -> B -> A with delayed answers", () => {
    it("nothing of A is shown or cached for B, nothing of B for A again, and no marker reaches the store", async () => {
        // guest first: the provider is not mounted for a guest (the layout shows a sign-in card), and nothing is read.
        store.dispatch(identityChanged("guest"));
        expect(backend.calls).toEqual([]);
        // A signs in; A's session list is held back.
        const holdA = gate<void>();
        backend.route("GET /api/instructor/sessions", async () => {
            await holdA.promise;
            return jsonResponse({ sessions: [noisy(sessionRow(S1, "Pool of A"))] });
        });
        signIn(USER_A);
        const view = render(tree());
        await waitFor(() => expect(gets("/api/instructor/sessions")).toBe(1));
        // B signs in before A's answer: B's list is held back too.
        const holdB = gate<void>();
        backend.route("GET /api/instructor/sessions", async () => {
            await holdB.promise;
            return jsonResponse({ sessions: [noisy(sessionRow(S2, "Pool of B"))] });
        });
        signIn(USER_B);
        view.rerender(tree());
        await waitFor(() => expect(gets("/api/instructor/sessions")).toBe(2));
        await act(async () => holdA.release());
        expect(text()).toBe("loading||||");
        expect(Object.values(queries()).filter((q) => q?.status === "fulfilled")).toEqual([]);
        await act(async () => holdB.release());
        await waitFor(() => expect(text()).toBe("ready|||Pool of B|"));
        // B picks a session; its class list is held back; A signs in again.
        const holdClasses = gate<void>();
        backend.route(`GET ${classesPath(S2)}`, async () => {
            await holdClasses.promise;
            return jsonResponse({ classes: [klass(S2, `${MARKERS.name} of B`)] });
        });
        act(() => state.selectSession(S2));
        await waitFor(() => expect(gets(classesPath(S2))).toBe(1));
        backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [noisy(sessionRow(S1, "Pool of A again"))] }));
        signIn(USER_A);
        view.rerender(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool of A again|"));
        await act(async () => holdClasses.release());
        expect(text()).toBe("ready|||Pool of A again|");
        expect(pendingInstructorClassReads()).toBe(0);
        // B's remembered session is not applied to A.
        expect(sessionStorage.getItem(`instructor-session:${USER_A}`)).toBeNull();
        expect(recorder.scan()).toEqual({});
        expect(JSON.stringify(queries())).not.toContain("Pool of B");
    });
});

describe("same user, outage, unmount", () => {
    it("a token refresh for the same user neither refetches nor resets", async () => {
        render(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        const keys = Object.keys(queries());
        // What the bridge emits for a same-user refresh: the storage scope event re-reads the selections; no identity action.
        act(() => { store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" })); });
        expect(gets("/api/instructor/sessions")).toBe(1);
        expect(Object.keys(queries())).toEqual(keys);
        expect(text()).toBe("ready|||Pool A,Pool A2|");
    });

    it("an outage shows the provider's own text, the store holds a code only, and the text is gone after unmount", async () => {
        backend.route("GET /api/instructor/sessions", () => { throw new Error(`Failed to fetch ${MARKERS.token}`); });
        const view = render(tree());
        await waitFor(() => expect(text()).toBe(`ready||Failed to fetch ${MARKERS.token}||`));
        expect(Object.values(queries())[0]).toMatchObject({ status: "rejected", error: { code: "request_failed" } });
        expect(recorder.scan()).toEqual({});
        view.unmount();
        expect(instructorSessionsFailureText({ generation: 0 })).toBeUndefined();
    });

    it("401 and 403 texts are shown as the server sent them", async () => {
        for (const [status, body] of [[401, "Unauthorized"], [403, "Forbidden"]] as const) {
            backend.route("GET /api/instructor/sessions", () => textResponse(body, status));
            const view = render(tree());
            await waitFor(() => expect(text()).toBe(`ready||${body}||`));
            view.unmount();
        }
    });

    it("an identity change wipes the remembered failure text", async () => {
        backend.route("GET /api/instructor/sessions", () => textResponse(MARKERS.freeText, 500));
        render(tree());
        await waitFor(() => expect(text()).toContain(MARKERS.freeText));
        expect(instructorSessionsFailureText({ generation: 0 })).toBe(MARKERS.freeText);
        act(() => { store.dispatch(identityChanged("guest")); });
        expect(instructorSessionsFailureText({ generation: 0 })).toBeUndefined();
    });

    it("unmounting while the list is pending ends quietly and writes nothing", async () => {
        const hold = gate<void>();
        backend.route("GET /api/instructor/sessions", async () => {
            await hold.promise;
            return jsonResponse({ sessions: [sessionRow(S1, "x")] });
        });
        const errors = vi.spyOn(console, "error");
        const view = render(tree());
        await waitFor(() => expect(gets("/api/instructor/sessions")).toBe(1));
        view.unmount();
        await act(async () => hold.release());
        expect(backend.calls.filter((c) => c.path.includes("/classes"))).toEqual([]);
        expect(sessionStorage.length).toBe(0);
        expect(errors).not.toHaveBeenCalled();
    });

    it("StrictMode makes one list request and one class request", async () => {
        sessionStorage.setItem(`instructor-session:${USER_A}`, S1);
        render(tree(true));
        await waitFor(() => expect(text()).toContain(`|${S1}||Pool A,Pool A2|${MARKERS.name}`));
        expect(gets("/api/instructor/sessions")).toBe(1);
        expect(gets(classesPath(S1))).toBe(1);
    });
});

describe("storage", () => {
    it("the only write is the instructor's own key, written by the provider; the store side writes nothing", async () => {
        const writes: string[] = [];
        const original = Storage.prototype.setItem;
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
            writes.push(key);
            return original.call(this, key, value);
        });
        sessionStorage.setItem(`instructor-session:${USER_A}`, S1);
        writes.length = 0;
        render(tree());
        await waitFor(() => expect(text()).toContain(`|${S1}||`));
        expect(writes.filter((key) => key !== `instructor-session:${USER_A}`)).toEqual([]);
    });
});

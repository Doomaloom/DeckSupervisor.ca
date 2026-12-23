// Real provider and store, with a fake HTTP backend. Instructor names stay
// in the mounted view, including during delayed account and selection changes.
import { act, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../../store";
import { InstructorSessionProvider, useInstructorSession } from "../../../features/instructor/session/InstructorSessionContext";
import { authResolved, identityChanged } from "../../../state/actions";
import { scopeSelectionsLoaded } from "../../../state/slices/selectionSlice";
import { pendingInstructorReads, projectInstructorSessions, selectInstructorGeneration } from "../../../state/api/staffing/instructorReads";
import { gate, installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, MARKERS } from "../../../test/storeRecorder";

const auth = vi.hoisted(() => ({ userId: "00000000-0000-4000-8000-00000000aaa1" }));
vi.mock("../../providers/AuthContext", () => ({
    useAuth: () => ({
        user: { id: auth.userId },
        profile: { id: auth.userId },
        capabilities: { accountId: auth.userId, emailConfirmed: true },
    }),
}));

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
const schedulePath = (id: string) => `/api/instructor/sessions?classesFor=${id}`;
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
                <InstructorSessionProvider>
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
    const sessions = [noisy(sessionRow(S1, "Pool A")), noisy(sessionRow(S2, "Pool A2"))];
    backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions }));
    backend.route(`GET ${schedulePath(S1)}`, () => jsonResponse({ sessions, classes: [klass(S1, MARKERS.name)] }));
    backend.route(`GET ${classesPath(S1)}`, () => jsonResponse({ classes: [klass(S1, MARKERS.name)] }));
    backend.route(`GET ${classesPath(S2)}`, () => jsonResponse({ classes: [klass(S2, MARKERS.name)] }));
});
afterEach(() => {
    recorder.restoreConsole();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("the request itself", () => {
    it("requests assignments with the schedule, then checks a changed selection independently", async () => {
        sessionStorage.setItem(`instructor-session:${USER_A}`, S1);
        render(tree());
        await waitFor(() => expect(text()).toBe(`ready|${S1}||Pool A,Pool A2|${MARKERS.name}`));
        expect(backend.calls).toHaveLength(1);
        act(() => state.selectSession(S2));
        await waitFor(() => expect(text()).toBe(`ready|${S2}||Pool A,Pool A2|${MARKERS.name}`));
        const inits = backend.fetchMock.mock.calls.map(([input, init]): [string, RequestInit] => [String(input), init as RequestInit]);
        expect(inits.map(([path]) => path)).toEqual([schedulePath(S1), classesPath(S2)]);
        for (const [, init] of inits) {
            expect(Object.keys(init).sort()).toEqual(["body", "credentials", "headers"]);
            expect(init).toMatchObject({ credentials: "include", headers: { "Content-Type": "application/json" } });
            expect(init.method).toBeUndefined();
        }
    });
});

describe("nothing of the resource is in the store", () => {
    it("the API slice holds no query and no tag; a marker in a location or a class reaches no action, state, key or console", async () => {
        backend.route(`GET ${schedulePath(S1)}`, () => jsonResponse({
            sessions: [noisy(sessionRow(S1, MARKERS.freeText))],
            classes: [{ ...klass(S1, MARKERS.name), note: MARKERS.token }],
        }));
        sessionStorage.setItem(`instructor-session:${USER_A}`, S1);
        render(tree());
        await waitFor(() => expect(text()).toBe(`ready|${S1}||${MARKERS.freeText}|${MARKERS.name}`));
        expect(state.classes).toEqual([klass(S1, MARKERS.name)]);
        expect(Object.keys(queries())).toEqual([]);
        expect(recorder.scan()).toEqual({});
    });

    it("an identity change makes the next read a new one (new generation key) and the old one is forgotten", async () => {
        const view = render(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        act(() => {
            signIn(USER_B);
            view.rerender(tree());
        });
        await waitFor(() => expect(gets("/api/instructor/sessions")).toBe(2));
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        expect(pendingInstructorReads()).toBe(0);
    });

    it("the projection refuses a response without the shape, truncates a long location and keeps the empty list", () => {
        for (const bad of [null, "x", {}, { sessions: "x" }, { sessions: null }, { sessions: [null] }, { sessions: [{ id: 7 }] }, { sessions: [{ ...sessionRow(S1, "x"), weeks: "x" }] }, { sessions: [{ ...sessionRow(S1, "x"), id: undefined }] }]) {
            expect(projectInstructorSessions(bad)).toBeNull();
        }
        expect(projectInstructorSessions({ sessions: [] })).toEqual([]);
        const long = projectInstructorSessions({ sessions: [sessionRow(S1, "x".repeat(600))] })!;
        expect(long[0].location).toHaveLength(512);
        const copy = projectInstructorSessions({ sessions: [noisy(sessionRow(S1, "x"))] })![0];
        expect(Object.keys(copy).sort()).toEqual(["end_date", "id", "location", "session_day", "session_end_time24", "session_season", "session_start_time24", "session_year", "start_date", "weeks"]);
    });

    it("an empty list from the handler is the empty state, a long location still renders", async () => {
        backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [] }));
        const view = render(tree());
        await waitFor(() => expect(text()).toBe("ready||||"));
        view.unmount();
        backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [sessionRow(S1, "y".repeat(600))] }));
        render(tree());
        await waitFor(() => expect(text()).toBe(`ready|||${"y".repeat(512)}|`));
    });

    it("a response without the shape shows 'Unable to load sessions'", async () => {
        backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: MARKERS.freeText }));
        render(tree());
        await waitFor(() => expect(text()).toBe("ready||Unable to load sessions||"));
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

    it("auth resolved but the selections of the scope not loaded yet: no request until they are", async () => {
        store = createAppStore();
        store.dispatch(authResolved("authenticated"));
        render(tree());
        await act(async () => { await Promise.resolve(); });
        expect(backend.calls).toEqual([]);
        expect(selectInstructorGeneration(store.getState())).toBeNull();
        act(() => { store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" })); });
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        expect(gets("/api/instructor/sessions")).toBe(1);
    });

    it("the pure-instructor case loads: the supervisor's session selection is none or unrepresentable", async () => {
        for (const sessionId of ["", "not a uuid !!"]) {
            store = createAppStore();
            store.dispatch(authResolved("authenticated"));
            store.dispatch(scopeSelectionsLoaded({ sessionId, teamId: "", termKey: "", day: "" }));
            const view = render(tree());
            await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
            view.unmount();
        }
    });

    it("the gate selector needs ready AND signed in", () => {
        const fresh = createAppStore();
        expect(selectInstructorGeneration(fresh.getState())).toBeNull();
        fresh.dispatch(authResolved("guest"));
        fresh.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
        expect(selectInstructorGeneration(fresh.getState())).toBeNull();
        fresh.dispatch(identityChanged("authenticated"));
        fresh.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" }));
        expect(selectInstructorGeneration(fresh.getState())).toBe(1);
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
        act(() => {
            signIn(USER_B);
            view.rerender(tree());
        });
        await waitFor(() => expect(gets("/api/instructor/sessions")).toBe(2));
        await act(async () => holdA.release());
        expect(text()).toBe("loading||||");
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
        act(() => {
            signIn(USER_A);
            view.rerender(tree());
        });
        expect(backend.calls.map(({ path }) => path)).toEqual([
            "/api/instructor/sessions", "/api/instructor/sessions", classesPath(S2), "/api/instructor/sessions",
        ]);
        await waitFor(() => expect(text()).toBe("ready|||Pool of A again|"));
        await act(async () => holdClasses.release());
        expect(text()).toBe("ready|||Pool of A again|");
        expect(pendingInstructorReads()).toBe(0);
        // B's remembered session is not applied to A.
        expect(sessionStorage.getItem(`instructor-session:${USER_A}`)).toBeNull();
        expect(recorder.scan()).toEqual({});
        expect(Object.keys(queries())).toEqual([]);
    });
});

describe("same user, outage, unmount", () => {
    it("a token refresh for the same user neither refetches nor resets", async () => {
        render(tree());
        await waitFor(() => expect(text()).toBe("ready|||Pool A,Pool A2|"));
        // What the bridge emits for a same-user refresh: the storage scope event re-reads the selections; no identity action.
        act(() => { store.dispatch(scopeSelectionsLoaded({ sessionId: "", teamId: "", termKey: "", day: "" })); });
        expect(gets("/api/instructor/sessions")).toBe(1);
        expect(text()).toBe("ready|||Pool A,Pool A2|");
    });

    it("an outage shows the provider's own text, which never reaches the store", async () => {
        backend.route("GET /api/instructor/sessions", () => { throw new Error(`Failed to fetch ${MARKERS.token}`); });
        render(tree());
        await waitFor(() => expect(text()).toBe(`ready||Failed to fetch ${MARKERS.token}||`));
        expect(recorder.scan()).toEqual({});
        expect(pendingInstructorReads()).toBe(0);
    });

    it("a failure of the previous account's read, arriving after the identity changed, shows nowhere", async () => {
        const hold = gate<void>();
        backend.route("GET /api/instructor/sessions", async () => {
            await hold.promise;
            throw new Error(`Failed A ${MARKERS.token}`);
        });
        const view = render(tree());
        await waitFor(() => expect(gets("/api/instructor/sessions")).toBe(1));
        backend.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [sessionRow(S2, "Pool B")] }));
        act(() => {
            signIn(USER_B);
            view.rerender(tree());
        });
        await waitFor(() => expect(text()).toBe("ready|||Pool B|"));
        await act(async () => hold.release());
        expect(text()).toBe("ready|||Pool B|");
        expect(pendingInstructorReads()).toBe(0);
    });

    it("401 and 403 texts are shown as the server sent them", async () => {
        for (const [status, body] of [[401, "Unauthorized"], [403, "Forbidden"]] as const) {
            backend.route("GET /api/instructor/sessions", () => textResponse(body, status));
            const view = render(tree());
            await waitFor(() => expect(text()).toBe(`ready||${body}||`));
            view.unmount();
        }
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
        // The shared read is forgotten once it settles, even though its only caller is gone.
        expect(pendingInstructorReads()).toBe(0);
    });

    it("StrictMode shares one schedule request for the remembered selection", async () => {
        sessionStorage.setItem(`instructor-session:${USER_A}`, S1);
        render(tree(true));
        await waitFor(() => expect(text()).toContain(`|${S1}||Pool A,Pool A2|${MARKERS.name}`));
        expect(gets(schedulePath(S1))).toBe(1);
        expect(backend.calls).toHaveLength(1);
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

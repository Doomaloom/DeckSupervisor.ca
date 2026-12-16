// F4: the four selection channels (session, team, term, day) as seen from the store. The facades stay the
// read source and the only writers; the store follows. The day had no event, so DayProvider dispatches.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { ReactReduxContext } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { selectDaySelection, selectSessionSelection, selectTeamSelection, selectTermSelection } from "../../../state/selectors";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider, useDay } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { useCurrentSession } from "../../hooks/useCurrentSession";
import { useCurrentTeam } from "../../hooks/useCurrentTeam";
import { useCurrentTerm } from "../../hooks/useCurrentTerm";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const SESSION_2 = "00000000-0000-4000-8000-0000000000a2";
const TEAM = "00000000-0000-4000-8000-0000000000c1";
const ACCOUNT: Account = {
    id: "user-c", email: "c@example.invalid", first: "Cee", last: "Example",
    sessionId: SESSION, location: "Pool", teamId: TEAM, teamName: "Team C",
};

type Handles = {
    auth?: ReturnType<typeof useAuth>;
    session?: ReturnType<typeof useCurrentSession>;
    team?: ReturnType<typeof useCurrentTeam>;
    term?: ReturnType<typeof useCurrentTerm>;
    day?: ReturnType<typeof useDay>;
};
function Channels({ handles }: { handles: Handles }) {
    handles.auth = useAuth();
    handles.session = useCurrentSession();
    handles.team = useCurrentTeam();
    handles.term = useCurrentTerm();
    handles.day = useDay();
    return null;
}

const EVENTS = ["cob:storage-scope-changed", "cob:current-session-changed", "cob:current-team-changed", "cob:current-term-changed", "cob:selected-day-changed", "instructor-draft"];
const watchEvents = () => {
    const seen: string[] = [];
    const handler = (event: Event) => void seen.push(event.type);
    EVENTS.forEach((name) => window.addEventListener(name, handler));
    return { seen, stop: () => EVENTS.forEach((name) => window.removeEventListener(name, handler)) };
};

let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;
let handles: Handles;
let view: ReturnType<typeof render> | null;

const mount = async (tree?: (children: React.ReactNode) => React.ReactNode) => {
    const inner = <AuthProvider><DayProvider><Channels handles={handles} /></DayProvider></AuthProvider>;
    view = render(
        <React.StrictMode>
            <StoreProvider store={store}>{tree ? tree(inner) : inner}</StoreProvider>
        </React.StrictMode>,
    );
    await waitFor(() => expect(handles.auth?.loading).toBe(false));
};
const state = () => store.getState().selection;

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("guest");
    createAccountBackend([ACCOUNT]);
    recorder = createStoreRecorder();
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    handles = {};
    view = null;
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    recorder.restoreConsole();
    vi.restoreAllMocks();
});

describe("day channel (no event of its own)", () => {
    it("a day chosen through DayProvider reaches the store once, as a selected day, and emits no event", async () => {
        await mount();
        expect(selectDaySelection(store.getState())).toEqual({ kind: "none" });
        const events = watchEvents();
        let restoreStorage = () => {};
        const writes: string[] = [];
        const real = Object.getOwnPropertyDescriptor(window, "sessionStorage")!;
        const original = window.sessionStorage;
        const counting = {
            getItem: (key: string) => original.getItem(key),
            setItem: (key: string, value: string) => {
                writes.push(key);
                original.setItem(key, value);
            },
            removeItem: (key: string) => original.removeItem(key),
        };
        Object.defineProperty(window, "sessionStorage", { configurable: true, value: counting });
        restoreStorage = () => Object.defineProperty(window, "sessionStorage", real);
        const before = recorder.actions.length;
        const revisions = { ...state().revisions };
        act(() => handles.day!.setSelectedDay("Monday"));
        restoreStorage();
        events.stop();
        expect(events.seen).toEqual([]); // changes no observable event
        expect(writes).toEqual(["cob:guest:selectedDay"]); // exactly the existing write, nothing from the store side
        expect(recorder.actions.slice(before).map((a) => a.type)).toEqual(["selection/daySelected"]);
        expect(selectDaySelection(store.getState())).toEqual({ kind: "selected", id: "Monday" });
        expect(handles.day!.selectedDay).toBe("Monday"); // the facade is still the read source
        expect(state().revisions).toEqual(revisions); // the day has no revision counter and moves no other
    });

    it("clearing the day, and a value the guard refuses, are told apart", async () => {
        await mount();
        act(() => handles.day!.setSelectedDay("Tuesday"));
        act(() => handles.day!.setSelectedDay(""));
        expect(selectDaySelection(store.getState())).toEqual({ kind: "none" });
        act(() => handles.day!.setSelectedDay("Zelda Quillfeather"));
        expect(selectDaySelection(store.getState())).toEqual({ kind: "unrepresentable" });
        expect(state().day).toBe("");
        expect(recorder.scan()).toEqual({}); // the refused text never reached an action or a snapshot
        expect(handles.day!.selectedDay).toBe("Zelda Quillfeather"); // the facade keeps whatever it always kept
    });

    it("a day chosen while the scope's selections are not loaded is ignored by the store, and the scope load reads it from storage", async () => {
        await mount();
        act(() => {
            store.dispatch({ type: "auth/identityChanged", payload: { status: "guest" } });
        });
        expect(state().status).toBe("unloaded");
        act(() => handles.day!.setSelectedDay("Friday"));
        expect(state().day).toBe("");
        act(() => setStorageScope("guest")); // the scope event after an identity change
        expect(selectDaySelection(store.getState())).toEqual({ kind: "selected", id: "Friday" });
    });

    it("follows the day of the scope after sign-in and sign-out (read from storage on the scope event)", async () => {
        sessionStorage.setItem("cob:user-c:selectedDay", "Wednesday");
        await mount();
        await act(async () => handles.auth!.signIn(ACCOUNT.email, PASSWORD));
        await waitFor(() => expect(handles.day!.selectedDay).toBe("Wednesday"));
        expect(selectDaySelection(store.getState())).toEqual({ kind: "selected", id: "Wednesday" });
        act(() => handles.day!.setSelectedDay("Thursday"));
        expect(selectDaySelection(store.getState())).toEqual({ kind: "selected", id: "Thursday" });
        await act(async () => handles.auth!.signOut());
        await waitFor(() => expect(store.getState().auth.status).toBe("guest"));
        expect(selectDaySelection(store.getState())).toEqual({ kind: "none" });
        expect(handles.day!.selectedDay).toBe("");
    });

    it("DayProvider without a Provider still works, and a store that throws cannot break the setter", async () => {
        const seen: Handles = {};
        const Probe = () => {
            seen.day = useDay();
            return null;
        };
        const bare = render(<DayProvider><Probe /></DayProvider>);
        act(() => seen.day!.setSelectedDay("Monday"));
        expect(seen.day!.selectedDay).toBe("Monday");
        expect(sessionStorage.getItem("cob:guest:selectedDay")).toBe("Monday");
        bare.unmount();
        const broken = { store: { dispatch: () => { throw new Error("store is broken"); } } } as unknown as React.ContextType<typeof ReactReduxContext>;
        const withBroken = render(
            <ReactReduxContext.Provider value={broken}><DayProvider><Probe /></DayProvider></ReactReduxContext.Provider>,
        );
        act(() => seen.day!.setSelectedDay("Tuesday"));
        expect(seen.day!.selectedDay).toBe("Tuesday");
        expect(sessionStorage.getItem("cob:guest:selectedDay")).toBe("Tuesday");
        withBroken.unmount();
    });
});

describe("session, team and term: the facade or setter writes once, the store follows once", () => {
    it("session selection and same-session reselection: one revision step per event, the facade reads the same id", async () => {
        await mount();
        const events = watchEvents();
        act(() => setCurrentSessionId(SESSION));
        expect(selectSessionSelection(store.getState())).toEqual({ kind: "selected", id: SESSION });
        expect(state().revisions.session).toBe(1);
        act(() => setCurrentSessionId(SESSION)); // reselection: the facade refreshes on it, so does the revision
        expect(state().revisions.session).toBe(2);
        act(() => setCurrentSessionId(SESSION_2));
        expect(selectSessionSelection(store.getState())).toEqual({ kind: "selected", id: SESSION_2 });
        events.stop();
        expect(events.seen.filter((name) => name === "cob:current-session-changed")).toHaveLength(3);
        expect(handles.session!.sessionId).toBe(SESSION_2);
    });

    it("team and term set through the facades", async () => {
        await mount();
        act(() => handles.team!.setCurrentTeamId(TEAM));
        act(() => handles.term!.setCurrentTermKey("fall-2026"));
        expect(selectTeamSelection(store.getState())).toEqual({ kind: "selected", id: TEAM });
        expect(selectTermSelection(store.getState())).toEqual({ kind: "selected", id: "fall-2026" });
        expect(handles.team!.currentTeamId).toBe(TEAM);
        expect(handles.term!.currentTermKey).toBe("fall-2026");
        act(() => handles.term!.clearCurrentTerm());
        act(() => handles.team!.setCurrentTeamId(""));
        expect(selectTermSelection(store.getState())).toEqual({ kind: "none" });
        expect(selectTeamSelection(store.getState())).toEqual({ kind: "none" });
        expect(state().revisions).toMatchObject({ team: 2, term: 2 });
    });

    it("a term the grammar cannot read is selected but unrepresentable, never a blank", async () => {
        await mount();
        act(() => handles.term!.setCurrentTermKey("spring/summer-2026"));
        expect(selectTermSelection(store.getState())).toEqual({ kind: "unrepresentable" });
        expect(handles.term!.currentTermKey).toBe("spring/summer-2026");
    });

    it("the instructor session selection stays independent: not mirrored, and still removed on sign-out", async () => {
        await mount();
        await act(async () => handles.auth!.signIn(ACCOUNT.email, PASSWORD));
        await waitFor(() => expect(handles.auth!.user?.id).toBe("user-c"));
        sessionStorage.setItem("instructor-session:user-c", SESSION_2);
        act(() => setCurrentSessionId(SESSION));
        expect(selectSessionSelection(store.getState())).toEqual({ kind: "selected", id: SESSION });
        expect(JSON.stringify(recorder.actions)).not.toContain(SESSION_2);
        await act(async () => handles.auth!.signOut());
        expect(sessionStorage.getItem("instructor-session:user-c")).toBeNull();
        expect(JSON.stringify(recorder.snapshots)).not.toContain(SESSION_2);
    });
});

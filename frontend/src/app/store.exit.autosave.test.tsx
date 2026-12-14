// F3 exit test: unmount during autosave. The real lesson-editor logic (draft, 100 ms autosave, the
// "instructor-draft" event) runs under the store bridge against a synthetic backend. New file: the
// existing LessonEditor characterization tests are untouched.
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLessonEditorLogic } from "../features/instructor/LessonPlans/LessonEditor/LessonEditor.logic";
import { setStorageScope } from "../lib/storage/storageScope";
import { type BridgeSources, browserBridgeSources, startStoreBridge } from "../state/bridge/storeBridge";
import { gate, installFakeBackend, jsonResponse } from "../test/fakeBackend";
import { createStoreRecorder } from "../test/storeRecorder";
import { StoreProvider } from "./StoreProvider";
import { createAppStore } from "./store";

const PLAN_URL = "/api/instructor/sessions/s1/classes/c1/plans/2026-10-05";
const row = { skill: "Fake skill", activity: "Fake activity", location: "Lane", duration: 5 };
const props = { sessionId: "s1", classId: "c1", week: "2026-10-05", level: "", lessonDuration: 30 };

type Logic = ReturnType<typeof useLessonEditorLogic> & { edit: (i: number, p: object) => void };
let logic: Logic;
function Editor() {
    logic = useLessonEditorLogic(props) as Logic;
    return null;
}
let setShow: (show: boolean) => void;
function Page() {
    const [show, set] = useState(true);
    setShow = set;
    return show ? <Editor /> : <p>away</p>;
}

let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;
let backend: ReturnType<typeof installFakeBackend>;
let putGate: ReturnType<typeof gate<Response>>;

function mount() {
    const router = createMemoryRouter([{ path: "/", element: <Page /> }]);
    return render(
        <StoreProvider store={store}>
            <RouterProvider router={router} />
        </StoreProvider>,
    );
}
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const puts = () => backend.callsTo(`PUT ${PLAN_URL}`);

beforeEach(async () => {
    vi.useFakeTimers();
    setStorageScope("guest");
    recorder = createStoreRecorder();
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    backend = installFakeBackend();
    putGate = gate<Response>();
    backend.route(`GET ${PLAN_URL}`, () => jsonResponse({ plan: { session_id: "s1", class_id: "c1", week: "2026-10-05", rows: [row], curriculum_level: null, updated_at: "2026-10-01T00:00:00Z" } }));
    backend.route(`PUT ${PLAN_URL}`, () => putGate.promise);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    recorder.restoreConsole();
});

describe("unmount during autosave", () => {
    it("mirrors dirty while editing and clears it when the editor unmounts with its save in flight; the late result changes nothing", async () => {
        const view = mount();
        await settle();
        expect(store.getState().dirty.instructorDraft).toBe(false);
        await act(async () => logic.edit(0, { duration: 10 }));
        expect(store.getState().dirty.instructorDraft).toBe(true);
        await tick(100);
        expect(puts()).toHaveLength(1);
        const actionsBefore = recorder.actions.length;

        act(() => setShow(false));
        expect(store.getState().dirty.instructorDraft).toBe(false);
        const afterUnmount = recorder.actions.length;
        expect(afterUnmount).toBe(actionsBefore + 1); // exactly one: the dirty flag cleared by the editor's own cleanup event

        putGate.release(jsonResponse({}, 200));
        await tick(5000);
        expect(recorder.actions.length).toBe(afterUnmount); // the late result reached neither the store nor a state setter
        expect(puts()).toHaveLength(1); // no second save
        expect(recorder.scan()).toEqual({});
        // no console output other than the router's own future-flag notice
        expect(recorder.consoleLines.filter((l) => !l.includes("React Router Future Flag"))).toEqual([]);
        view.unmount();
    });

    it("unmounting before the 100 ms timer fires sends no save and leaves the flag clean", async () => {
        const view = mount();
        await settle();
        await act(async () => logic.edit(0, { duration: 10 }));
        expect(store.getState().dirty.instructorDraft).toBe(true);
        act(() => setShow(false));
        expect(store.getState().dirty.instructorDraft).toBe(false);
        await tick(5000);
        expect(puts()).toHaveLength(0);
        expect(vi.getTimerCount()).toBe(0);
        view.unmount();
    });

    it("an identity change while the draft is dirty clears the mirrored flag and leaves one listener set", async () => {
        const view = mount();
        const listeners: Array<(userId: string | null) => void> = [];
        const sources: BridgeSources = {
            ...browserBridgeSources,
            onAuthUserChanged: (listener) => {
                listeners.push(listener);
                return () => listeners.splice(listeners.indexOf(listener), 1);
            },
        };
        // the provider already runs the real bridge for this store; a second owner shares it, so the fake source is never used
        const second = startStoreBridge(store, sources);
        expect(listeners).toHaveLength(0);
        second.stop();
        await settle();
        await act(async () => logic.edit(0, { duration: 10 }));
        expect(store.getState().dirty.instructorDraft).toBe(true);
        const generation = store.getState().auth.generation;
        act(() => {
            store.dispatch({ type: "auth/identityChanged", payload: { status: "authenticated" } });
        });
        expect(store.getState().auth.generation).toBe(generation + 1);
        expect(store.getState().dirty.instructorDraft).toBe(false);
        view.unmount();
    });
});

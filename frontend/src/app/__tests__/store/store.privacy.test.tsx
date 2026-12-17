// F3 privacy tests (plan: "Test with synthetic name, phone, email, token and free-text markers in
// successful and failed requests"). Markers sit in responses, errors and inputs. Every dispatched
// action (type, payload, meta, error), every state snapshot, the RTK Query cache keys and all console
// output are recorded and scanned. Positive controls prove the scanner sees a marker on each channel.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { setCurrentTeamId } from "../../../lib/storage/teamStorage";
import { setCurrentTermKey } from "../../../lib/storage/termStorage";
import { setSelectedDay } from "../../../lib/storage/storage";
import { fetchCurrentSession } from "../../../lib/serverApi";
import { baseApi } from "../../../state/api/baseApi";
import { instructorDraftDirtyChanged } from "../../../state/slices/dirtySlice";
import { type Account, createAccountBackend, type DisplayLog, FacadeProbe, PASSWORD, type ProbeHandles } from "../../../test/accountHarness";
import { textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, findMarkers, MARKERS } from "../../../test/storeRecorder";
import { AuthProvider } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";

// Every private field of the synthetic account carries a marker.
const PRIVATE: Account = {
    id: "user-p",
    email: MARKERS.email,
    first: MARKERS.name.split(" ")[0],
    last: MARKERS.name.split(" ")[1],
    sessionId: "00000000-0000-4000-8000-0000000000b3",
    location: MARKERS.freeText,
    teamId: "00000000-0000-4000-8000-0000000000c5",
    teamName: `${MARKERS.name} swim team`,
};

// An endpoint written the way F4 should write one: validated projection out, safe code on failure.
const reviewed = baseApi.injectEndpoints({
    endpoints: (build) => ({
        sessionMode: build.query<{ id: string; mode: string }, { sessionId: string }>({
            queryFn: async ({ sessionId }) => {
                try {
                    const data = await fetchCurrentSession(sessionId);
                    return { data: { id: String(data.session?.id ?? ""), mode: String(data.access.mode) } };
                } catch {
                    return { error: { code: "request_failed" } };
                }
            },
        }),
        // The anti-pattern: the whole response object ends up in the cache.
        leakyRaw: build.query<unknown, { note: string }>({
            queryFn: async () => ({ data: await fetchCurrentSession("00000000-0000-4000-8000-0000000000b3") }),
        }),
    }),
});

let backend: ReturnType<typeof createAccountBackend>;
let recorder: ReturnType<typeof createStoreRecorder>;
let store: ReturnType<typeof createAppStore>;
let log: DisplayLog;
let handles: ProbeHandles;
let view: ReturnType<typeof render> | null;

async function mount() {
    view = render(
        <React.StrictMode>
            <StoreProvider store={store}>
                <AuthProvider>
                    <DayProvider>
                        <FacadeProbe log={log} handles={handles} />
                    </DayProvider>
                </AuthProvider>
            </StoreProvider>
        </React.StrictMode>,
    );
    await waitFor(() => expect(handles.auth?.loading).toBe(false));
}

beforeEach(() => {
    sessionStorage.clear();
    setStorageScope("guest");
    backend = createAccountBackend([PRIVATE]);
    recorder = createStoreRecorder({ markers: [PRIVATE.id, PRIVATE.email] });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    log = [];
    handles = {};
    view = null;
    sessionStorage.setItem("cob:user-p:currentSessionId", "00000000-0000-4000-8000-0000000000b3");
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut().catch(() => {});
    recorder.restoreConsole();
});

describe("no private marker reaches the store, its actions, its cache keys or the console", () => {
    it("successful sign-in with markers in the profile, session, team and auth response", async () => {
        backend = createAccountBackend([PRIVATE], { sessionExtras: { access_token: MARKERS.token, phone: MARKERS.phone } });
        await mount();
        await act(async () => handles.auth!.signIn(PRIVATE.email, PASSWORD));
        await waitFor(() => expect(log.at(-1)).toContain(MARKERS.freeText));
        // the facades do hold the private data (their behaviour is unchanged) ...
        expect(log.join("\n")).toContain("Zelda");
        // ... and the store, its actions and the console do not
        expect(recorder.scan()).toEqual({});
        // F5: the capability flags now have their source (the account read of a part-time or full-time account); the profile itself is still not in the store
        expect(store.getState().auth).toEqual({ status: "authenticated", generation: 1, capabilities: { instructor: true, supervisor: true } });
        // the user id and the session user's email appear in no action, snapshot, cache key or console line
        expect(JSON.stringify(recorder.actions)).not.toContain(PRIVATE.id);
        expect(recorder.snapshots.join("\n")).not.toContain(PRIVATE.id);
        expect(recorder.snapshots.join("\n")).not.toContain(PRIVATE.email);
    });

    it("a reload while signed in (the first answer is an authenticated user): the user id and email appear nowhere", async () => {
        backend.setServerUser(PRIVATE);
        await mount();
        await waitFor(() => expect(log.at(-1)).toContain(MARKERS.freeText));
        expect(store.getState().auth).toMatchObject({ status: "authenticated", generation: 0 });
        expect(recorder.actions.some((a) => a.type === "auth/resolved")).toBe(true);
        expect(JSON.stringify(recorder.actions)).not.toContain(PRIVATE.id);
        expect(recorder.scan()).toEqual({});
    });

    it("failed sign-in whose error text carries every marker", async () => {
        backend.fake.setFallback(async (req) =>
            req.path === "/api/auth/sign-in"
                ? textResponse(`Invalid login for ${MARKERS.name} ${MARKERS.email} ${MARKERS.phone} ${MARKERS.token} ${MARKERS.freeText}`, 401)
                : textResponse("Unauthorized", 401)
        );
        await mount();
        let message = "";
        await act(async () => {
            await handles.auth!.signIn(MARKERS.email, MARKERS.token).catch((e: Error) => void (message = e.message));
        });
        expect(message).toContain("Check your email and password");
        expect(findMarkers(message)).toHaveLength(0);
        expect(recorder.scan()).toEqual({});
        expect(store.getState().auth.generation).toBe(0);
    });

    it("selection and scope changes driven with marker-bearing inputs", async () => {
        await mount();
        const inputs = [MARKERS.name, MARKERS.email, MARKERS.phone, MARKERS.token, MARKERS.freeText];
        for (const input of inputs) {
            act(() => setCurrentSessionId(input));
            act(() => setCurrentTeamId(input));
            act(() => setCurrentTermKey(input));
            act(() => setSelectedDay(input));
        }
        act(() => window.dispatchEvent(new CustomEvent("instructor-draft", { detail: MARKERS.freeText })));
        act(() => setStorageScope(MARKERS.email)); // a scope that itself looks like an email
        act(() => setCurrentSessionId(MARKERS.name));
        act(() => setStorageScope(PRIVATE.id));
        act(() => setStorageScope(MARKERS.email)); // reads back the marker value stored under that scope
        expect(recorder.scan()).toEqual({});
        expect(store.getState().selection).toMatchObject({ sessionId: "", teamId: "", termKey: "", day: "" });
        // ids that are ids still pass
        act(() => setCurrentSessionId("00000000-0000-4000-8000-0000000000b5"));
        expect(store.getState().selection.sessionId).toBe("00000000-0000-4000-8000-0000000000b5");
        expect(recorder.actions.some((a) => a.type === "selection/sessionSelected")).toBe(true);
    });

    it("an existing fetch-backed flow through a reviewed RTK Query endpoint: success, failure and cache keys", async () => {
        await mount();
        await act(async () => handles.auth!.signIn(PRIVATE.email, PASSWORD));
        await waitFor(() => expect(log.at(-1)).toContain(MARKERS.freeText));
        const ok = await store.dispatch(reviewed.endpoints.sessionMode.initiate({ sessionId: "00000000-0000-4000-8000-0000000000b3" }));
        expect(ok.data).toEqual({ id: "00000000-0000-4000-8000-0000000000b3", mode: "owner" });
        backend.setServerUser(null); // the next read answers an error whose text carries markers
        backend.fake.setFallback(async () => textResponse(`boom ${MARKERS.name} ${MARKERS.token}`, 500));
        const failed = await store.dispatch(reviewed.endpoints.sessionMode.initiate({ sessionId: "00000000-0000-4000-8000-0000000000b4" }, { forceRefetch: true }));
        expect(failed.error).toEqual({ code: "request_failed" });
        expect(Object.keys(store.getState().api.queries)).toEqual([
            'sessionMode({"sessionId":"00000000-0000-4000-8000-0000000000b3"})',
            'sessionMode({"sessionId":"00000000-0000-4000-8000-0000000000b4"})',
        ]);
        expect(recorder.scan()).toEqual({});
    });

    it("provider outage: nothing private in any store channel (the facades' own console logging of the error text is separate)", async () => {
        backend.setServerUser(PRIVATE);
        backend.fake.setFallback(async () => textResponse(`provider down ${MARKERS.name} ${MARKERS.email}`, 503));
        await mount();
        const found = recorder.scan();
        const storeChannels = Object.keys(found).filter((channel) => !channel.startsWith("console["));
        expect(storeChannels).toEqual([]);
        // Existing behaviour outside Redux, recorded rather than changed in F3: AuthContext logs the raw error.
        expect(recorder.consoleLines.some((l) => l.includes("Failed to bootstrap auth session"))).toBe(true);
    });
});

describe("positive controls: the scanner finds a deliberately placed marker on every channel", () => {
    it("the signed-in user's id and email count as markers on every channel", () => {
        store.dispatch({ type: "auth/resolved", payload: { status: "authenticated", userId: PRIVATE.id } });
        store.dispatch({ type: "leak/email", payload: PRIVATE.email });
        console.warn(`signed in as ${PRIVATE.id}`);
        const found = recorder.scan();
        expect(Object.keys(found).some((k) => k.startsWith("action[") && k.endsWith("auth/resolved"))).toBe(true);
        expect(Object.keys(found).some((k) => k.startsWith("state["))).toBe(false); // reducers drop unknown fields
        expect(Object.keys(found).some((k) => k.startsWith("console["))).toBe(true);
        expect(JSON.stringify(found)).toContain(PRIVATE.id.toLowerCase());
    });

    it("action payload, meta and error", () => {
        store.dispatch({ type: "leak/payload", payload: { who: MARKERS.name } });
        store.dispatch({ type: "leak/meta", payload: 1, meta: { arg: MARKERS.email } });
        store.dispatch({ type: "leak/error", error: { message: `failed ${MARKERS.token}` } });
        const found = recorder.scan();
        expect(Object.keys(found).some((k) => k.endsWith("leak/payload"))).toBe(true);
        expect(Object.keys(found).some((k) => k.endsWith("leak/meta"))).toBe(true);
        expect(Object.keys(found).some((k) => k.endsWith("leak/error"))).toBe(true);
    });

    it("state snapshots", () => {
        const leaky = createAppStore(
            { selection: { status: "loaded", sessionId: MARKERS.name, teamId: "", termKey: "", day: "", unrepresentable: { session: false, team: false, term: false, day: false }, revisions: { scope: 0, session: 0, team: 0, term: 0 } } },
            { extraMiddleware: [recorder.middleware] },
        );
        recorder.attach(leaky);
        leaky.dispatch({ type: "noop" });
        expect(Object.keys(recorder.scan()).some((k) => k.startsWith("state["))).toBe(true);
    });

    it("RTK Query cache keys and the cached response", async () => {
        await store.dispatch(reviewed.endpoints.leakyRaw.initiate({ note: MARKERS.email }));
        const found = recorder.scan();
        expect(found.cacheKeys).toBeDefined();
        expect(Object.keys(found).some((k) => k.startsWith("state["))).toBe(true);
    });

    it("console output", () => {
        console.error("oops", { who: MARKERS.phone });
        expect(Object.keys(recorder.scan())).toEqual(["console[0]"]);
    });

    it("the action creators sanitise before dispatch, so even the raw action carries no marker", () => {
        store.dispatch(instructorDraftDirtyChanged(MARKERS.name as unknown as boolean));
        expect(recorder.actions.at(-1)?.payload).toBe(false);
        expect(recorder.scan()).toEqual({});
    });
});

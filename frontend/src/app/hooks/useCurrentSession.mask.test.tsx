// The identity mask of useCurrentSession, from the first render after an identity change: no session, mode none and
// loading true while the new identity's read is outstanding; and NO mask for a same-user token refresh.
import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { refreshSession, signOut as clientSignOut } from "../../lib/auth/authClient";
import { type Account, createAccountBackend, PASSWORD } from "../../test/accountHarness";
import { gate, jsonResponse } from "../../test/fakeBackend";
import { AuthProvider, useAuth } from "../providers/AuthContext";
import { DayProvider } from "../providers/DayContext";
import { StoreProvider } from "../providers/StoreProvider";
import { createAppStore } from "../store";
import { useCurrentSession } from "./useCurrentSession";

const SESSION = "00000000-0000-4000-8000-0000000000b1";
const A: Account = { id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA", sessionId: SESSION, location: "POOL-A", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "T" };
const B: Account = { ...A, id: "user-b", email: "bob.b@example.invalid", first: "BobB", location: "POOL-B" };

let backend: ReturnType<typeof createAccountBackend>;
let auth: ReturnType<typeof useAuth> | undefined;
let view: ReturnType<typeof render> | null;
let lines: Array<{ session: string | null; mode: string; loading: boolean }>;
let held: Array<ReturnType<typeof gate<void>>>;

function Probe() {
    const { session, access, loading } = useCurrentSession();
    auth = useAuth();
    const line = { session: session?.location ?? null, mode: access.mode, loading };
    React.useLayoutEffect(() => { lines.push(line); }, [line.session, line.mode, line.loading]);
    return null;
}
const answerFor = (a: Account) => ({ session: { id: SESSION, team_id: a.teamId, created_by: a.id, session_day: "Monday", session_season: "fall", session_year: 2026, start_date: null, end_date: null, location: a.location, source_locations: [], session_start_time24: null, session_end_time24: null, instructors: [] }, access: { mode: "owner", allowRosterEdits: true } });
/** Holds every read after the first (the first one is A's initial load). */
function holdLater() {
    let n = 0;
    backend.fake.route(`GET /api/sessions/current/${SESSION}`, async () => {
        n += 1;
        const user = backend.serverUser();
        if (n > 1) { const g = gate<void>(); held.push(g); await g.promise; }
        return jsonResponse(answerFor(user ?? A));
    });
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A, B]);
    backend.setServerUser(A);
    auth = undefined; view = null; lines = []; held = [];
    sessionStorage.setItem("cob:user-a:currentSessionId", SESSION);
    sessionStorage.setItem("cob:user-b:currentSessionId", SESSION);
    holdLater();
});
afterEach(async () => { view?.unmount(); await clientSignOut().catch(() => {}); });

async function mount() {
    view = render(<StoreProvider store={createAppStore()}><AuthProvider><DayProvider><Probe /></DayProvider></AuthProvider></StoreProvider>);
    await waitFor(() => expect(auth?.loading).toBe(false));
    await waitFor(() => expect(lines.at(-1)).toMatchObject({ session: "POOL-A", mode: "owner", loading: false }));
}

describe("identity mask", () => {
    it("account A to B with B's read outstanding: every render after the change shows no session, mode none, loading", async () => {
        await mount();
        const mark = lines.length;
        await act(async () => { await auth!.signIn(B.email, PASSWORD); });
        await settle();
        const after = lines.slice(mark);
        expect(after.length).toBeGreaterThan(0);
        for (const line of after) expect(line).toEqual({ session: null, mode: "none", loading: true });
        await act(async () => { held.forEach((g) => g.release()); await new Promise((resolve) => setTimeout(resolve, 30)); });
        expect(lines.at(-1)).toEqual({ session: "POOL-B", mode: "owner", loading: false });
    });

    it("a same-user token refresh never masks: A's session and mode stay on screen while the re-read is outstanding", async () => {
        await mount();
        const mark = lines.length;
        await act(async () => { await refreshSession(); });
        await settle();
        expect(held.length).toBeGreaterThan(0); // the re-read is outstanding
        for (const line of lines.slice(mark)) expect(line).toMatchObject({ session: "POOL-A", mode: "owner" });
        await act(async () => { held.forEach((g) => g.release()); await new Promise((resolve) => setTimeout(resolve, 30)); });
        expect(lines.at(-1)).toEqual({ session: "POOL-A", mode: "owner", loading: false });
    });
});

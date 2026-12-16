// F5 resource 2: the session and schematic requests are exactly what they were (URL, method, credentials, headers,
// body, no extra init key, no signal), and a successful write, only a successful one, tells the shared loader once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onSessionDataWritten } from "../../sessionDataEvents";
import { createSession, createSessionShare, deleteSession, fetchCurrentSession, fetchMySessions, fetchSessionInstructors, fetchSharedSessionsToday, fetchTeamSessions, searchLinkableProfiles, updateSession } from "./sessions";
import { fetchSchematic, fetchSchematics, upsertSchematic } from "../planning/schematics";

const S = "00000000-0000-4000-8000-0000000000b1";
let fetchMock: ReturnType<typeof vi.fn>;
let writes: string[];
let off: () => void;

beforeEach(() => {
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    writes = [];
    off = onSessionDataWritten((kind) => writes.push(kind));
});
afterEach(() => {
    off();
    vi.unstubAllGlobals();
});

const JSON_HEADERS = { "Content-Type": "application/json" };
const init = (extra: Record<string, unknown> = {}) => ({ credentials: "include", headers: JSON_HEADERS, body: undefined, ...extra });

describe("reads", () => {
    it.each([
        ["fetchCurrentSession", () => fetchCurrentSession(S), `/api/sessions/current/${S}`],
        ["fetchMySessions", () => fetchMySessions(), "/api/sessions/mine"],
        ["fetchSharedSessionsToday", () => fetchSharedSessionsToday(), "/api/session-shares/today"],
        ["fetchTeamSessions with select", () => fetchTeamSessions("t 1", "id,location"), "/api/teams/t%201/sessions?select=id%2Clocation"],
        ["fetchTeamSessions without select", () => fetchTeamSessions("t1"), "/api/teams/t1/sessions?"],
        ["fetchSessionInstructors", () => fetchSessionInstructors(S), `/api/sessions/${S}/instructors`],
        ["searchLinkableProfiles", () => searchLinkableProfiles(S, "a b"), `/api/sessions/${S}/linkable-profiles?q=a+b`],
        ["fetchSchematic", () => fetchSchematic(S), `/api/schematics/${S}`],
        ["fetchSchematics", () => fetchSchematics([S, "x"]), `/api/schematics?sessionIds=${S}%2Cx`],
    ])("%s sends a plain GET and tells nobody", async (_name, call, url) => {
        await call();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]).toEqual([url, init()]);
        expect(Object.keys(fetchMock.mock.calls[0][1]).sort()).toEqual(["body", "credentials", "headers"]);
        expect(writes).toEqual([]);
    });
});

describe("writes", () => {
    it.each([
        ["createSession", () => createSession({ a: 1 }), "/api/sessions", "POST", { a: 1 }, "session"],
        ["updateSession", () => updateSession(S, { a: 1 }), `/api/sessions/${S}`, "PATCH", { a: 1 }, "session"],
        ["deleteSession", () => deleteSession(S), `/api/sessions/${S}`, "DELETE", undefined, "session"],
        ["createSessionShare", () => createSessionShare({ session_id: S }), "/api/session-shares", "POST", { session_id: S }, "share"],
        ["upsertSchematic", () => upsertSchematic(S, { codes: ["a"], instructors: ["b"] }), `/api/schematics/${S}`, "PUT", { data: { codes: ["a"], instructors: ["b"] } }, "schematic"],
    ])("%s: same request, one notification after success", async (_name, call, url, method, body, kind) => {
        await call();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]).toEqual([url, init({ method, body: body === undefined ? undefined : JSON.stringify(body) })]);
        expect(writes).toEqual([kind]);
    });

    it.each([
        ["createSession", () => createSession({ a: 1 })],
        ["updateSession", () => updateSession(S, {})],
        ["deleteSession", () => deleteSession(S)],
        ["createSessionShare", () => createSessionShare({ session_id: S })],
        ["upsertSchematic", () => upsertSchematic(S, { codes: [], instructors: [] })],
    ])("%s: a refused write notifies nobody and keeps its error text", async (_name, call) => {
        fetchMock.mockResolvedValueOnce(new Response("Forbidden\nnot yours", { status: 403 }));
        await expect(call()).rejects.toThrow("Forbidden\nnot yours");
        expect(writes).toEqual([]);
    });

    it("a throwing listener cannot fail a write that succeeded", async () => {
        const off2 = onSessionDataWritten(() => { throw new Error("listener"); });
        await expect(deleteSession(S)).resolves.toBeDefined();
        off2();
        expect(writes).toEqual(["session"]);
    });
});

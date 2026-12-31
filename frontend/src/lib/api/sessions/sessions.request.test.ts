// Pin the HTTP request and the loader invalidations after each successful write.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onSessionDataWritten } from "../../sessionDataEvents";
import { fetchTeamSessions, sessionsApi } from "./sessions";
import { schematicsApi } from "../planning/schematics";

const S = "00000000-0000-4000-8000-0000000000b1";
const layout = { data: { version: 1 as const, assignments: [], spaces: [] }, expected_revision: 3 };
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
    it("keeps draft instructor searches in the request body and sends no write notification", async () => {
        const { signal } = new AbortController();
        const body = { names: ["Avery Lee"] };
        await sessionsApi.instructorMatches(body, signal);
        expect(fetchMock.mock.calls).toEqual([[
            "/api/accounts/instructor-matches", init({ method: "POST", body: JSON.stringify(body), signal }),
        ]]);
        expect(writes).toEqual([]);
    });

    it("sends a cancellable instructor name query and preserves the server's retry delay", async () => {
        const { signal } = new AbortController();
        fetchMock.mockResolvedValueOnce(new Response('{"error":"rate_limited"}', {
            status: 429, headers: { "Retry-After": "17" },
        }));
        await expect(sessionsApi.searchInstructorAccounts(S, "Al & Jo", signal))
            .rejects.toMatchObject({ status: 429, retryAfterSeconds: 17 });
        expect(fetchMock.mock.calls).toEqual([[
            `/api/accounts/lookup?purpose=session_link&context=${S}&name=Al+%26+Jo`, init({ signal }),
        ]]);
        expect(writes).toEqual([]);
    });

    it.each([
        ["sessionsApi.current", () => sessionsApi.current(S), `/api/sessions/current/${S}`],
        ["sessionsApi.current with page", () => sessionsApi.current(S, undefined, "rosters"), `/api/sessions/current/${S}?include=rosters`],
        ["sessionsApi.mine", () => sessionsApi.mine(), "/api/sessions/mine"],
        ["sessionsApi.mine with assignments", () => sessionsApi.mine(undefined, "instructor"), "/api/sessions/mine?include=instructor"],
        ["fetchTeamSessions", () => fetchTeamSessions("t 1"), "/api/teams/t%201/sessions"],
        ["sessionsApi.lookupLinkAccount", () => sessionsApi.lookupLinkAccount(S, "a+b@example.invalid"),
            `/api/accounts/lookup?purpose=session_link&context=${S}&email=a%2Bb%40example.invalid`],
        ["schematicsApi.get", () => schematicsApi.get(S), `/api/schematics/${S}`],
        ["schematicsApi.list", () => schematicsApi.list([S, "x"]), `/api/schematics?sessionIds=${S}%2Cx`],
    ])("%s sends a plain GET and tells nobody", async (_name, call, url) => {
        await call();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]).toEqual([url, init()]);
        expect(Object.keys(fetchMock.mock.calls[0][1]).sort()).toEqual(["body", "credentials", "headers"]);
        expect(writes).toEqual([]);
    });
});

describe("writes", () => {
    const draft = {
        csv: true as const, centre_id: "centre", program_id: "swimming", weekday: 1,
        start_date: "2026-09-07", end_date: "2026-10-26", start_time: "09:00", end_time: "10:00",
    };
    const update = { start_time: "08:30", expected_revision: 3 };
    const cases = [
        ["create", () => sessionsApi.create(draft), "/api/sessions", "POST", draft, "session"],
        ["update", () => sessionsApi.update(S, update), `/api/sessions/${S}`, "PATCH", update, "session"],
        ["archive", () => sessionsApi.archive(S), `/api/sessions/${S}`, "DELETE", undefined, "session"],
        ["replaceInstructors", () => sessionsApi.replaceInstructors(S, [], 5, "schematic"),
            `/api/sessions/${S}/instructors?setup=schematic`, "PUT", { roster: [], expected_revision: 5 }, "session"],
        ["linkInstructor", () => sessionsApi.linkInstructor(S, "slot/1", null),
            `/api/sessions/${S}/instructors/slot%2F1/link`, "PUT", { account_id: null }, "session"],
        ["replaceClasses", () => sessionsApi.replaceClasses(S, [], 7),
            `/api/sessions/${S}/classes`, "PUT", { classes: [], expected_revision: 7 }, "session"],
        ["saveCsvSchedule", () => sessionsApi.saveCsvSchedule(S, [], 2, 8),
            `/api/sessions/${S}/csv-schedule`, "PUT", { classes: [], new_slots: 2, expected_revision: 8 }, "session"],
        ["schematicsApi.save", () => schematicsApi.save(S, layout), `/api/schematics/${S}`, "PUT", layout, "schematic"],
    ] as const;

    it.each(cases)("%s sends the expected request and notifies once on success", async (_name, call, url, method, body, kind) => {
        await call();
        expect(fetchMock.mock.calls).toEqual([[url, init({ method, body: JSON.stringify(body) })]]);
        expect(writes).toEqual([kind]);
    });

    it.each(cases)("%s preserves errors without invalidating reads or retrying", async (_name, call) => {
        fetchMock.mockResolvedValueOnce(new Response("Forbidden\nnot yours", { status: 403 }));
        await expect(call()).rejects.toThrow("Forbidden\nnot yours");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(writes).toEqual([]);
    });

    it("saves the teaching changes and layout together, then invalidates both reads", async () => {
        const changes = { ...layout, classes: [], expected_session_revision: 8 };
        await schematicsApi.save(S, changes);
        expect(fetchMock.mock.calls).toEqual([[
            `/api/schematics/${S}`, init({ method: "PUT", body: JSON.stringify(changes) }),
        ]]);
        expect(writes).toEqual(["schematic", "session"]);
    });

    it("a throwing listener cannot fail a write that succeeded", async () => {
        const off2 = onSessionDataWritten(() => { throw new Error("listener"); });
        await expect(sessionsApi.archive(S)).resolves.toBeDefined();
        off2();
        expect(writes).toEqual(["session"]);
    });
});

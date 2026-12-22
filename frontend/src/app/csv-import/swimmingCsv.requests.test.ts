import { afterEach, expect, it, vi } from "vitest";
import { commitCsvImport } from "../../features/decksupervisor/Rosters/v2RosterSync";
import { parseRosterCsvLocal } from "../../shared/csv/csvUtils";
import { matchImportBlocks } from "../../shared/csv/importSelection";
import { prepareSessionImport } from "../../shared/csv/sessionImport";
import { inspectSwimmingSessions, openSwimmingSession } from "./swimmingCsv";

const current = () => true;
const pool = { id: "centre", name: "Main Pool" };
const schedule = {
    id: "s", access: "responsible", revision: 1, centre_id: pool.id, centre_name: pool.name,
    weekday: 6, start_date: "2026-09-12", end_date: "2026-11-14", start_time: "09:00", end_time: "09:30",
    season: "Fall", year: 2026,
};
const windowFilter = { weekday: 6, start_date: schedule.start_date, end_date: schedule.end_date };

function parse(count: number) {
    const codes = Array.from({ length: count }, (_, i) => String(1001 + i));
    const parsed = parseRosterCsvLocal([
        "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,AttendeeStatus",
        ...codes.flatMap(code => Array.from({ length: 8 }, (_, i) =>
            code + ",Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Main Pool,Local Swimmer " + i + ",416-555-0100,Confirmed")),
    ].join("\n"));
    const classes = codes.map((code, i) => ({
        id: "c" + i, code, session_instructor_id: "slot" + i,
        start_time: "09:00", end_time: "09:30", level: "Swimmer 1",
    }));
    return { ...parsed, classes };
}

afterEach(() => vi.unstubAllGlobals());

for (const mode of ["existing", "changed", "known centre", "new centre"]) {
    it.each([1, 20, 80])("bounds requests through " + mode + " import with %i classes", async count => {
        const existing = mode === "existing" || mode === "changed";
        const revision = mode === "existing" ? 1 : mode === "changed" ? 2 : 3;
        const onSlots = vi.fn();
        const { candidates, classes, rosters } = parse(count);
        const instructors = classes.map((c, position) => ({
            id: c.session_instructor_id, position, display_name: "Existing Coach", active: true, account_id: null,
        }));
        const paths: string[] = [];
        const detail = { session: schedule, access: { mode: "responsible" }, pools: [] };
        vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
            paths.push(path);
            const body = JSON.parse(String(init.body ?? "{}"));
            expect(String(init.body)).not.toMatch(/Local Swimmer|416-555-0100|Existing Coach/);
            switch (path) {
                case "/api/sessions/import-options":
                    expect(body).toEqual({ blocks: [windowFilter] });
                    return Response.json({
                        sessions: existing ? [{ ...schedule, classes: classes.map(({ code, id }) => ({ code, id })) }] : [],
                        centres: mode === "new centre" ? [] : [pool],
                    });
                case "/api/sessions/current/s": return Response.json({
                    ...detail, instructors,
                    classes: mode === "changed" ? classes.map(c => ({ ...c, level: "Previous level" })) : classes,
                });
                case "/api/sessions":
                    expect(body).toMatchObject(mode === "new centre" ? { csv_facility: pool.name } : { centre_id: pool.id });
                    return Response.json({ ...detail, instructors: [], classes: [] });
                case "/api/sessions/s/csv-schedule":
                    expect(init.method).toBe("PUT");
                    expect(body).toMatchObject({ new_slots: existing ? 0 : count, expected_revision: 1 });
                    expect(body.classes).toHaveLength(count);
                    return Response.json({ classes, slot_ids: existing ? [] : instructors.map(i => i.id), revision });
                case "/api/sessions/s/enrolments":
                    expect(body.expected_revision).toBe(revision);
                    expect(body.commit.repair_lessons).toBe(mode === "existing");
                    expect(body.commit.booked_indices).toEqual(classes.map(() => [0, 1, 2, 3, 4, 5, 6, 7]));
                    expect(body.commit.baselines).toHaveLength(count);
                    expect(body.commit.empty_hash).toMatch(/^[0-9a-f]{64}$/);
                    return Response.json({ revisions: {}, classes: body.classes.map(({ class_id, match_keys }: {
                        class_id: string; match_keys: string[];
                    }) => ({ class_id, revision: 0, enrolment_ids: match_keys.map((_, i) => class_id + "-" + i) })) });
                default: throw new Error(path);
            }
        });

        const { sessions, centres } = await inspectSwimmingSessions(candidates, current);
        const [block] = matchImportBlocks(candidates, sessions, centres);
        expect(Boolean(block.matchedSession)).toBe(existing);
        const { session, createdDetail } = block.matchedSession
            ? { session: sessions[0], createdDetail: undefined }
            : await openSwimmingSession(block, centres, current);
        const prepared = await prepareSessionImport(session.id, rosters, current, {
            snapshot: session, verifiedDetail: createdDetail, blocks: [block], centres, expectedRole: "Supervisor", onSlots,
        });
        const putRoster = vi.fn();
        const result = await commitCsvImport(prepared, { putRoster } as never);
        expect(result.students).toHaveLength(8 * count);
        expect(putRoster).toHaveBeenCalledTimes(1);
        if (existing) expect(onSlots).not.toHaveBeenCalled();
        else expect(onSlots).toHaveBeenCalledExactlyOnceWith(instructors.map(i => i.id));
        expect(paths).toEqual([
            "/api/sessions/import-options",
            ...existing ? ["/api/sessions/current/s"] : ["/api/sessions/import-options", "/api/sessions"],
            ...mode === "existing" ? [] : ["/api/sessions/s/csv-schedule"],
            "/api/sessions/s/enrolments",
        ]);
    });
}

it.each(["conflict", "connection loss", "misordered slots", "missing class"])(
    "stops after one schedule request on %s without sharing provisional slots or registering swimmers", async failure => {
        const { candidates, rosters, classes } = parse(2);
        const fetch = vi.fn().mockResolvedValueOnce(Response.json({
            sessions: [{ ...schedule, classes: [] }], centres: [pool],
        })).mockResolvedValueOnce(Response.json({
            session: schedule, access: { mode: "responsible" }, instructors: [], classes: [], pools: [],
        }));
        if (failure === "connection loss") fetch.mockRejectedValueOnce(new TypeError("Load failed"));
        else if (failure === "conflict") fetch.mockResolvedValueOnce(new Response("", { status: 409 }));
        else fetch.mockResolvedValueOnce(Response.json({
            classes: failure === "missing class" ? classes.slice(1) : classes,
            slot_ids: failure === "misordered slots" ? ["slot1", "slot0"] : ["slot0", "slot1"], revision: 3,
        }));
        vi.stubGlobal("fetch", fetch);
        const { sessions, centres } = await inspectSwimmingSessions(candidates, current);
        const onSlots = vi.fn();
        const putRoster = vi.fn();
        const prepared = await prepareSessionImport("s", rosters, current, {
            snapshot: sessions[0], blocks: candidates, centres, expectedRole: "Supervisor", onSlots,
        });
        await expect(commitCsvImport(prepared, { putRoster } as never)).rejects.toThrow(/stopped while scheduling lessons/);
        expect(onSlots).not.toHaveBeenCalled();
        expect(putRoster).not.toHaveBeenCalled();
        expect(fetch.mock.calls.map(([path]) => path)).toEqual([
            "/api/sessions/import-options", "/api/sessions/current/s", "/api/sessions/s/csv-schedule",
        ]);
    },
);

it("sends one range for repeated blocks and catches a new conflicting code outside the CSV hours", async () => {
    const [candidate] = parse(1).candidates;
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ centres: [pool], sessions: [] }))
        .mockResolvedValueOnce(Response.json({ centres: [pool], sessions: [{
            ...schedule, start_time: "14:00", end_time: "14:30", classes: [{ id: "c1", code: "1001" }],
        }] }));
    vi.stubGlobal("fetch", fetch);
    const { centres } = await inspectSwimmingSessions(Array(250).fill(candidate), current);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ blocks: [windowFilter] });
    await expect(openSwimmingSession(candidate, centres, current)).rejects.toThrow(/overlaps/);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it("widens a search beyond 200 unique date ranges without dropping a weekday", async () => {
    const [candidate] = parse(1).candidates;
    const saturdays = Array.from({ length: 200 }, (_, week) => {
        const date = new Date(Date.UTC(2026, 0, 3 + week * 7)).toISOString().slice(0, 10);
        return { ...candidate, startDate: date, endDate: date };
    });
    const monday = { ...candidate, dayOfWeek: "Mo", startDate: "2026-01-05", endDate: "2026-01-05" };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ centres: [pool], sessions: [] }));
    vi.stubGlobal("fetch", fetch);
    await inspectSwimmingSessions([...saturdays, monday], current);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ blocks: [{ weekday: 6 }, { weekday: 1 }] });
});

it("checks supervisor coverage again after the import has been prepared", async () => {
    const { candidates, classes, rosters } = parse(1);
    const session = { ...schedule, program_id: "swimming", team_id: null, access: "covering" };
    const expires = Date.parse("2026-09-12T13:30:00Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(expires - 1);
    try {
        const prepared = await prepareSessionImport(session.id, rosters, current, {
            snapshot: session, blocks: candidates, centres: [pool], expectedRole: "Supervisor",
            verifiedDetail: {
                session, pools: [], instructors: [],
                access: { mode: "covering", supervisorWindowEnd: new Date(expires).toISOString() },
                classes: [{ ...classes[0], supervisor_covered: true }],
            },
        });
        expect(prepared.shared).toBe(false);
        clock.mockReturnValue(expires);
        expect(prepared.check).toThrow(/check your access/i);
    } finally {
        clock.mockRestore();
    }
});

it("rejects a cancelled selection even if the lookup succeeds", async () => {
    let pending = true;
    const fetch = vi.fn(async () => {
        pending = false;
        return Response.json({ centres: [pool], sessions: [] });
    });
    vi.stubGlobal("fetch", fetch);
    await expect(openSwimmingSession(parse(1).candidates[0], [pool], () => pending)).rejects.toThrow(/cancelled/);
    expect(fetch).toHaveBeenCalledTimes(1);
});

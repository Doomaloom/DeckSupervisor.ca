import { afterEach, expect, it, vi } from "vitest";
import { commitCsvImport } from "../../features/decksupervisor/Rosters/rosterSync";
import { parseRosterCsvLocal } from "../../shared/csv/csvUtils";
import { matchImportBlocks } from "../../shared/csv/importSelection";
import { planClasses, prepareSessionImport } from "../../shared/csv/sessionImport";
import { inspectSwimmingSessions, openSwimmingSession } from "./swimmingCsv";

const current = () => true;
const pool = { id: "centre", name: "Main Pool" };
const schedule = {
    id: "s", program_id: "swimming", team_id: null, access: "responsible", revision: 1, centre_id: pool.id, centre_name: pool.name,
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

it("sends only the selected session ID alongside the date filter and keeps other uploads separate", async () => {
    const { candidates, classes } = parse(2);
    const target = { session: schedule, access: { mode: "responsible" }, classes, instructors: [], pools: [] };
    const sessions = [{ ...schedule, classes: classes.map(({ id, code }) => ({ id, code })) }];
    const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json({ sessions, centres: [pool], target }));
    vi.stubGlobal("fetch", fetch);
    const { signal } = new AbortController();
    const selected = await inspectSwimmingSessions(candidates, current, signal, schedule.id);
    expect(selected.target).toEqual(target);
    expect(selected.sessions).toEqual(sessions);
    // A general chooser must never accept detail from an unsolicited response.
    const general = await inspectSwimmingSessions(candidates, current, signal);
    expect(general).not.toHaveProperty("target");
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
        "/api/sessions/import-options?target=s", "/api/sessions/import-options",
    ]);
    for (const [, init] of fetch.mock.calls) {
        expect(init.method).toBe("POST");
        expect(init.signal).toBe(signal);
        expect(JSON.parse(String(init.body))).toEqual({ blocks: [windowFilter] });
    }
});

for (const mode of ["existing", "changed", "known centre", "new centre", "combined known centre", "combined new centre"]) {
    it.each([1, 20, 80])("bounds requests through " + mode + " import with %i classes", async count => {
        const existing = mode === "existing" || mode === "changed";
        const combined = mode.startsWith("combined");
        const newCentre = mode.endsWith("new centre");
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
                        centres: newCentre ? [] : [pool],
                        initial_schedule: combined,
                    });
                case "/api/sessions/current/s": return Response.json({
                    ...detail, instructors,
                    classes: mode === "changed" ? classes.map(c => ({ ...c, level: "Previous level" })) : classes,
                });
                case "/api/sessions":
                    expect(body).toMatchObject(newCentre ? { csv_facility: pool.name } : { centre_id: pool.id });
                    if (combined) {
                        expect(body.initial_schedule).toEqual({
                            new_slots: count, centre_name: pool.name,
                            classes: classes.map(({ code, start_time, end_time, level }, index) => ({
                                code, start_time, end_time, level, session_instructor_id: "new-" + index, pool_id: null,
                            })),
                        });
                        return Response.json({
                            ...detail, session: { ...schedule, revision }, classes: [...classes].reverse(),
                            instructors: instructors.map(i => ({ ...i, display_name: "" })),
                            initial_slots: instructors.map(i => i.id),
                        });
                    }
                    expect(body).not.toHaveProperty("initial_schedule");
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
        const initialPlan = existing ? undefined : planClasses(rosters, [], []);
        const { session, createdDetail } = block.matchedSession
            ? { session: sessions[0], createdDetail: undefined }
            : await openSwimmingSession(block, centres, current, undefined, initialPlan);
        const prepared = await prepareSessionImport(session.id, rosters, current, {
            snapshot: session, verifiedDetail: createdDetail, initialPlan, blocks: [block], centres, expectedRole: "Supervisor", onSlots,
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
            ...mode === "existing" || combined ? [] : ["/api/sessions/s/csv-schedule"],
            "/api/sessions/s/enrolments",
        ]);
    });
}

it("preserves schematic order when the server saves the schedule separately", async () => {
    const { candidates, rosters, classes } = parse(2);
    const initialPlan = planClasses(rosters, [], [], [{ codes: [classes[1].code] }, { codes: [classes[0].code] }]);
    const slots = ["slot1", "slot0"];
    const fetch = vi.fn().mockResolvedValue(Response.json({ classes, slot_ids: slots, revision: 2 }));
    vi.stubGlobal("fetch", fetch);
    const onSlots = vi.fn();
    const prepared = await prepareSessionImport(schedule.id, rosters, current, {
        snapshot: schedule, blocks: candidates, centres: [pool], initialPlan, onSlots,
        verifiedDetail: { session: schedule, access: { mode: "responsible" }, pools: [], instructors: [], classes: [] },
    });
    if (!prepared.shared) throw new Error("Expected a shared schedule");
    await prepared.apply();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("/api/sessions/s/csv-schedule");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
        new_slots: 2, classes: [{ session_instructor_id: "new-1" }, { session_instructor_id: "new-0" }],
    });
    expect(onSlots).toHaveBeenCalledExactlyOnceWith(slots);
});

it.each(["lost response", "missing slots", "reversed slots", "linked instructor", "changed class time"])(
    "does not retry or register swimmers after a combined creation with %s", async failure => {
        const { candidates, rosters, classes } = parse(2);
        const initialPlan = planClasses(rosters, [], []);
        const fetch = vi.fn().mockResolvedValueOnce(Response.json({ sessions: [], centres: [pool], initial_schedule: true }));
        if (failure === "changed class time") classes[0].start_time = "09:15";
        if (failure === "lost response") fetch.mockRejectedValueOnce(new TypeError("Load failed"));
        else fetch.mockResolvedValueOnce(Response.json({
            session: schedule, classes, access: { mode: "responsible" }, pools: [],
            instructors: classes.map(({ session_instructor_id }, position) => ({
                id: session_instructor_id, position, active: true, display_name: "",
                account_id: failure === "linked instructor" ? "coach" : null,
            })),
            initial_slots: failure === "missing slots" ? undefined :
                failure === "reversed slots" ? ["slot1", "slot0"] : ["slot0", "slot1"],
        }));
        vi.stubGlobal("fetch", fetch);
        const onSlots = vi.fn();
        const putRoster = vi.fn();
        const save = async () => {
            const { session, createdDetail } = await openSwimmingSession(candidates[0], [pool], current, undefined, initialPlan);
            const prepared = await prepareSessionImport(session.id, rosters, current, {
                snapshot: session, verifiedDetail: createdDetail, initialPlan, blocks: candidates, centres: [pool], onSlots,
            });
            return commitCsvImport(prepared, { putRoster } as never);
        };
        await expect(save()).rejects.toThrow();
        expect(onSlots).not.toHaveBeenCalled();
        expect(putRoster).not.toHaveBeenCalled();
        expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/sessions/import-options", "/api/sessions"]);
    },
);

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

it.each(["unique", "ambiguous", "wrong slot"])("verifies a server-split instructor slot with %s identities", async mode => {
    const { candidates, rosters, classes } = parse(2);
    rosters[1].time = "09:30-10:00";
    classes[1].start_time = "09:30";
    classes[1].end_time = "10:00";
    candidates[0].sessionEndTime24 = "10:00";
    const session = { ...schedule, end_time: "10:00" };
    const initialPlan = planClasses(rosters, [], []);
    expect(initialPlan.extra).toEqual(["new-0"]);
    const instructors = ["", "Alex", mode === "ambiguous" ? "ALEX" : "Blair"].map((display_name, position) => ({
        id: "slot" + position, active: true, position, display_name, account_id: null,
    }));
    const locked = classes.map((row, i) => ({
        ...row, requested_instructor_label: i ? "Blair" : "Alex",
        session_instructor_id: "slot" + (mode === "wrong slot" ? 2 - i : i + 1),
    }));
    const prepared = prepareSessionImport(session.id, rosters, current, {
        snapshot: session, blocks: candidates, centres: [pool], initialPlan,
        verifiedDetail: {
            session, access: { mode: "responsible" }, pools: [], instructors, classes: locked, initial_slots: ["slot0"],
        },
    });
    if (mode !== "unique") {
        await expect(prepared).rejects.toThrow(/classes were not saved/);
        return;
    }
    const result = await prepared;
    if (!result.shared) throw new Error("Expected a shared schedule");
    expect((await result.apply()).classes).toEqual(locked);
});

it("reconciles a newly confirmed instructor on a later import even when the class did not change", async () => {
    const { candidates, rosters, classes } = parse(1);
    const requested = { ...classes[0], requested_instructor_label: "Alex" };
    const assigned = { ...requested, session_instructor_id: "locked-slot" };
    const detail = {
        session: schedule, access: { mode: "responsible" }, classes: [requested], pools: [],
        instructors: [{ id: "slot0", active: true, account_id: null, position: 0, display_name: "Blair" }],
    };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ classes: [assigned], slot_ids: [], revision: 2 }))
        .mockResolvedValueOnce(Response.json({
            ...detail, session: { ...schedule, revision: 2 }, classes: [assigned],
            instructors: [...detail.instructors, { id: "locked-slot", display_name: "Alex", active: true }],
        }));
    vi.stubGlobal("fetch", fetch);
    const prepared = await prepareSessionImport(schedule.id, rosters, current, {
        snapshot: schedule, blocks: candidates, centres: [pool], verifiedDetail: detail,
    });
    if (!prepared.shared) throw new Error("Expected a shared schedule");
    expect((await prepared.apply()).classes).toEqual([assigned]);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/sessions/s/csv-schedule", "/api/sessions/current/s"]);
});

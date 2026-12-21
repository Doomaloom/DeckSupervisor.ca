// Run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-b2.mjs`.
import assert from "node:assert/strict";
import {
    CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, browserWrite,
    chooseFixtureSession, createSwimmingSession, launchBrowser, linkSwimmingClasses, psql, queryAs,
    seedSwimmingStaff, signInViaUi, signUp,
} from "./new-schema-qa.mjs";

const { programmer, supervisor, instructor } = await seedSwimmingStaff("b2");
const uninvited = await signUp("b2-uninvited@example.test", "Uma", "Uninvited");

const poolId = psql(`
    insert into public.centre_pools (centre_id, name)
    values ('${CEDAR_CENTRE_ID}', 'Main Pool B2')
    on conflict (centre_id, name) do update set active = true
    returning id;
`);
const session = await createSwimmingSession(supervisor, { start_time: "10:00", end_time: "10:30" });
await linkSwimmingClasses(supervisor, session, instructor, [
    { code: "SCH101", pool_id: poolId, start_time: "10:00", end_time: "10:30" },
]);
const sessDetail = await api(supervisor, `/api/sessions/current/${session.id}`);
const instId = sessDetail.instructors[0].id;
const classId = sessDetail.classes[0].id;

// 1. Schematics: allow-list validation (400), stale revision (409), linked instructor read-only (GET 200 / PUT 403).
await api(supervisor, `/api/schematics/${session.id}`, {
    method: "PUT", body: { data: { version: 1, badName: "Alice Swimmer" }, expected_revision: 0 },
}, 400);
const layoutV2 = {
    version: 1, cover: false,
    assignments: [{ instructorId: instId, classIds: [classId], lane: 1, order: 0 }],
    spaces: [],
};
const savedSch = await api(supervisor, `/api/schematics/${session.id}`, {
    method: "PUT", body: { data: layoutV2, expected_revision: 0 },
});
assert.equal(savedSch.revision, 1);
await api(supervisor, `/api/schematics/${session.id}`, {
    method: "PUT", body: { data: layoutV2, expected_revision: 0 },
}, 409);
await api(instructor, `/api/schematics/${session.id}`, {
    method: "PUT", body: { data: layoutV2, expected_revision: 1 },
}, 403);
const instRead = await api(instructor, `/api/schematics/${session.id}`);
assert.equal(instRead.revision, 1);
assert.equal(queryAs(uninvited, `select count(*) from public.schematics where session_id = '${session.id}'`), "0");

// 2. Schematic Maker: guest 401, plain instructor 403, supervisor 200 workbook bytes.
const makerPayload = {
    classes: [{
        code: "SCH101", label: "Swimmer 1", location: "Cedar Pool",
        start: "10:00", end: "10:30", capacity: 8, registered: 5,
    }],
};
const anonMaker = await fetch(`${VITE_URL}/api/schematic-maker`, {
    method: "POST",
    headers: { Origin: VITE_URL, "Content-Type": "application/json" },
    body: JSON.stringify(makerPayload),
});
assert.equal(anonMaker.status, 401);
await api(uninvited, "/api/schematic-maker", { method: "POST", body: makerPayload }, 403);
const supvMaker = await supervisor.client.request("/api/schematic-maker", { method: "POST", body: makerPayload });
assert.equal(supvMaker.status, 200);
assert.ok(supvMaker.raw.length > 100);

// 3. Planner Shares v2: guest 401, opaque IDs, allowedAccountIds 403, padded ID 400, version 409, call-record 403 for plain.
const anonShare = await fetch(`${VITE_URL}/api/planner-shares`, {
    method: "POST",
    headers: { Origin: VITE_URL, "Content-Type": "application/json" },
    body: JSON.stringify({ dataset: { participants: [], classes: [] } }),
});
assert.equal(anonShare.status, 401);

const createdShare = await api(supervisor, "/api/planner-shares", {
    method: "POST",
    body: {
        displayName: "Sam",
        allowedAccountIds: [instructor.id],
        locationOverrides: { Cedar: "Cedar Pool" },
        dataset: {
            participants: [{ id: "sw_opaque_b2_001", name: "Synthetic Swimmer" }],
            classes: [{ classKey: "SCH101", lane: 0 }],
        },
    },
}, 201);
assert.ok(createdShare.shareUrl.startsWith(VITE_URL));
assert.equal(createdShare.hostParticipantId, createdShare.participantId);

await api(uninvited, `/api/planner-shares/${createdShare.code}/join`, {
    method: "POST", body: { displayName: "Blocked" },
}, 403);
const joined = await api(instructor, `/api/planner-shares/${createdShare.code}/join`, {
    method: "POST", body: { displayName: "Jordan" },
});
await api(supervisor, `/api/planner-shares/${createdShare.code}/class-lanes`, {
    method: "POST", body: { participantId: ` ${createdShare.participantId} `, version: 1, classKey: "SCH101", lane: 2 },
}, 400);
await api(supervisor, `/api/planner-shares/${createdShare.code}/class-lanes`, {
    method: "POST", body: { participantId: createdShare.participantId, version: 99, classKey: "SCH101", lane: 2 },
}, 409);
await api(instructor, `/api/planner-shares/${createdShare.code}/call-record`, {
    method: "POST", body: { participantId: joined.participantId, version: 1, participantIdTarget: "sw_opaque_b2_001" },
}, 403);
await api(supervisor, `/api/planner-shares/${createdShare.code}/class-lanes`, {
    method: "POST", body: { participantId: createdShare.participantId, version: 1, classKey: "SCH101", lane: 2 },
});
// A collaborator can join a clean share, but cannot add or clear contact fields.
await api(instructor, `/api/planner-shares/${createdShare.code}/details`, {
    method: "POST", body: { participantId: joined.participantId, version: 2, callbackPhoneNumber: "" },
}, 403);
await api(instructor, `/api/planner-shares/${createdShare.code}/save-state`, {
    method: "POST", body: { participantId: joined.participantId, version: 2, dataset: { participants: [{ id: "sw_opaque_b2_001", phone: "" }] } },
}, 403);
await api(supervisor, `/api/planner-shares/${createdShare.code}/details`, {
    method: "POST", body: { participantId: createdShare.participantId, version: 2, callbackPhoneNumber: "555-0199", ccEmail: "lead@example.test" },
});
// Existing participants and invited accounts must not read contacts, including unchanged polls.
await api(instructor, `/api/planner-shares/${createdShare.code}?participantId=${joined.participantId}`, {}, 403);
await api(instructor, `/api/planner-shares/${createdShare.code}?participantId=${joined.participantId}&sinceVersion=3`, {}, 403);
await api(instructor, `/api/planner-shares/${createdShare.code}/join`, {
    method: "POST", body: { displayName: "Jordan" },
}, 403);
await api(instructor, `/api/planner-shares/${createdShare.code}/details`, {
    method: "POST", body: { participantId: joined.participantId, version: 3, callbackPhoneNumber: "", ccEmail: "" },
}, 403);
const preserved = await api(supervisor, `/api/planner-shares/${createdShare.code}?participantId=${createdShare.participantId}`);
assert.equal(preserved.callbackPhoneNumber, "555-0199");
assert.equal(preserved.ccEmail, "lead@example.test");
assert.equal(preserved.version, 3);
await api(supervisor, "/api/session-planner/analyze", { method: "POST", body: {} }, 404);

// 4. Browser UI journeys: Schematics (supervisor edit vs instructor route restrictions), FullTimerTools gate, SessionPlanning.
const browser = await launchBrowser();
try {
    const instUi = await signInViaUi(browser, instructor.email);
    await chooseFixtureSession(instUi.page, session, "Instructor");
    await instUi.page.goto(`${VITE_URL}/schematic`);
    await instUi.page.getByRole("link", { name: "Choose a session on Home" }).waitFor();
    assert.equal(await instUi.page.getByRole("button", { name: "Save Schedule" }).count(), 0);
    await instUi.page.goto(`${VITE_URL}/full-timer-tools`);
    await instUi.page.getByRole("heading", { name: "Full-time access only" }).waitFor();
    instUi.assertClean();
    await instUi.context.close();

    const progUi = await signInViaUi(browser, programmer.email);
    await progUi.page.goto(`${VITE_URL}/full-timer-tools`);
    await progUi.page.getByRole("heading", { name: "Full Timer Tools", exact: true }).waitFor();
    progUi.assertClean();
    await progUi.context.close();

    const supvUi = await signInViaUi(browser, supervisor.email);
    await chooseFixtureSession(supvUi.page, session, "Supervisor", "SCH101");
    const reads = [];
    supvUi.page.on("request", request => {
        const url = new URL(request.url());
        if (request.method() === "GET" && /^\/api\/(sessions|schematics)\//.test(url.pathname)) reads.push(url.pathname + url.search);
    });
    const [read] = await Promise.all([
        supvUi.page.waitForResponse(r => new URL(r.url()).pathname === `/api/sessions/${session.id}/setup`, { timeout: 10000 }),
        supvUi.page.goto(`${VITE_URL}/schematic`),
    ]);
    assert.equal((await read.json()).record.revision, 1);
    await supvUi.page.getByRole("button", { name: "Save Schedule" }).waitFor();
    assert.deepEqual(reads, [`/api/sessions/${session.id}/setup?include=session`]);
    const saved = await browserWrite(supvUi.page, "PUT", `/api/schematics/${session.id}`, () =>
        supvUi.page.getByRole("button", { name: "Save Schedule" }).click(),
    );
    assert.equal(saved.revision, 2);
    await supvUi.page.goto(`${VITE_URL}/session-planning?share=${createdShare.code}`);
    await supvUi.page.getByText(/Session Planning/i).first().waitFor();
    supvUi.assertClean();
    await supvUi.context.close();
} finally {
    await browser.close();
}

console.log("test-new-schema-b2: all assertions passed");

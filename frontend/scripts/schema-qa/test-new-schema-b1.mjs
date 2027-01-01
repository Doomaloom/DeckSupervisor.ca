// Run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-b1.mjs`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import {
    CAMPS_PROGRAM_ID, CEDAR_CENTRE_ID, SWIMMING_PROGRAM_ID, VITE_URL, api, browserWrite,
    createSwimmingSession, launchBrowser, linkSwimmingClasses, psql, queryAs, seedSwimmingStaff,
    setupStaffAndRole, signInViaUi, signUp,
} from "./new-schema-qa.mjs";

const MAPLE_CENTRE = "00000000-0000-0000-0000-000000006002";
const PRIV_MARKER = "PRIV_MARKER_B1_987";

const { admin, programmer, supervisor, instructor, mapleProgrammer } =
    await seedSwimmingStaff("b1", MAPLE_CENTRE);
const campsProgrammer = await signUp("b1-camps@example.test", "Casey", "Camps");
psql(`
    insert into public.programs (id, code, name)
    values ('${CAMPS_PROGRAM_ID}', 'camps', 'Camps')
    on conflict (id) do nothing;
    insert into public.program_roles (program_id, role_code)
    values ('${CAMPS_PROGRAM_ID}', 'programmer')
    on conflict do nothing;
`);
await setupStaffAndRole(admin, "B1-CAMP", "Casey Camps", "full_time", campsProgrammer.id, CAMPS_PROGRAM_ID);

const poolId = psql(`
    insert into public.centre_pools (centre_id, name)
    values ('${CEDAR_CENTRE_ID}', 'Main Pool B1')
    on conflict (centre_id, name) do update set active = true
    returning id;
`);
const session = await createSwimmingSession(supervisor);
await linkSwimmingClasses(supervisor, session, instructor, [
    { code: "SW101", pool_id: poolId, start_time: "09:00", end_time: "09:30" },
]);
const classRows = (await api(supervisor, `/api/sessions/current/${session.id}`)).classes;
assert.equal(classRows.length, 1);
const classId = classRows[0].id;

const sha256 = (s) => createHash("sha256").update(s).digest("hex");

// 1. Service-role enrolment registration + reorder stability + duplicate-key review.
const alphaKey = sha256(`sw101|alice ${PRIV_MARKER.toLowerCase()}|555-0144`);
const betaKey = sha256("sw101|bob synthetic|555-0145");
assert.equal((await api(instructor, `/api/classes/${classId}/enrolments`, {
    method: "POST", body: { match_keys: [alphaKey] },
}, 403)).error, "not_allowed");
const reg1 = await api(supervisor, `/api/classes/${classId}/enrolments`, {
    method: "POST", body: { match_keys: [alphaKey, alphaKey, betaKey] },
});
assert.equal(reg1.enrolments.length, 1);
assert.equal(reg1.enrolments[0].match_key, betaKey);
assert.equal(reg1.review.length, 2);
const betaId = reg1.enrolments[0].enrolment_id;
const regAlpha = await api(supervisor, `/api/classes/${classId}/enrolments`, {
    method: "POST", body: { match_keys: [alphaKey] },
});
assert.equal(regAlpha.enrolments.length, 1);
const alphaId = regAlpha.enrolments[0].enrolment_id;
const regReorder = await api(supervisor, `/api/classes/${classId}/enrolments`, {
    method: "POST", body: { match_keys: [betaKey, alphaKey] },
});
assert.equal(regReorder.enrolments[0].enrolment_id, betaId);
assert.equal(regReorder.enrolments[1].enrolment_id, alphaId);

// Confirm no privacy marker exists anywhere in DB tables or audit events.
assert.equal(psql(`select count(*) from public.audit_events where scope::text ilike '%${PRIV_MARKER}%'`), "0");
assert.equal(psql(`select count(*) from public.enrolment_aliases where match_key ilike '%${PRIV_MARKER}%'`), "0");

// 2. Enrolment-ID level edits (UI/API/DB) + retired route guards.
await api(instructor, "/api/roster-edits/student", {
    method: "POST", body: { class_id: classId, enrolment_id: alphaId, level: "Swimmer 2" },
}, 403);
await api(supervisor, "/api/roster-edits/student", {
    method: "POST", body: { class_id: classId, enrolment_id: alphaId, level: "Swimmer 2" },
}, 204);
await api(supervisor, "/api/roster-edits/level", {
    method: "POST", body: { class_id: classId, level: "Swimmer 3" },
}, 204);
const editsRes = await api(supervisor, `/api/roster-edits?sessionId=${session.id}`);
assert.equal(editsRes.classes.length, 1);
assert.equal(editsRes.enrolments.length, 0);
await api(supervisor, "/api/roster-edits/student", {
    method: "POST", body: { class_id: classId, enrolment_id: alphaId, level: "Swimmer 2" },
}, 204);
const withOverride = await api(supervisor, `/api/roster-edits?sessionId=${session.id}`);
assert.equal(withOverride.classes[0].level, "Swimmer 3");
assert.equal(withOverride.enrolments[0].level, "Swimmer 2");
assert.equal(queryAs(instructor, `select count(*) from public.roster_enrolment_level_edits where class_id = '${classId}'`), "1");
await api(supervisor, "/api/roster-edits/class", { method: "DELETE", body: { class_id: classId } }, 204);
await api(supervisor, "/api/roster-edits/class", { method: "POST", body: { class_id: classId } }, 404);

// 3. Custom rosters (owner-only, stale 409, retired /resolve 404).
const groupId = "00000000-0000-4000-8000-00000000b111";
await api(supervisor, "/api/custom-rosters", {
    method: "POST",
    body: {
        id: groupId, session_id: session.id, label: "Group B1",
        class_ids: [classId], enrolment_ids: [alphaId], expected_revision: 0,
    },
});
await api(supervisor, "/api/custom-rosters", {
    method: "POST",
    body: {
        id: groupId, session_id: session.id, label: "Group B1 Stale",
        class_ids: [classId], enrolment_ids: [alphaId], expected_revision: 99,
    },
}, 409);
await api(supervisor, "/api/custom-rosters/resolve", { method: "POST", body: {} }, 404);
await api(supervisor, "/api/custom-rosters/resolve", { method: "DELETE" }, 404);
await api(supervisor, `/api/custom-rosters/${groupId}?expected_revision=1`, { method: "DELETE" }, 204);

// 4. Print-updates baseline sync & resolve + retired /api/analyzeCSV.
await api(supervisor, `/api/sessions/${session.id}/roster-hashes`, {
    method: "POST",
    body: {
        classes: [{ class_id: classId, hash_version: 1, roster_hash: sha256("h1"), class_details: { code: "SW101" } }],
        empty_hash: sha256(""),
    },
}, 204);
const sync = await api(supervisor, `/api/sessions/${session.id}/roster-hashes`, {
    method: "POST",
    body: {
        include_revisions: true,
        classes: [{ class_id: classId, hash_version: 1, roster_hash: sha256("h2"), class_details: { code: "SW101" } }],
        empty_hash: sha256(""),
    },
}, 200);
const updates = (await api(supervisor, `/api/sessions/${session.id}/print-updates`)).updates;
assert.equal(updates.length, 1);
assert.deepEqual(sync, { revisions: { [classId]: updates[0].revision } });
assert.deepEqual(Object.keys(updates[0]).sort(), ["changed_at", "class_id", "code", "revision"]);
await api(supervisor, `/api/sessions/${session.id}/print-updates/resolve`, {
    method: "POST", body: { updates: [{ class_id: classId, revision: updates[0].revision }] },
}, 204);
await api(supervisor, "/api/analyzeCSV", { method: "POST", body: {} }, 404);

// 5. Scoped request_assignments at API & DB (proga OK, mapleProgrammer/campsProgrammer/instructor denied).
const assignmentBody = {
    program_id: SWIMMING_PROGRAM_ID, centre_id: CEDAR_CENTRE_ID,
    event_id: "EV-B1", term: "Winter 2040", instructor_label: "Jordan",
};
for (const denied of [instructor, mapleProgrammer, campsProgrammer]) {
    await api(denied, "/api/request-assignments", { method: "POST", body: assignmentBody }, 403);
}
const { assignment } = await api(programmer, "/api/request-assignments", {
    method: "POST", body: assignmentBody,
}, 201);
assert.equal(queryAs(mapleProgrammer, `select count(*) from public.request_assignments where id = '${assignment.id}'`), "0");
assert.equal(queryAs(campsProgrammer, `select count(*) from public.request_assignments where id = '${assignment.id}'`), "0");
const assignmentPath = `/api/request-assignments/${assignment.id}`;
const editAssignment = { instructor_label: "Jordan Two", expected_updated_at: assignment.updated_at };
const { assignment: revised } = await api(programmer, assignmentPath, { method: "PATCH", body: editAssignment });
await api(programmer, assignmentPath, { method: "PATCH", body: editAssignment }, 403);
await api(programmer, assignmentPath, { method: "DELETE", body: { expected_updated_at: assignment.updated_at } }, 403);
await api(programmer, assignmentPath, { method: "DELETE", body: { expected_updated_at: revised.updated_at } }, 204);

// 6. Explicit 15m AES-GCM names handoff + concurrent claim race + cancel.
const ho = await api(supervisor, "/api/handoffs", {
    method: "POST",
    body: { session_id: session.id, class_ids: [classId], recipient_account_id: instructor.id, field_scope: "roster_names" },
}, 201);
const rawKey = Buffer.from(ho.content_key, "base64");
const cryptoKey = await webcrypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt", "decrypt"]);
const iv = webcrypto.getRandomValues(new Uint8Array(12));
const plaintextObj = {
    version: 1, session_id: session.id,
    classes: [{ class_id: classId, code: "SW101", level: "Swimmer 1", students: [{ enrolment_id: betaId, name: `Alice ${PRIV_MARKER}`, level: "Swimmer 1" }] }],
};
const encrypted = await webcrypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(ho.handoff_id) },
    cryptoKey,
    new TextEncoder().encode(JSON.stringify(plaintextObj)),
);
const packedCiphertext = Buffer.concat([Buffer.from(iv), Buffer.from(encrypted)]).toString("base64");
await api(supervisor, `/api/handoffs/${ho.handoff_id}/content`, {
    method: "PUT", body: { ciphertext: packedCiphertext },
}, 204);
// Concurrent claim race: two simultaneous claims -> exactly 1 succeeds, 1 denied.
const [c1, c2] = await Promise.all([
    instructor.client.request("/api/handoffs/claim", { method: "POST", body: { ref: ho.ref } }),
    instructor.client.request("/api/handoffs/claim", { method: "POST", body: { ref: ho.ref } }),
]);
assert.equal([c1.status, c2.status].filter((s) => s === 200).length, 1);
assert.equal([c1.status, c2.status].filter((s) => s === 403).length, 1);
const claimedKey = (c1.status === 200 ? c1 : c2).json.content_key;
const contentRes = await api(instructor, `/api/handoffs/${ho.handoff_id}/content`);
const decBuf = Buffer.from(contentRes.ciphertext, "base64");
const decKey = await webcrypto.subtle.importKey("raw", Buffer.from(claimedKey, "base64"), "AES-GCM", false, ["decrypt"]);
const plainBytes = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv: decBuf.subarray(0, 12), additionalData: new TextEncoder().encode(ho.handoff_id) },
    decKey,
    decBuf.subarray(12),
);
assert.ok(new TextDecoder().decode(plainBytes).includes(PRIV_MARKER));
await api(instructor, `/api/handoffs/${ho.handoff_id}/content`, undefined, 403);

// Cancel flow.
const hoCancel = await api(supervisor, "/api/handoffs", {
    method: "POST",
    body: { session_id: session.id, class_ids: [classId], recipient_account_id: instructor.id },
}, 201);
await api(supervisor, `/api/handoffs/${hoCancel.handoff_id}/cancel`, { method: "POST", body: {} }, 204);
await api(instructor, "/api/handoffs/claim", { method: "POST", body: { ref: hoCancel.ref } }, 403);

// 7. Browser UI verification: PrivateWorkspace sign-out + /requests gate + zero /api/analyzeCSV.
const browser = await launchBrowser();
try {
    const progUi = await signInViaUi(browser, programmer.email);
    await progUi.page.goto(`${VITE_URL}/requests`);
    await progUi.page.getByRole("heading", { name: "Instructor Request Summary" }).waitFor();
    progUi.assertClean();
    await progUi.context.close();

    const instUi = await signInViaUi(browser, instructor.email);
    await instUi.page.goto(`${VITE_URL}/requests`);
    await instUi.page.getByRole("heading", { name: "Full-time access only" }).waitFor();
    instUi.assertClean();
    await instUi.context.close();

    const supvUi = await signInViaUi(browser, supervisor.email);
    const { page } = supvUi;
    const rosterName = "Synthetic PRIVMARKERB1";
    const rosterPhone = "555-0198";
    const rosterFilename = "PRIVATE-B1-roster.csv";
    const requests = [];
    supvUi.context.on("request", (req) => {
        const url = new URL(req.url());
        if (url.protocol === "http:" || url.protocol === "https:") {
            requests.push({ url: req.url(), path: url.pathname, method: req.method(), body: req.postData() ?? "" });
        }
    });
    const upload = page.getByRole("button", { name: "Upload CSV", exact: true });
    const csv = [
        "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone",
        `SW101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2040-01-01 to 2040-03-31,Cedar Pool,"${rosterName}",${rosterPhone}`,
    ].join("\n");
    const [fileChooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        upload.click(),
    ]);
    await fileChooser.setFiles({ name: rosterFilename, mimeType: "text/csv", buffer: Buffer.from(csv) });
    const enrolmentsPath = `/api/sessions/${session.id}/enrolments`;
    const registered = await browserWrite(page, "POST", enrolmentsPath,
        () => page.getByRole("button", { name: /Load existing session/i }).click());
    assert.equal(registered.classes.length, 1);
    assert.equal(registered.classes[0].class_id, classId);
    assert.equal(registered.classes[0].enrolment_ids.length, 1);
    assert.ok(registered.classes[0].enrolment_ids[0], "the booked swimmer needs an enrolment ID");
    assert.ok(registered.revisions[classId], "the changed roster must have a print revision");
    await page.getByRole("link", { name: "Go to Rosters", exact: true }).click();
    await page.getByText(rosterName, { exact: true }).waitFor();
    await page.getByRole("link", { name: "Print", exact: true }).click();
    await page.getByRole("button", { name: "Masterlist", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Masterlist Options", exact: true });
    await dialog.getByLabel("Page preview").locator("img").waitFor();
    const [popup] = await Promise.all([
        page.waitForEvent("popup"),
        dialog.getByRole("button", { name: "Print", exact: true }).click(),
    ]);
    const preview = popup.locator('iframe#pdf-viewer-frame[src^="blob:"]');
    await preview.waitFor({ state: "attached" });
    const pdfBytes = await preview.evaluate(async (element) =>
        Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())),
    );
    await popup.close();
    const pdfText = execFileSync("pdftotext", ["-", "-"], { input: Buffer.from(pdfBytes), encoding: "utf8" });
    assert.ok(pdfText.includes(rosterName), "masterlist preview must contain the imported participant");
    assert.ok(pdfText.includes(rosterPhone), "masterlist preview must contain the imported contact");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("link", { name: "Rosters", exact: true }).click();
    await page.getByText(rosterName, { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /lock workspace/i, includeHidden: true }).count(), 0);
    const [revokeRes, signOutRes] = await Promise.all([
        page.waitForResponse((res) => new URL(res.url()).pathname === "/api/workspace-keys/revoke"),
        page.waitForResponse((res) => new URL(res.url()).pathname === "/api/auth/sign-out"),
        page.getByRole("button", { name: "Logout" }).click(),
    ]);
    assert.equal(revokeRes.status(), 200);
    assert.ok(signOutRes.ok(), "sign-out must succeed");
    await page.waitForURL(`${VITE_URL}/sign-in`);
    assert.equal(await page.getByText(rosterName, { exact: true }).count(), 0);

    for (const req of requests) {
        const sent = `${req.url} ${req.body}`.toLowerCase();
        for (const secret of [rosterName, "PRIVMARKERB1", rosterPhone, "5550198", rosterFilename]) {
            assert.ok(!sent.includes(secret.toLowerCase()) && !sent.includes(encodeURIComponent(secret).toLowerCase()),
                "a browser request included private roster data");
        }
    }
    assert.equal(requests.filter((req) => req.path === "/api/analyzeCSV").length, 0);
    assert.equal(requests.filter((req) => req.path === `/api/schematics/${session.id}`).length, 0, "ordinary masterlist must not request the legacy schematic");
    const registrations = requests.filter((req) => /^\/api\/.*\/enrolments(?:\/|$)/.test(req.path));
    assert.equal(registrations.length, 1, "one session-wide registration, without per-class requests");
    assert.equal(registrations[0].path, enrolmentsPath);
    assert.equal(registrations[0].method, "POST");
    const payload = JSON.parse(registrations[0].body);
    const key = sha256("synthetic privmarkerb1|5550198");
    const row = JSON.stringify([rosterName.toLowerCase(), rosterPhone, "", "swimmer 1", "false"]);
    assert.deepEqual(payload.classes, [{ class_id: classId, match_keys: [key] }]);
    assert.ok(Number.isInteger(payload.expected_revision));
    assert.deepEqual(payload.commit.booked_indices, [[0]]);
    assert.equal(payload.commit.empty_hash, sha256("[]"));
    assert.equal(payload.commit.baselines.length, 1);
    assert.equal(payload.commit.baselines[0].class_id, classId);
    assert.equal(payload.commit.baselines[0].roster_hash, sha256(JSON.stringify([row])));
    assert.equal(requests.filter((req) => /\/(?:result-rosters|roster-hashes)$/.test(req.path)).length, 0,
        "committed imports must save results and print hashes in the registration");
    supvUi.assertClean();
    await supvUi.context.close();
} finally {
    await browser.close();
}

console.log("test-new-schema-b1: all assertions passed");

// Disposable local environment only: run via `bash scripts/schema-qa.sh node frontend/scripts/test-new-schema-a2a.mjs`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
let playwright;
try {
    playwright = require("playwright-core");
} catch {
    if (!process.env.QA_NODE_MODULES) {
        throw new Error("playwright-core not found and QA_NODE_MODULES is unset");
    }
    playwright = require(path.join(process.env.QA_NODE_MODULES, "playwright-core"));
}
const { chromium } = playwright;

const VITE_URL = process.env.QA_VITE_URL || "http://127.0.0.1:18085";
const PG_HOST = process.env.QA_PG_HOST;
const PG_PORT = process.env.QA_PG_PORT || "55444";
const PG_USER = process.env.QA_PG_USER || "postgres";
const PG_DB = process.env.QA_PG_DB || "swimtest_qa";

assert.ok(PG_HOST, "QA_PG_HOST is required");

const PASSWORD = "Synthetic-test-only-42!";
const SWIMMING_PROGRAM_ID = "00000000-0000-0000-0000-000000005001";
const CAMPS_PROGRAM_ID = "00000000-0000-0000-0000-000000005002";
const CEDAR_CENTRE_ID = "00000000-0000-0000-0000-000000006001";

function psql(sql) {
    return execFileSync(
        "psql",
        [
            "-X",
            "-q",
            "-At",
            "-h",
            PG_HOST,
            "-p",
            String(PG_PORT),
            "-U",
            PG_USER,
            "-d",
            PG_DB,
            "-v",
            "ON_ERROR_STOP=1",
        ],
        { input: sql, encoding: "utf8" },
    ).trim();
}

function getSetCookies(headers) {
    if (typeof headers.getSetCookie === "function") {
        return headers.getSetCookie();
    }
    const raw = headers.get("set-cookie");
    return raw ? [raw] : [];
}

function makeCookieClient(baseUrl = VITE_URL) {
    const jar = new Map();

    function applySetCookies(setCookies) {
        for (const sc of setCookies) {
            const first = sc.split(";", 1)[0];
            const eq = first.indexOf("=");
            if (eq === -1) continue;
            const name = first.slice(0, eq).trim();
            const val = first.slice(eq + 1).trim();
            const lower = sc.toLowerCase();
            if (!val || lower.includes("max-age=0") || lower.includes("max-age=-1")) {
                jar.delete(name);
            } else {
                jar.set(name, val);
            }
        }
    }

    async function request(reqPath, { method = "GET", body, origin = VITE_URL } = {}) {
        const headers = {};
        if (origin !== null) headers.Origin = origin;
        const cookieStr = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
        if (cookieStr) headers.Cookie = cookieStr;
        if (body !== undefined) headers["Content-Type"] = "application/json";
        const res = await fetch(`${baseUrl}${reqPath}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        applySetCookies(getSetCookies(res.headers));
        const raw = await res.text();
        let json = null;
        try {
            json = raw ? JSON.parse(raw) : null;
        } catch {
            json = null;
        }
        return { status: res.status, raw, json };
    }

    return { jar, request };
}

async function signUp(email, first, last) {
    const client = makeCookieClient(VITE_URL);
    const res = await client.request("/api/auth/sign-up", {
        method: "POST",
        body: { email, password: PASSWORD },
    });
    assert.equal(res.status, 200, `signup failed for ${email}: ${res.raw}`);
    const id = res.json?.session?.user?.id;
    assert.ok(id, `missing user id for ${email}`);
    const profRes = await client.request("/api/profile", {
        method: "PUT",
        body: { first_name: first, last_name: last, location: "Cedar Pool" },
    });
    assert.equal(profRes.status, 200, profRes.raw);
    return { client, email, id };
}

async function signInViaUi(browser, email) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    const unexpectedConsoleErrors = [];
    const unexpectedErrorResponses = [];
    let strictErrorsArmed = false;
    let allow409Once = false;

    page.on("dialog", (d) => d.accept());
    page.on("pageerror", (err) => {
        if (!strictErrorsArmed) return;
        pageErrors.push(err.message);
    });
    page.on("response", (res) => {
        if (!strictErrorsArmed) return;
        const urlPath = new URL(res.url()).pathname;
        if (res.status() === 409 && allow409Once) {
            allow409Once = false;
            return;
        }
        if (res.status() >= 400) {
            unexpectedErrorResponses.push(`${res.status()} ${urlPath}`);
        }
    });
    page.on("console", (msg) => {
        if (!strictErrorsArmed || msg.type() !== "error") return;
        const text = msg.text();
        if (text.includes("status of 409")) {
            return;
        }
        unexpectedConsoleErrors.push(text);
    });

    await page.goto(`${VITE_URL}/sign-in`);
    await page.getByPlaceholder("Email", { exact: true }).fill(email);
    await page.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
    await Promise.all([
        page.waitForURL(`${VITE_URL}/`),
        page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
    strictErrorsArmed = true;

    const assertClean = () => {
        assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join("; ")}`);
        assert.deepEqual(unexpectedErrorResponses, [], `unexpected HTTP errors: ${unexpectedErrorResponses.join("; ")}`);
        assert.deepEqual(unexpectedConsoleErrors, [], `unexpected console errors: ${unexpectedConsoleErrors.join("; ")}`);
    };

    const expectNext409 = () => {
        allow409Once = true;
    };

    return { context, page, assertClean, expectNext409 };
}

const summary = {};

// 1. Seed world fixtures and synthetic accounts.
const admin = await signUp("a2a-admin@example.test", "Ada", "Admin");
const swimProg = await signUp("a2a-swim-prog@example.test", "Pat", "SwimProg");
const campsProg = await signUp("a2a-camps-prog@example.test", "Casey", "CampsProg");
const supervisor = await signUp("a2a-supervisor@example.test", "Sam", "Supervisor");
const instructor = await signUp("a2a-instructor@example.test", "Jordan", "Instructor");
const teamMember = await signUp("a2a-teammember@example.test", "Taylor", "Member");

psql(`
select public.provision_central_admin('${admin.id}'::uuid, now() + interval '1 minute', 'A2a QA admin');
insert into public.centres (id, name) values ('${CEDAR_CENTRE_ID}'::uuid, 'Cedar Pool');
insert into public.programs (id, code, name) values ('${CAMPS_PROGRAM_ID}'::uuid, 'camps', 'Camps');
insert into public.program_roles (program_id, role_code) values ('${CAMPS_PROGRAM_ID}'::uuid, 'programmer');
`);

async function setupStaffAndRole(staffRef, displayName, employmentStatus, accountId, programId) {
    const sRes = await admin.client.request("/api/admin/staff", {
        method: "POST",
        body: { staff_ref: staffRef, display_name: displayName, employment_status: employmentStatus },
    });
    assert.equal(sRes.status, 200, sRes.raw);
    const staffId = sRes.json.staff.id;
    const lRes = await admin.client.request(`/api/admin/staff/${staffId}/link`, {
        method: "POST",
        body: { account_id: accountId },
    });
    assert.equal(lRes.status, 200, lRes.raw);
    if (programId) {
        const rRes = await admin.client.request("/api/admin/appointments/programmers", {
            method: "POST",
            body: { staff_id: staffId, program_id: programId },
        });
        assert.equal(rRes.status, 200, rRes.raw);
        const scRes = await admin.client.request("/api/admin/management-scopes", {
            method: "POST",
            body: { staff_role_id: rRes.json.staffRole.id, centre_id: CEDAR_CENTRE_ID },
        });
        assert.equal(scRes.status, 200, scRes.raw);
        return { staffId, scopeId: scRes.json.scope.id };
    }
    return { staffId };
}

const { scopeId: swimScopeId } = await setupStaffAndRole("A2A-SWIM-FT", "Pat SwimProg", "full_time", swimProg.id, SWIMMING_PROGRAM_ID);
await setupStaffAndRole("A2A-CAMPS-FT", "Casey CampsProg", "full_time", campsProg.id, CAMPS_PROGRAM_ID);
const { staffId: supStaffId } = await setupStaffAndRole("A2A-SUP-PT", "Sam Supervisor", "part_time", supervisor.id, null);

assert.equal(
    (await swimProg.client.request("/api/appointments/supervisors", {
        method: "POST",
        body: { staff_id: supStaffId, program_id: SWIMMING_PROGRAM_ID, scope_id: swimScopeId, part_time_confirmed: true },
    })).status,
    200,
);

const teamRes = await swimProg.client.request("/api/teams", {
    method: "POST",
    body: { name: "Cedar Swim Team", program_id: SWIMMING_PROGRAM_ID, centre_ids: [CEDAR_CENTRE_ID] },
});
assert.equal(teamRes.status, 200, teamRes.raw);
const teamId = teamRes.json.team.id;

const memberInvite = await swimProg.client.request(`/api/teams/${teamId}/invites`, {
    method: "POST",
    body: { invitee_id: teamMember.id },
});
assert.equal(memberInvite.status, 200, memberInvite.raw);
assert.equal((await teamMember.client.request(`/api/team-invites/${memberInvite.json.invite.id}/accept`, { method: "POST" })).status, 204);

// Instructor has NO staff record and NO team membership.
assert.equal(
    (await instructor.client.request("/api/sessions", {
        method: "POST",
        body: {
            program_id: SWIMMING_PROGRAM_ID,
            centre_id: CEDAR_CENTRE_ID,
            season: "Winter",
            year: 2040,
            weekday: 6,
            start_date: "2040-01-01",
            end_date: "2040-03-31",
            start_time: "09:00",
            end_time: "12:00",
        },
    })).status,
    403,
);
const instMineEmpty = await instructor.client.request("/api/sessions/mine");
assert.equal(instMineEmpty.status, 200);
assert.deepEqual(instMineEmpty.json, { sessions: [], centres: [] });
assert.equal((await instructor.client.request("/api/sessions/current/00000000-0000-0000-0000-000000009999")).status, 404);

const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", headless: true });
let sessionId = "";
try {
    // 2. Plain Instructor lands on `/` -> sees empty state and no supervisor create controls.
    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.getByRole("heading", { name: "Instructor Dashboard", exact: true }).waitFor();
        await page.getByText("No shifts assigned yet.", { exact: true }).waitFor();
        assert.equal(await page.getByRole("link", { name: "New Session" }).count(), 0);
        assert.equal(await page.getByRole("link", { name: "Manage Sessions" }).count(), 0);
        assert.equal(await page.getByRole("link", { name: "Switch to Instructor workspace" }).count(), 0);
        assertClean();
        await context.close();
    }
    summary.plainInstructorDashboard = { emptyState: true, noSupervisorControls: true, postSessions403: true };

    // 3. Supervisor creates session WITHOUT a Team, adds instructors + classes, links Jordan directly via exact email.
    {
        const { context, page, assertClean } = await signInViaUi(browser, supervisor.email);
        await page.getByRole("heading", { name: "Swimming Dashboard", exact: true }).waitFor();
        await page.getByRole("link", { name: "New Session", exact: true }).click();
        await page.waitForURL(/\/manage-sessions\?new=1/);
        await page.getByRole("heading", { name: "Create New Session", exact: true }).waitFor();

        const createForm = page.locator("form").filter({ hasText: "Create New Session" });
        await createForm.getByLabel("Centre").selectOption(CEDAR_CENTRE_ID);
        assert.equal(await createForm.getByLabel("Team (optional)").inputValue(), "");
        await createForm.getByLabel("Season").selectOption("Winter");
        await createForm.getByLabel("Year").fill("2040");
        await createForm.getByLabel("Weekday").selectOption("6");
        await createForm.getByLabel("Start date").fill("2040-01-01");
        await createForm.getByLabel("End date").fill("2040-03-31");
        await createForm.getByLabel("Start time").fill("09:00");
        await createForm.getByLabel("End time").fill("12:00");

        const [createResp] = await Promise.all([
            page.waitForResponse((r) => r.url().endsWith("/api/sessions") && r.request().method() === "POST"),
            createForm.getByRole("button", { name: "Create session", exact: true }).click(),
        ]);
        assert.equal(createResp.status(), 200);
        const createdBody = await createResp.json();
        sessionId = createdBody.session.id;
        assert.equal(createdBody.session.team_id, null);

        await page.getByRole("heading", { name: "Edit Session Details", exact: true }).waitFor();

        // Add 2 instructors: Jordan and Other.
        const instForm = page.locator("form").filter({ hasText: "Schedule Instructors" });
        await instForm.getByRole("button", { name: "Add instructor" }).click();
        await instForm.getByRole("button", { name: "Add instructor" }).click();
        await instForm.getByLabel("Instructor 1 name").fill("Jordan");
        await instForm.getByLabel("Instructor 2 name").fill("Other");
        await instForm.getByRole("button", { name: "Save instructors" }).click();
        await page.getByText("Instructors saved.", { exact: true }).waitFor();
        await page.getByText("Revision 2", { exact: true }).waitFor();

        // Add 2 classes: SW101 -> Jordan, SW102 -> Other.
        const classesForm = page.locator("form").filter({ hasText: "Classes" });
        await classesForm.getByRole("button", { name: "Add class" }).click();
        await classesForm.getByRole("button", { name: "Add class" }).click();
        await classesForm.getByLabel("Class 1 code").fill("SW101");
        await classesForm.getByLabel("Class 1 level").fill("Swimmer 1");
        await classesForm.getByLabel("Class 1 instructor").selectOption({ label: "Jordan" });
        await classesForm.getByLabel("Class 1 start").fill("10:00");
        await classesForm.getByLabel("Class 1 end").fill("10:30");
        await classesForm.getByLabel("Class 2 code").fill("SW102");
        await classesForm.getByLabel("Class 2 level").fill("Swimmer 2");
        await classesForm.getByLabel("Class 2 instructor").selectOption({ label: "Other" });
        await classesForm.getByLabel("Class 2 start").fill("10:00");
        await classesForm.getByLabel("Class 2 end").fill("10:30");
        await classesForm.getByRole("button", { name: "Save classes" }).click();
        await page.getByText("Classes saved.", { exact: true }).waitFor();

        // Direct link Jordan to plain instructor by exact email lookup (NO Team, NO staff record).
        const linkSection = page.getByLabel("Direct Instructor Account Links");
        await linkSection.getByLabel("Account email for Jordan").fill(instructor.email);
        const jordanBox = linkSection.locator(".rounded-2xl").filter({ hasText: "Jordan" });
        await jordanBox.getByRole("button", { name: "Find account", exact: true }).click();
        await jordanBox.getByRole("button", { name: "Link instructor", exact: true }).click();
        await page.getByText("Instructor linked.", { exact: true }).waitFor();
        await jordanBox.getByText("Direct link active", { exact: true }).waitFor();

        // Check Dashboard Responsible badge + X3 Workspace switching (/ <-> /instructor).
        await page.getByRole("link", { name: "Back to Dashboard", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/`);
        await page.getByText("Responsible", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Switch to Instructor workspace", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/instructor`);
        await page.getByText("Instructor View", { exact: true }).waitFor();
        await page.getByRole("link", { name: "Supervisor View", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/`);
        await page.getByRole("heading", { name: "Swimming Dashboard", exact: true }).waitFor();

        assertClean();
        await context.close();
        summary.supervisorCreateLinkAndSwitch = { sessionWithoutTeam: true, linkedJordan: true, workspaceSwitched: true };
    }

    // 4. Plain Instructor sees SW101 (not SW102), declines a Team invite and keeps access.
    const instInvite = await swimProg.client.request(`/api/teams/${teamId}/invites`, {
        method: "POST",
        body: { invitee_id: instructor.id },
    });
    assert.equal(instInvite.status, 200, instInvite.raw);
    const instInviteId = instInvite.json.invite.id;

    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.getByRole("heading", { name: "Instructor Dashboard", exact: true }).waitFor();
        await page.getByText(/Saturday.*Winter 2040/).first().waitFor();
        await page.goto(`${VITE_URL}/instructor/my-classes?session=${sessionId}`);
        await page.getByText("SW101", { exact: true }).waitFor();
        assert.equal(await page.getByText("SW102", { exact: true }).count(), 0);

        // Decline Team invite on /account and confirm SW101 access survives (D21).
        await page.goto(`${VITE_URL}/account`);
        await page.getByText("Cedar Swim Team", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Decline", exact: true }).click();
        await page.getByText("No pending invites.", { exact: true }).waitFor();

        await page.goto(`${VITE_URL}/instructor/my-classes?session=${sessionId}`);
        await page.getByText("SW101", { exact: true }).waitFor();

        assertClean();
        await context.close();
        summary.instructorDeclinedTeamKeepsDirectLink = true;
    }

    // Check R029/R031 retired (404), TeamSessions ignores select + grants zero to TeamMember,
    // Cedar Swimming Programmer sees Oversight, Cedar Camps Programmer gets 404/[] across API & DB.
    assert.equal((await swimProg.client.request(`/api/sessions/${sessionId}/instructor-assignments`)).status, 404);
    assert.equal((await swimProg.client.request(`/api/sessions/${sessionId}/linkable-profiles?q=a2a`)).status, 404);

    const teamMemberSess = await teamMember.client.request(`/api/teams/${teamId}/sessions?select=team_id,owner_account_id`);
    assert.equal(teamMemberSess.status, 200);
    assert.deepEqual(teamMemberSess.json.sessions, []);

    const progCurrent = await swimProg.client.request(`/api/sessions/current/${sessionId}`);
    assert.equal(progCurrent.status, 200);
    assert.equal(progCurrent.json.access.mode, "oversight");

    assert.equal((await campsProg.client.request(`/api/sessions/current/${sessionId}`)).status, 404);
    const campsMine = await campsProg.client.request("/api/sessions/mine");
    assert.equal(campsMine.status, 200);
    assert.deepEqual(campsMine.json, { sessions: [], centres: [] });
    const dbCampsVisible = psql(`
    begin;
    set local role authenticated;
    set local request.jwt.claims = '{"sub":"${campsProg.id}","role":"authenticated"}';
    select count(*) from public.sessions where id = '${sessionId}';
    commit;
    `);
    assert.equal(dbCampsVisible, "0");

    {
        const { context, page, assertClean } = await signInViaUi(browser, swimProg.email);
        await page.getByText("Oversight", { exact: true }).waitFor();
        assertClean();
        await context.close();
    }
    summary.crossScopeAndRetired = { oversightVisible: true, campsBlockedUiApiDb: true, retired404: true, teamMemberEmpty: true };

    // 5. Supervisor UI edits session, triggers 409 stale revision, unlinks Jordan, and archives session.
    {
        const { context, page, assertClean, expectNext409 } = await signInViaUi(browser, supervisor.email);
        await page.goto(`${VITE_URL}/manage-sessions?session=${sessionId}`);
        await page.getByRole("heading", { name: "Edit Session Details", exact: true }).waitFor();

        const editForm = page.locator("form").filter({ hasText: "Edit Session Details" });
        await editForm.getByLabel("Season").selectOption("Spring");
        await editForm.getByRole("button", { name: "Save session", exact: true }).click();
        await page.getByText("Session saved.", { exact: true }).waitFor();
        await page.getByText("Revision 3", { exact: true }).waitFor();

        // Bump revision behind the scenes via programmer API so the UI's revision (3) is stale.
        const bumpRes = await swimProg.client.request(`/api/sessions/${sessionId}`, {
            method: "PATCH",
            body: { season: "Summer", expected_revision: 3 },
        });
        assert.equal(bumpRes.status, 200, bumpRes.raw);
        assert.equal(bumpRes.json.session.revision, 4);

        expectNext409();
        await editForm.getByLabel("Season").selectOption("Fall");
        await editForm.getByRole("button", { name: "Save session", exact: true }).click();
        await page.getByText(/Session was updated elsewhere\. Reload to get the latest revision\./).waitFor();
        await page.getByRole("button", { name: "Reload session", exact: true }).click();
        await page.getByText("Revision 4", { exact: true }).waitFor();

        // Unlink Jordan directly and verify DB, API, and Instructor UI immediately lose access.
        const linkSection = page.getByLabel("Direct Instructor Account Links");
        const jordanRow = linkSection.locator(".rounded-2xl").filter({ hasText: "Jordan" });
        await jordanRow.getByRole("button", { name: "Unlink", exact: true }).click();
        await page.getByText("Instructor unlinked.", { exact: true }).waitFor();

        const instClassesAfterUnlink = await instructor.client.request(`/api/instructor/sessions/${sessionId}/classes`);
        assert.equal(instClassesAfterUnlink.status, 200);
        assert.deepEqual(instClassesAfterUnlink.json.classes, []);
        const dbInstClassesAfterUnlink = psql(`
        begin;
        set local role authenticated;
        set local request.jwt.claims = '{"sub":"${instructor.id}","role":"authenticated"}';
        select count(*) from public.classes where session_id = '${sessionId}';
        commit;
        `);
        assert.equal(dbInstClassesAfterUnlink, "0");

        // Archive session and confirm it leaves active list and Dashboard.
        await page.getByRole("button", { name: "Archive session", exact: true }).click();
        await page.getByRole("heading", { name: "Create New Session", exact: true }).waitFor();
        assert.equal(await page.getByLabel("Selected session").count(), 0);
        await page.goto(`${VITE_URL}/`);
        await page.getByText(/No active sessions yet\./).waitFor();

        // Confirm no personal markers in storage.
        const storageDump = await page.evaluate(() => ({
            ls: Object.entries(localStorage),
            ss: Object.entries(sessionStorage),
        }));
        assert.equal(JSON.stringify(storageDump).includes("@example.test"), false);

        assertClean();
        await context.close();
        summary.editStaleUnlinkArchive = { stale409Handled: true, unlinkImmediateDbApi: true, archived: true };
    }

    // Instructor reloading deep link after unlink sees Choose a session and zero SW101 rows.
    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.goto(`${VITE_URL}/instructor/my-classes?session=${sessionId}`);
        await page.getByRole("link", { name: "Choose a session", exact: true }).waitFor();
        assert.equal(await page.getByText("SW101", { exact: true }).count(), 0);
        assertClean();
        await context.close();
    }
    summary.instructorLostAccessOnReload = true;
} finally {
    await browser.close();
}

console.log(JSON.stringify(summary, null, 2));

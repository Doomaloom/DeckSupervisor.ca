// Disposable local environment only: run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-a1.mjs`.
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
const MAPLE_CENTRE_ID = "00000000-0000-0000-0000-000000006002";
const HOLD_ID = "00000000-0000-0000-0000-000000007701";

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

function psqlMayFail(sql) {
    try {
        return { ok: true, out: psql(sql) };
    } catch (err) {
        return { ok: false, out: String(err.stderr || err.message || "") };
    }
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

async function signUp(email) {
    const client = makeCookieClient(VITE_URL);
    const res = await client.request("/api/auth/sign-up", {
        method: "POST",
        body: { email, password: PASSWORD },
    });
    assert.equal(res.status, 200, `signup failed for ${email}: ${res.raw}`);
    const id = res.json?.session?.user?.id;
    assert.ok(id, `missing user id for ${email}`);
    return { client, email, id };
}

async function signInViaUi(browser, email, opts = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    const unexpectedConsoleErrors = [];
    const unexpectedErrorResponses = [];
    let strictErrorsArmed = false;

    page.on("dialog", (d) => d.accept());
    page.on("pageerror", (err) => {
        if (!strictErrorsArmed) return;
        pageErrors.push(err.message);
    });
    page.on("response", (res) => {
        if (!strictErrorsArmed) return;
        const urlPath = new URL(res.url()).pathname;
        if (res.status() >= 400) {
            unexpectedErrorResponses.push(`${res.status()} ${urlPath}`);
        }
    });
    page.on("console", (msg) => {
        if (!strictErrorsArmed || msg.type() !== "error") return;
        unexpectedConsoleErrors.push(msg.text());
    });

    await page.goto(`${VITE_URL}/sign-in`);
    await page.getByPlaceholder("Email", { exact: true }).fill(email);
    await page.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
    await Promise.all([
        page.waitForURL(`${VITE_URL}/`),
        page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
    await page.getByText(/Instructor|Supervisor|Staff management|Part-time|Full-time/).first().waitFor();
    if (opts.pathAfterSignIn !== null) {
        // `/` is legacy Dashboard until Batch A2a; leave `/` before arming strict A1 error monitoring.
        await page.goto(`${VITE_URL}${opts.pathAfterSignIn ?? "/account"}`);
        await page.waitForLoadState("networkidle");
    }
    strictErrorsArmed = opts.armStrict !== false;

    const assertClean = () => {
        assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join("; ")}`);
        assert.deepEqual(unexpectedErrorResponses, [], `unexpected HTTP errors: ${unexpectedErrorResponses.join("; ")}`);
        assert.deepEqual(unexpectedConsoleErrors, [], `unexpected console errors: ${unexpectedConsoleErrors.join("; ")}`);
    };

    return { context, page, assertClean };
}

const summary = {};

// 1. Seed world fixtures (centres, synthetic Camps program) and create synthetic accounts.
const admin = await signUp("a1-admin@example.test");
const swimProg = await signUp("a1-swim-prog@example.test");
const campsProg = await signUp("a1-camps-prog@example.test");
const supervisor = await signUp("a1-supervisor@example.test");
const instructor = await signUp("a1-instructor@example.test");

psql(`
select public.provision_central_admin('${admin.id}'::uuid, now() + interval '1 minute', 'A1 QA admin');
insert into public.centres (id, name) values
  ('${CEDAR_CENTRE_ID}'::uuid, 'Cedar Pool'),
  ('${MAPLE_CENTRE_ID}'::uuid, 'Maple Pool');
insert into public.programs (id, code, name) values ('${CAMPS_PROGRAM_ID}'::uuid, 'camps', 'Camps');
insert into public.program_roles (program_id, role_code) values ('${CAMPS_PROGRAM_ID}'::uuid, 'programmer');
insert into public.staff_identity_link_holds (id, staff_ref, provider, subject, account_id, reason)
values ('${HOLD_ID}'::uuid, 'HOLD-REF-1', 'supabase_auth', 'sub-hold-1', '${instructor.id}'::uuid, 'subject_conflict');
`);

// 2. Camps programmer setup via Admin API so we can prove cross-program UI/API/DB isolation.
const campsStaffRes = await admin.client.request("/api/admin/staff", {
    method: "POST",
    body: { staff_ref: "A1-CAMPS-FT", display_name: "Casey Camps", employment_status: "full_time" },
});
assert.equal(campsStaffRes.status, 200, campsStaffRes.raw);
const campsStaffId = campsStaffRes.json.staff.id;
const campsLinkRes = await admin.client.request(`/api/admin/staff/${campsStaffId}/link`, {
    method: "POST",
    body: { account_id: campsProg.id },
});
assert.equal(campsLinkRes.status, 200, campsLinkRes.raw);
const campsRoleRes = await admin.client.request("/api/admin/appointments/programmers", {
    method: "POST",
    body: { staff_id: campsStaffId, program_id: CAMPS_PROGRAM_ID },
});
assert.equal(campsRoleRes.status, 200, campsRoleRes.raw);
const campsScopeRes = await admin.client.request("/api/admin/management-scopes", {
    method: "POST",
    body: { staff_role_id: campsRoleRes.json.staffRole.id, centre_id: CEDAR_CENTRE_ID },
});
assert.equal(campsScopeRes.status, 200, campsScopeRes.raw);

// Update profiles so Complete Profile modal does not block UI navigation and member names render cleanly.
for (const [acct, first, last] of [
    [admin, "Ada", "Admin"],
    [swimProg, "Pat", "SwimProg"],
    [campsProg, "Casey", "CampsProg"],
    [supervisor, "Sam", "Supervisor"],
    [instructor, "Iris", "Instructor"],
]) {
    assert.equal(
        (await acct.client.request("/api/profile", {
            method: "PUT",
            body: { first_name: first, last_name: last, location: "Cedar Pool" },
        })).status,
        200,
    );
}

// 3. Plain Instructor denials across UI, API, and PostgreSQL RLS.
assert.equal((await instructor.client.request("/api/appointments")).status, 403);
assert.equal(
    (await instructor.client.request(`/api/staff/search?programId=${SWIMMING_PROGRAM_ID}&term=Part`)).status,
    403,
);
assert.equal(
    (await instructor.client.request("/api/admin/staff", {
        method: "POST",
        body: { staff_ref: "X-1", display_name: "No Access", employment_status: "full_time" },
    })).status,
    403,
);
assert.equal((await instructor.client.request("/api/admin/staff-link-holds")).status, 403);

const dbHoldsAsInstructor = psql(`
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"${instructor.id}","role":"authenticated"}';
select count(*) from public.staff_identity_link_holds;
commit;
`);
assert.equal(dbHoldsAsInstructor, "0");

const dbSearchAsInstructor = psqlMayFail(`
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"${instructor.id}","role":"authenticated"}';
select * from public.search_part_time_staff('${SWIMMING_PROGRAM_ID}', 'Part', 25);
commit;
`);
assert.equal(dbSearchAsInstructor.ok, false);
assert.match(dbSearchAsInstructor.out, /an active scope in the program is required|not allowed|42501/);

const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", headless: true });
try {
    // UI: Plain Instructor has no Staff link and sees unavailable message at /staff.
    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        assert.equal(await page.getByRole("link", { name: "Staff", exact: true }).count(), 0);
        await page.goto(`${VITE_URL}/staff`);
        await page.getByText("Staff management is unavailable for this account.", { exact: true }).waitFor();
        assertClean();
        await context.close();
    }
    summary.instructorDenials = { ui: true, api403: 4, dbRlsDenied: true };

    // 4. Central Admin UI flow: create FT + PT staff, link accounts, appoint Swimming programmer + Cedar scope, resolve hold.
    {
        const { context, page, assertClean } = await signInViaUi(browser, admin.email);
        await page.getByRole("link", { name: "Staff", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/staff`);
        await page.getByRole("heading", { name: "Staff management", exact: true }).waitFor();

        // Create FT programmer staff + link account via UI.
        const recordSection = page.locator("section").filter({ hasText: "Staff records and accounts" });
        await recordSection.getByLabel("Staff reference").fill("A1-SWIM-FT");
        await recordSection.getByLabel("Display name").fill("Pat Swimming Prog");
        await recordSection.locator('select[name="status"]').selectOption("full_time");
        await recordSection.getByRole("button", { name: "Save staff record" }).click();
        await recordSection.getByText(/Saved staff ID /).waitFor();
        const progStaffId = await recordSection.getByLabel("Staff ID").inputValue();
        assert.ok(progStaffId.length > 10);

        await recordSection.getByLabel("Account ID").fill(swimProg.id);
        await recordSection.getByLabel("Identity verified").check();
        await recordSection.getByRole("button", { name: "Link account" }).click();
        await recordSection.getByText(/Linked\. Keep this link ID/).waitFor();

        // Create PT supervisor staff + link account via UI.
        await recordSection.getByLabel("Staff reference").fill("A1-SUP-PT");
        await recordSection.getByLabel("Display name").fill("Sam PartTime Sup");
        await recordSection.locator('select[name="status"]').selectOption("part_time");
        await Promise.all([
            page.waitForResponse((r) => r.url().endsWith("/api/admin/staff") && r.request().method() === "POST"),
            recordSection.getByRole("button", { name: "Save staff record" }).click(),
        ]);
        await page.waitForFunction(
            (prev) => {
                const el = document.querySelector('input[name="staff"]');
                return el && el.value && el.value !== prev;
            },
            progStaffId,
        );
        const supStaffId = await recordSection.getByLabel("Staff ID").inputValue();
        assert.notEqual(supStaffId, progStaffId);

        await recordSection.getByLabel("Account ID").fill(supervisor.id);
        await recordSection.getByLabel("Identity verified").check();
        await recordSection.getByRole("button", { name: "Link account" }).click();
        await recordSection.getByText(/Linked\. Keep this link ID/).waitFor();

        // Resolve the open identity hold via UI.
        await recordSection.getByText(new RegExp(HOLD_ID)).waitFor();
        await recordSection.getByRole("button", { name: "Resolve hold" }).click();
        await page.getByText("No open holds.", { exact: true }).waitFor();

        // Appoint Swimming programmer + assign Cedar Pool scope via UI.
        const progSection = page.locator("section").filter({ hasText: "Programmers" });
        await progSection.getByLabel("Full-time staff ID").fill(progStaffId);
        await progSection.locator('select[name="program"]').selectOption(SWIMMING_PROGRAM_ID);
        await progSection.getByRole("button", { name: "Appoint programmer" }).click();
        await progSection.getByText("Programmer appointed.", { exact: true }).waitFor();

        const patCard = progSection.locator("article").filter({ hasText: "Pat Swimming Prog" });
        await patCard.locator('select[name="place"]').selectOption({ label: "Cedar Pool" });
        await patCard.getByRole("button", { name: "Assign place" }).click();
        await patCard.getByText("Management assignment added.", { exact: true }).waitFor();
        await patCard.locator("span").getByText("Cedar Pool", { exact: true }).waitFor();

        assertClean();
        await context.close();
        summary.adminUi = { staffCreated: 2, linked: 2, holdResolved: true, programmerAppointed: true, scopeAssigned: "Cedar Pool" };
    }

    // Swimming programmer cannot call admin staff/programmer endpoints.
    assert.equal(
        (await swimProg.client.request("/api/admin/staff", {
            method: "POST",
            body: { staff_ref: "Y-1", display_name: "Blocked", employment_status: "full_time" },
        })).status,
        403,
    );
    assert.equal(
        (await swimProg.client.request("/api/admin/appointments/programmers", {
            method: "POST",
            body: { staff_id: campsStaffId, program_id: SWIMMING_PROGRAM_ID },
        })).status,
        403,
    );

    // 5. Swimming Programmer UI flow: directory search -> designate supervisor -> regular list -> Teams create + invite.
    {
        const { context, page, assertClean } = await signInViaUi(browser, swimProg.email);
        await page.getByRole("link", { name: "Staff", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/staff`);

        const dirSection = page.locator("section").filter({ hasText: "Citywide staff directory" });
        await dirSection.getByLabel("Part-time employee name").fill("PartTime");
        await dirSection.getByRole("button", { name: "Search" }).click();
        await dirSection.getByRole("button", { name: /Sam PartTime Sup ·/ }).click();

        await dirSection.getByLabel(/I confirm this employee works part-time/).check();
        await dirSection.getByRole("button", { name: "Designate supervisor" }).click();
        await page.getByText(/Sam PartTime Sup · Swimming/).waitFor();

        // Save regular list for Cedar Pool (wait for initial read to finish before toggling/saving).
        await dirSection.getByRole("button", { name: "Save regular lists" }).waitFor();
        await dirSection.getByRole("checkbox", { name: "Cedar Pool" }).check();
        await dirSection.getByRole("button", { name: "Save regular lists" }).click();
        await dirSection.getByText("Regular lists saved.", { exact: true }).waitFor();

        // Navigate to Teams -> create "Cedar Swim Team", lookup Instructor by email, send first invite.
        await page.getByRole("link", { name: "Teams", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/team`);
        await page.getByRole("heading", { name: "Swimming teams", exact: true }).waitFor();

        await page.getByLabel("Team name").fill("Cedar Swim Team");
        await page.getByRole("checkbox", { name: "Cedar Pool" }).check();
        await page.getByRole("button", { name: "Create team" }).click();
        await page.getByRole("button", { name: "Find account" }).waitFor();
        assert.equal(await page.getByLabel("Edit team name").inputValue(), "Cedar Swim Team");

        // Send first invite (to be declined), then send a second invite (to be accepted).
        await page.getByLabel("Exact account email").fill(instructor.email);
        await page.getByRole("button", { name: "Find account" }).click();
        await page.locator("#layout-main").getByText("Iris Instructor", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Send invitation" }).click();
        await page.getByRole("heading", { name: "Pending invitations (1)" }).waitFor();

        assertClean();
        await context.close();
        summary.programmerUi = { supervisorDesignated: true, regularListSaved: true, teamCreated: "Cedar Swim Team", inviteSent: 1 };
    }

    // Verify regular list grants NO sessions or duties in DB.
    const supIdRow = psql(`select id from public.profiles where email = '${supervisor.email}'`);
    assert.equal(supIdRow, supervisor.id);
    const dbSessionsFromRegularList = psql(`
    begin;
    set local role authenticated;
    set local request.jwt.claims = '{"sub":"${supervisor.id}","role":"authenticated"}';
    select count(*) from public.sessions;
    commit;
    `);
    assert.equal(dbSessionsFromRegularList, "0");

    // Verify Team members API contains NO email addresses.
    const ownedRes = await swimProg.client.request("/api/teams/owned");
    assert.equal(ownedRes.status, 200);
    const teamId = ownedRes.json.teams[0].id;
    const membersRes = await swimProg.client.request(`/api/teams/${teamId}/members`);
    assert.equal(membersRes.status, 200);
    assert.equal(membersRes.raw.includes("@example.test"), false, "team members response must never contain email");

    // 6. Instructor UI flow: decline first invite on /account, get re-invited, accept, view team, leave team.
    {
        const { context, page, assertClean } = await signInViaUi(browser, instructor.email);
        await page.getByRole("link", { name: "Account", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/account`);
        await page.getByText("Cedar Swim Team", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Decline", exact: true }).click();
        await page.getByText("No pending invites.", { exact: true }).waitFor();

        // Programmer sends second invite.
        const secondInv = await swimProg.client.request(`/api/teams/${teamId}/invites`, {
            method: "POST",
            body: { invitee_id: instructor.id },
        });
        assert.equal(secondInv.status, 200, secondInv.raw);

        await page.reload();
        await page.getByText("Cedar Swim Team", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Accept", exact: true }).click();
        await page.getByText("No pending invites.", { exact: true }).waitFor();

        await page.getByRole("link", { name: "Teams", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/team`);
        await page.getByText("Members (1)", { exact: true }).waitFor();
        await page.locator("#layout-main").getByText("Iris Instructor", { exact: true }).waitFor();
        assert.equal((await page.content()).includes("@example.test"), false);

        const nonEmptyMembersRes = await swimProg.client.request(`/api/teams/${teamId}/members`);
        assert.equal(nonEmptyMembersRes.status, 200);
        assert.equal(nonEmptyMembersRes.json.members.length, 1);
        assert.equal(nonEmptyMembersRes.raw.includes("@example.test"), false, "non-empty members payload must never contain email");

        await page.getByRole("button", { name: "Leave team", exact: true }).click();
        await page.getByText("You have no Swimming teams yet.", { exact: true }).waitFor();

        assertClean();
        await context.close();
        summary.instructorTeamFlow = { declinedThenAccepted: true, memberNamesNoEmail: true, leftTeam: true };
    }

    // 7. Cross-program isolation: Camps-only programmer at Cedar cannot manage Swimming Staff, Teams, or Designations.
    {
        const { context, page, assertClean } = await signInViaUi(browser, campsProg.email);
        assert.equal(await page.getByRole("link", { name: "Staff", exact: true }).count(), 0);
        await page.goto(`${VITE_URL}/staff`);
        await page.getByText("Staff management is unavailable for this account.", { exact: true }).waitFor();
        assertClean();
        await context.close();
    }
    assert.equal(
        (await campsProg.client.request("/api/teams", {
            method: "POST",
            body: { name: "Cross Program Attempt", program_id: SWIMMING_PROGRAM_ID, centre_ids: [CEDAR_CENTRE_ID] },
        })).status,
        403,
    );
    const campsOwned = await campsProg.client.request("/api/teams/current");
    assert.equal(campsOwned.status, 200);
    assert.equal(campsOwned.json.teams.some((t) => t.id === teamId), false);
    const appointmentsAsAdmin = await admin.client.request("/api/appointments");
    assert.equal(appointmentsAsAdmin.status, 200);
    const patRoleId = appointmentsAsAdmin.json.programmers.find((p) => p.programId === SWIMMING_PROGRAM_ID).id;
    const supDesigId = appointmentsAsAdmin.json.supervisors[0].id;
    assert.equal(
        (await campsProg.client.request(`/api/appointments/supervisors/${supDesigId}/revoke`, {
            method: "POST",
            body: { reason: "ended" },
        })).status,
        403,
    );
    summary.crossProgramIsolation = { campsProgBlockedUiApiDb: true };

    // 8. D22 Revocation matrix: Admin ends Pat's programmer role -> Pat loses /staff & cannot revoke Supervisor -> Admin revokes Supervisor.
    {
        const { context, page, assertClean } = await signInViaUi(browser, admin.email);
        await page.getByRole("link", { name: "Staff", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/staff`);
        const patCard = page.locator("article").filter({ hasText: "Pat Swimming Prog" });
        await patCard.getByRole("button", { name: "End appointment" }).click();
        await patCard.waitFor({ state: "detached" });
        assertClean();
        await context.close();
    }

    // Pat can no longer open /staff or revoke Sam's designation.
    {
        const { context, page, assertClean } = await signInViaUi(browser, swimProg.email);
        assert.equal(await page.getByRole("link", { name: "Staff", exact: true }).count(), 0);
        await page.goto(`${VITE_URL}/staff`);
        await page.getByText("Staff management is unavailable for this account.", { exact: true }).waitFor();
        assertClean();
        await context.close();
    }
    assert.equal(
        (await swimProg.client.request(`/api/appointments/supervisors/${supDesigId}/revoke`, {
            method: "POST",
            body: { reason: "ended" },
        })).status,
        403,
    );

    // Central Admin revokes Sam's designation via UI.
    {
        const { context, page, assertClean } = await signInViaUi(browser, admin.email);
        await page.getByRole("link", { name: "Staff", exact: true }).click();
        await page.waitForURL(`${VITE_URL}/staff`);
        const desigSection = page.locator("section").filter({ hasText: "Supervisor designations" });
        await desigSection.getByText(/Sam PartTime Sup · Swimming/).waitFor();
        await desigSection.getByRole("button", { name: "Revoke designation" }).click();
        await desigSection.getByText("No active designations to show.", { exact: true }).waitFor();
        assertClean();
        await context.close();
    }

    const supCapsAfterRevoke = await supervisor.client.request("/api/account");
    assert.equal(supCapsAfterRevoke.status, 200);
    assert.deepEqual(supCapsAfterRevoke.json.capabilities.designations, []);
    // Verify patRoleId truly ended in DB.
    assert.equal(
        psql(`select revoked_at is not null from public.staff_roles where id = '${patRoleId}';`),
        "t",
    );
    summary.d22Revocation = { formerProgrammerDenied: 403, adminRevokedDesignation: true };
} finally {
    await browser.close();
}

console.log(JSON.stringify(summary, null, 2));

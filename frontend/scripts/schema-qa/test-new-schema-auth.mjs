// Disposable local environment only: run via `bash scripts/schema-qa.sh node frontend/scripts/schema-qa/test-new-schema-auth.mjs`.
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
const API_URL = process.env.QA_API_URL || "http://127.0.0.1:18084";
const GATEWAY_URL = process.env.QA_GATEWAY_URL || "http://127.0.0.1:18083";
const ANON_KEY = process.env.QA_ANON_KEY;
const PG_HOST = process.env.QA_PG_HOST;
const PG_PORT = process.env.QA_PG_PORT || "55444";
const PG_USER = process.env.QA_PG_USER || "postgres";
const PG_DB = process.env.QA_PG_DB || "swimtest_qa";

assert.ok(ANON_KEY, "QA_ANON_KEY is required");
assert.ok(PG_HOST, "QA_PG_HOST is required");

const PASSWORD = "Synthetic-test-only-42!";
const SWIMMING_PROGRAM_ID = "00000000-0000-0000-0000-000000005001";
const CENTRE_ID = "00000000-0000-0000-0000-000000006001";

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

    function cookieHeader() {
        return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    }

    async function request(reqPath, { method = "GET", body, origin = VITE_URL, extraHeaders = {}, overrideCookies } = {}) {
        const headers = { ...extraHeaders };
        if (origin !== null) {
            headers.Origin = origin;
        }
        const cookieStr = overrideCookies !== undefined ? overrideCookies : cookieHeader();
        if (cookieStr) {
            headers.Cookie = cookieStr;
        }
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
        }
        const res = await fetch(`${baseUrl}${reqPath}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const setCookies = getSetCookies(res.headers);
        if (overrideCookies === undefined) {
            applySetCookies(setCookies);
        }
        const raw = await res.text();
        let json = null;
        try {
            json = raw ? JSON.parse(raw) : null;
        } catch {
            json = null;
        }
        return { status: res.status, headers: res.headers, raw, json, setCookies };
    }

    return { jar, cookieHeader, request };
}

async function gatewayRequest(reqPath, { method = "GET", bearer, apikey = ANON_KEY, body, headers = {} } = {}) {
    const hdrs = { apikey, ...headers };
    if (bearer) {
        hdrs.Authorization = `Bearer ${bearer}`;
    }
    if (body !== undefined) {
        hdrs["Content-Type"] = "application/json";
    }
    const res = await fetch(`${GATEWAY_URL}${reqPath}`, {
        method,
        headers: hdrs,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const raw = await res.text();
    let json = null;
    try {
        json = raw ? JSON.parse(raw) : null;
    } catch {
        json = null;
    }
    return { status: res.status, raw, json };
}

async function gatewayToken(email, password) {
    const res = await gatewayRequest("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: { email, password },
    });
    assert.equal(res.status, 200, `gateway token failed: ${res.raw}`);
    return res.json.access_token;
}

const summary = {};

// 1. Public registration with spoofed role metadata + duplicate retry handling
const instructorEmail = "new-instructor@example.test";
const instructorClient = makeCookieClient(VITE_URL);
const signupRes = await instructorClient.request("/api/auth/sign-up", {
    method: "POST",
    body: {
        email: instructorEmail,
        password: PASSWORD,
        role: "programmer",
        data: { role: "programmer" },
        app_metadata: { role: "central_admin" },
    },
});
assert.equal(signupRes.status, 200, `signup failed: ${signupRes.raw}`);
assert.ok(signupRes.json?.session?.user?.id, "signup should establish a session");
const instructorId = signupRes.json.session.user.id;
assert.ok(instructorClient.jar.has("decksupervisor_session"), "decksupervisor_session cookie must be set");

const instructorAccount = await instructorClient.request("/api/account");
assert.equal(instructorAccount.status, 200, `instructor account failed: ${instructorAccount.raw}`);
assert.deepEqual(instructorAccount.json.capabilities.roles, [
    { role: "instructor", programId: null, scopes: [] },
]);
assert.deepEqual(instructorAccount.json.capabilities.designations, []);
assert.equal(instructorAccount.json.capabilities.staffLinked, false);

const dbRoles = psql(`select string_agg(role_code, ',') from public.account_roles where account_id = '${instructorId}';`);
assert.equal(dbRoles, "instructor");

const dupClient = makeCookieClient(VITE_URL);
const dupSignup = await dupClient.request("/api/auth/sign-up", {
    method: "POST",
    body: { email: instructorEmail, password: PASSWORD },
});
assert.equal(dupSignup.status, 200);
assert.equal(dupClient.jar.size, 0);
assert.equal(dupSignup.json?.session, undefined, "duplicate signup must not return a session");
assert.equal(dupSignup.json?.message, "Check your email for a confirmation link.");
assert.equal(
    psql(`select count(*) from public.account_roles where account_id = '${instructorId}';`),
    "1",
);

// Direct gateway signup with spoofed metadata also yields instructor only.
const directSignup = await gatewayRequest("/auth/v1/signup", {
    method: "POST",
    body: { email: "spoof-direct@example.test", password: PASSWORD, data: { role: "programmer" } },
});
assert.equal(directSignup.status, 200, `direct signup failed: ${directSignup.raw}`);
const directId = directSignup.json.user.id;
assert.equal(
    psql(`select string_agg(role_code, ',') from public.account_roles where account_id = '${directId}';`),
    "instructor",
);
summary.publicRegistration = { singleInstructorRoleOnly: true, duplicateRetryHandled: true };

// 2. Provision synthetic accounts: Central Admin, full-time Programmer, part-time Supervisor + disposable Centre
const adminClient = makeCookieClient(VITE_URL);
const adminSignup = await adminClient.request("/api/auth/sign-up", {
    method: "POST",
    body: { email: "central-admin@example.test", password: PASSWORD },
});
assert.equal(adminSignup.status, 200);
const adminId = adminSignup.json.session.user.id;

const progClient = makeCookieClient(VITE_URL);
const progSignup = await progClient.request("/api/auth/sign-up", {
    method: "POST",
    body: { email: "programmer@example.test", password: PASSWORD },
});
assert.equal(progSignup.status, 200);
const progId = progSignup.json.session.user.id;

const supClient = makeCookieClient(VITE_URL);
const supSignup = await supClient.request("/api/auth/sign-up", {
    method: "POST",
    body: { email: "supervisor@example.test", password: PASSWORD },
});
assert.equal(supSignup.status, 200);
const supId = supSignup.json.session.user.id;

psql(`
select public.provision_central_admin('${adminId}'::uuid, now() + interval '1 minute', 'M5-11 QA setup');
insert into public.centres (id, name) values ('${CENTRE_ID}'::uuid, 'QA Aquatic Centre');
`);

// Password-only sign-in (no MFA) for Central Admin, Programmer, Supervisor, Instructor
for (const [client, email, id] of [
    [adminClient, "central-admin@example.test", adminId],
    [progClient, "programmer@example.test", progId],
    [supClient, "supervisor@example.test", supId],
    [instructorClient, instructorEmail, instructorId],
]) {
    client.jar.clear();
    const signIn = await client.request("/api/auth/sign-in", {
        method: "POST",
        body: { email, password: PASSWORD },
    });
    assert.equal(signIn.status, 200, `sign-in failed for ${email}`);
    assert.ok(client.jar.has("decksupervisor_session"));
    const account = await client.request("/api/account");
    assert.equal(account.status, 200);
    assert.equal(account.json.profile.id, id);
}

const adminBearer = await gatewayToken("central-admin@example.test", PASSWORD);
const upsertProgStaff = await gatewayRequest("/rest/v1/rpc/admin_upsert_staff", {
    method: "POST",
    bearer: adminBearer,
    body: { p_staff_ref: "qa-ft-01", p_display_name: "QA Programmer", p_employment_status: "full_time" },
});
assert.equal(upsertProgStaff.status, 200, `upsert prog staff failed: ${upsertProgStaff.raw}`);
const progStaffId = upsertProgStaff.json;

const upsertSupStaff = await gatewayRequest("/rest/v1/rpc/admin_upsert_staff", {
    method: "POST",
    bearer: adminBearer,
    body: { p_staff_ref: "qa-pt-01", p_display_name: "QA Supervisor", p_employment_status: "part_time" },
});
assert.equal(upsertSupStaff.status, 200, `upsert sup staff failed: ${upsertSupStaff.raw}`);
const supStaffId = upsertSupStaff.json;

const linkProg = await gatewayRequest("/rest/v1/rpc/admin_link_staff_account", {
    method: "POST",
    bearer: adminBearer,
    body: { p_staff: progStaffId, p_account: progId },
});
assert.equal(linkProg.status, 200, `link prog failed: ${linkProg.raw}`);

const linkSup = await gatewayRequest("/rest/v1/rpc/admin_link_staff_account", {
    method: "POST",
    bearer: adminBearer,
    body: { p_staff: supStaffId, p_account: supId },
});
assert.equal(linkSup.status, 200, `link sup failed: ${linkSup.raw}`);
summary.passwordOnlySignIn = { accounts: 4, mfaRequired: false };

// 3. Origin / anti-forgery check
const evilSignIn = await makeCookieClient(API_URL).request("/api/auth/sign-in", {
    method: "POST",
    origin: "https://evil.invalid",
    body: { email: instructorEmail, password: PASSWORD },
});
assert.equal(evilSignIn.status, 403);
assert.deepEqual(evilSignIn.json, { error: "origin_not_allowed" });

const evilProfile = await instructorClient.request("/api/profile", {
    method: "PUT",
    origin: "https://evil.invalid",
    body: { first_name: "Blocked", last_name: "Request", location: "Elsewhere" },
});
assert.equal(evilProfile.status, 403);
assert.deepEqual(evilProfile.json, { error: "origin_not_allowed" });

const goodProfile = await instructorClient.request("/api/profile", {
    method: "PUT",
    origin: VITE_URL,
    body: { first_name: "Initial", last_name: "Instructor", location: "Deck A" },
});
assert.equal(goodProfile.status, 200, `allowed origin profile update failed: ${goodProfile.raw}`);
assert.equal(goodProfile.json?.profile?.preferred_location, "Deck A");
summary.originGuard = { evilSignIn: 403, evilProfile: 403, allowedProfile: 200 };

// 4. Appointment & revocation matrix via Go API + gateway.py + PostgreSQL RLS
const appointProg = await adminClient.request("/api/admin/appointments/programmers", {
    method: "POST",
    body: { staff_id: progStaffId, program_id: SWIMMING_PROGRAM_ID },
});
assert.equal(appointProg.status, 200, `appoint programmer failed: ${appointProg.raw}`);
const progRoleId = appointProg.json.staffRole.id;

const addScope = await adminClient.request("/api/admin/management-scopes", {
    method: "POST",
    body: { staff_role_id: progRoleId, centre_id: CENTRE_ID },
});
assert.equal(addScope.status, 200, `add scope failed: ${addScope.raw}`);
const scopeId = addScope.json.scope.id;

const progAccount = await progClient.request("/api/account");
assert.equal(progAccount.status, 200);
assert.ok(
    progAccount.json.capabilities.roles.some(
        (r) => r.role === "programmer" && r.programId === SWIMMING_PROGRAM_ID && r.scopes.some((s) => s.centreId === CENTRE_ID),
    ),
    "programmer role with scope must appear in capabilities",
);
const progStaffLink = await progClient.request("/api/staff/link");
assert.equal(progStaffLink.status, 200);
assert.deepEqual(progStaffLink.json, { linked: true, employmentStatus: "full_time", active: true });

const progAppointDenied = await progClient.request("/api/admin/appointments/programmers", {
    method: "POST",
    body: { staff_id: progStaffId, program_id: SWIMMING_PROGRAM_ID },
});
assert.equal(progAppointDenied.status, 403);
assert.deepEqual(progAppointDenied.json, { error: "not_allowed" });

const designateSup = await progClient.request("/api/appointments/supervisors", {
    method: "POST",
    body: {
        staff_id: supStaffId,
        program_id: SWIMMING_PROGRAM_ID,
        scope_id: scopeId,
        part_time_confirmed: true,
    },
});
assert.equal(designateSup.status, 200, `designate supervisor failed: ${designateSup.raw}`);
const designationId = designateSup.json.designation.id;

const supAccount = await supClient.request("/api/account");
assert.equal(supAccount.status, 200);
assert.deepEqual(supAccount.json.capabilities.designations, [{ programId: SWIMMING_PROGRAM_ID }]);
const supStaffLink = await supClient.request("/api/staff/link");
assert.equal(supStaffLink.status, 200);
assert.deepEqual(supStaffLink.json, { linked: true, employmentStatus: "part_time", active: true });

const supDesignateDenied = await supClient.request("/api/appointments/supervisors", {
    method: "POST",
    body: {
        staff_id: supStaffId,
        program_id: SWIMMING_PROGRAM_ID,
        scope_id: scopeId,
        part_time_confirmed: true,
    },
});
assert.equal(supDesignateDenied.status, 403);
assert.deepEqual(supDesignateDenied.json, { error: "not_allowed" });

// Targeted lookup enforces scope (positive for owning scoped programmer, 403 for unlinked/unscoped or wrong context)
const progBearer = await gatewayToken("programmer@example.test", PASSWORD);
const teamRes = await gatewayRequest("/rest/v1/rpc/create_team", {
    method: "POST",
    bearer: progBearer,
    body: { p_name: "QA Scope Team", p_program: SWIMMING_PROGRAM_ID, p_centres: [CENTRE_ID] },
});
assert.equal(teamRes.status, 200, `create_team failed: ${teamRes.raw}`);
const teamId = teamRes.json;

const lookupAllowed = await progClient.request(
    `/api/accounts/lookup?email=${encodeURIComponent(instructorEmail)}&purpose=team_invite&context=${teamId}`,
);
assert.equal(lookupAllowed.status, 200, `targeted lookup failed: ${lookupAllowed.raw}`);
assert.equal(lookupAllowed.json.account.id, instructorId);

const lookupDeniedSupervisor = await supClient.request(
    `/api/accounts/lookup?email=${encodeURIComponent(instructorEmail)}&purpose=team_invite&context=${teamId}`,
);
assert.equal(lookupDeniedSupervisor.status, 403);

const lookupDeniedWrongContext = await progClient.request(
    `/api/accounts/lookup?email=${encodeURIComponent(instructorEmail)}&purpose=team_invite&context=00000000-0000-0000-0000-000000009999`,
);
assert.equal(lookupDeniedWrongContext.status, 403);

// Exercise the scheduling RPCs under the appointed supervisor's claims.
const asSupervisor = `
    begin;
    set local role authenticated;
    set local request.jwt.claims = '{"sub":"${supId}","role":"authenticated"}';
`;
const sessionId = psql(`${asSupervisor}
    select public.create_session('{"program_id":"${SWIMMING_PROGRAM_ID}","centre_id":"${CENTRE_ID}",
        "season":"Winter","year":2040,"start_date":"2040-01-01","end_date":"2040-03-31",
        "weekday":6,"start_time":"09:00","end_time":"12:00"}');
    commit;
`);
const [linked, other] = psql(`${asSupervisor}
    select id from public.replace_session_instructors('${sessionId}',
        '[{"display_name":"Jordan","position":0},{"display_name":"Other","position":1}]', 1)
    order by position;
    commit;
`).split("\n");
psql(`${asSupervisor}
    select public.link_session_instructor('${sessionId}', '${linked}', '${instructorId}');
    select id from public.replace_classes('${sessionId}', '[
        {"code":"QA101","level":"Swimmer 1","session_instructor_id":"${linked}","start_time":"10:00","end_time":"10:30"},
        {"code":"QA102","level":"Swimmer 2","session_instructor_id":"${other}","start_time":"10:00","end_time":"10:30"}]', 2);
    commit;
`);
const classesPath = `/api/instructor/sessions/${sessionId}/classes`;
const readClasses = async (client) => {
    const res = await client.request(classesPath);
    assert.equal(res.status, 200, res.raw);
    return res.json.classes.map(c => c.code);
};
const visibleCodes = () => psql(`
    begin;
    set local role authenticated;
    set local request.jwt.claims = '{"sub":"${instructorId}","role":"authenticated"}';
    select code from public.classes where session_id = '${sessionId}' order by code;
    commit;
`);
assert.equal(visibleCodes(), "QA101");
assert.deepEqual(await readClasses(instructorClient), ["QA101"]);
assert.deepEqual(await readClasses(progClient), []);

// Direct gateway boundary checks: app_private.* refused, public tables + SQLSTATE mapping work
const instBearer = await gatewayToken(instructorEmail, PASSWORD);
const appPrivateRpc = await gatewayRequest("/rest/v1/rpc/app_private.me_staff", {
    method: "POST",
    bearer: instBearer,
    body: {},
});
assert.ok(appPrivateRpc.status === 403 || appPrivateRpc.status === 404, `expected 403/404, got ${appPrivateRpc.status}`);

const appPrivateTable = await gatewayRequest("/rest/v1/app_private.audit_events", {
    method: "GET",
    bearer: instBearer,
});
assert.ok(appPrivateTable.status === 403 || appPrivateTable.status === 404, `expected 403/404, got ${appPrivateTable.status}`);

const appPrivateProfileHdr = await gatewayRequest("/rest/v1/profiles", {
    method: "GET",
    bearer: instBearer,
    headers: { "Accept-Profile": "app_private" },
});
assert.ok(
    appPrivateProfileHdr.status === 403 || appPrivateProfileHdr.status === 404,
    `expected 403/404, got ${appPrivateProfileHdr.status}`,
);

const publicCentres = await gatewayRequest("/rest/v1/centres?select=id,name&order=name.asc&limit=5", {
    method: "GET",
    bearer: instBearer,
});
assert.equal(publicCentres.status, 200);
assert.equal(publicCentres.json.length, 1);
assert.equal(publicCentres.json[0].name, "QA Aquatic Centre");

const privEscalationRpc = await gatewayRequest("/rest/v1/rpc/provision_central_admin", {
    method: "POST",
    bearer: instBearer,
    body: { p_account_id: instructorId, p_not_created_after: new Date().toISOString() },
});
assert.equal(privEscalationRpc.status, 403);
assert.equal(privEscalationRpc.json?.code, "42501");

const badParamRpc = await gatewayRequest("/rest/v1/rpc/end_staff_role", {
    method: "POST",
    bearer: adminBearer,
    body: { p_staff_role: progRoleId, p_reason: "bogus_reason" },
});
assert.equal(badParamRpc.status, 400);
assert.equal(badParamRpc.json?.code, "22023");

summary.appointmentMatrix = {
    adminToProgrammer: 200,
    programmerToProgrammer: 403,
    programmerToSupervisor: 200,
    supervisorToSupervisor: 403,
    targetedLookupScoped: true,
    appPrivateRefused: [appPrivateRpc.status, appPrivateTable.status, appPrivateProfileHdr.status],
};

// 5. Headless Chromium browser check against the disposable QA app
const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
});
try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    let pageErrors = 0;
    let unexpectedConsoleErrors = 0;
    const unexpectedErrorResponses = [];
    let revokedReleaseURL;
    let deniedReleases = 0;
    let strictErrorsArmed = false;

    page.on("pageerror", () => { pageErrors++; });
    page.on("response", (res) => {
        if (!strictErrorsArmed) return;
        if (res.status() === 403 && res.request().method() === "POST" && res.url() === revokedReleaseURL) {
            deniedReleases++;
            return;
        }
        const urlPath = new URL(res.url()).pathname;
        if (res.status() >= 400) {
            unexpectedErrorResponses.push(`${res.status()} ${urlPath}`);
        }
    });
    page.on("console", (msg) => {
        if (!strictErrorsArmed || msg.type() !== "error") return;
        if (revokedReleaseURL && msg.location().url === revokedReleaseURL && msg.text().includes("status of 403")) return;
        unexpectedConsoleErrors++;
    });

    await page.goto(`${VITE_URL}/sign-in`);
    await page.getByPlaceholder("Email", { exact: true }).fill(instructorEmail);
    await page.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
    const [signedIn] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === "/api/auth/sign-in" && r.request().method() === "POST"),
        page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
    assert.equal(signedIn.status(), 200);
    await page.waitForURL(`${VITE_URL}/`);

    // Navigate to /instructor and /account under strict zero console/page error monitoring.
    strictErrorsArmed = true;
    const classURL = `${VITE_URL}/instructor/my-classes?session=${sessionId}`;
    await page.goto(classURL);

    // A linked session still needs a roster on this device. The deep-link
    // upload targets this session and may only match the instructor's class.
    const csv = [
        "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone",
        "QA101,Swimmer 1,Saturday,10:00 AM - 10:30 AM,From 2040-01-01 to 2040-03-31,QA Aquatic Centre,AuthRosterFixture One,555-0138",
        "QA102,Swimmer 2,Saturday,10:00 AM - 10:30 AM,From 2040-01-01 to 2040-03-31,QA Aquatic Centre,AuthRosterFixture Two,555-0139",
    ].join("\n");
    const matchPath = `/api/sessions/${sessionId}/enrolments/match`;
    const rosterRequests = [];
    let privateDataSent = false;
    page.on("request", req => {
        const path = new URL(req.url()).pathname;
        if (!path.startsWith("/api/")) return;
        const sent = `${req.url()} ${req.postData() ?? ""}`.toLowerCase();
        if (/authrosterfixture|\b555-?013[89]\b|private-auth-fixture\.csv/.test(sent)) privateDataSent = true;
        if (/\/(enrolments|result-rosters?|csv-schedule|csv-lessons|roster-hashes)(?:\/|$)/.test(path)) {
            rosterRequests.push(path);
        }
    });
    const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: "Upload CSV", exact: true }).click(),
    ]);
    const [matched] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === matchPath && r.request().method() === "POST"),
        chooser.setFiles({ name: "private-auth-fixture.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }),
    ]);
    assert.equal(matched.status(), 200);
    const match = await matched.json();
    assert.equal(match.classes.length, 1);
    const classId = psql(`select id from public.classes where session_id = '${sessionId}' and code = 'QA101';`);
    assert.equal(match.classes[0].class_id, classId);
    assert.equal(match.classes[0].revision, null);
    assert.deepEqual(match.classes[0].enrolment_ids, [null]);
    await page.getByText("QA101", { exact: true }).waitFor();
    assert.equal(await page.getByText("QA102", { exact: true }).count(), 0);
    assert.equal(page.url(), classURL);
    psql(`${asSupervisor}
        select public.unlink_session_instructor('${sessionId}', '${linked}');
        commit;
    `);
    assert.equal(visibleCodes(), "");
    assert.deepEqual(await readClasses(instructorClient), []);
    // Restoring the local roster must now fail for precisely this class.
    revokedReleaseURL = `${VITE_URL}/api/workspace-keys/${classId}/release`;
    const [afterUnlink, denied] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === "/api/instructor/sessions" && r.request().method() === "GET"),
        page.waitForResponse(r => r.url() === revokedReleaseURL && r.request().method() === "POST"),
        page.reload(),
    ]);
    assert.deepEqual(denied.request().postDataJSON(), { kind: "roster" });
    assert.equal(denied.status(), 403);
    assert.equal(afterUnlink.status(), 200);
    assert.deepEqual((await afterUnlink.json()).sessions, []);
    const chooseSession = page.getByRole("link", { name: "Choose a session", exact: true });
    await chooseSession.waitFor();
    assert.equal(await chooseSession.getAttribute("href"), "/");
    assert.equal(await page.getByText("QA101", { exact: true }).count(), 0);
    revokedReleaseURL = undefined;

    await page.goto(`${VITE_URL}/account`);
    await page.getByRole("heading", { name: "Account", exact: true, level: 2 }).waitFor();
    await page.getByPlaceholder("First name", { exact: true }).fill("Jordan");
    await page.getByPlaceholder("Last name", { exact: true }).fill("Swimmer");
    const newLocation = "QA West Pool";
    await page.getByPlaceholder("Default work location", { exact: true }).fill(newLocation);

    const [putResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/profile") && r.request().method() === "PUT"),
        page.getByRole("button", { name: "Save Profile", exact: true }).click(),
    ]);
    assert.equal(putResp.status(), 200);
    await page.getByText("Profile updated.", { exact: true }).waitFor();

    const [reloadAccountResp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/account") && r.request().method() === "GET"),
        page.reload(),
    ]);
    assert.equal(reloadAccountResp.status(), 200);
    const reloadedData = await reloadAccountResp.json();
    assert.equal(reloadedData.profile.first_name, "Jordan");
    assert.equal(reloadedData.profile.last_name, "Swimmer");
    assert.equal(reloadedData.profile.preferred_location, newLocation);
    assert.equal(await page.getByPlaceholder("First name", { exact: true }).inputValue(), "Jordan");
    assert.equal(await page.getByPlaceholder("Last name", { exact: true }).inputValue(), "Swimmer");
    assert.equal(await page.getByPlaceholder("Default work location", { exact: true }).inputValue(), newLocation);
    assert.equal(
        psql(`select preferred_location from public.profiles where id = '${instructorId}';`),
        newLocation,
    );

    assert.equal(privateDataSent, false, "private roster details sent in plaintext");
    assert.equal(deniedReleases, 1);
    assert.deepEqual(rosterRequests, [matchPath], "instructor imports must only match existing registrations");
    assert.equal(pageErrors, 0, "unexpected page errors");
    assert.deepEqual(
        unexpectedErrorResponses,
        [],
        `unexpected error HTTP responses: ${unexpectedErrorResponses.join("; ")}`,
    );
    assert.equal(unexpectedConsoleErrors, 0, "unexpected console errors");

    summary.browserCheck = {
        signedInViaUi: true,
        instructorMatchOnly: true,
        unlinkedRosterDenied: true,
        linkedClassRendered: true,
        unlinkRemovedAccess: true,
        preferredLocationPersisted: newLocation,
        unexpectedConsoleErrors,
        unexpectedErrorResponses: unexpectedErrorResponses.length,
        pageErrors,
    };
    await context.close();
} finally {
    await browser.close();
}

// Revocation by appointing programmer while responsible succeeds
const revokeRes = await progClient.request(`/api/appointments/supervisors/${designationId}/revoke`, {
    method: "POST",
    body: { reason: "ended" },
});
assert.equal(revokeRes.status, 204, `revoke designation failed: ${revokeRes.raw}`);

const supAfterRevoke = await supClient.request("/api/account");
assert.equal(supAfterRevoke.status, 200);
assert.deepEqual(supAfterRevoke.json.capabilities.designations, []);
summary.appointmentMatrix.revokedByAppointingProgrammer = revokeRes.status;

// 6. Negative control: tampered decksupervisor_session cookie rejected with 401 and clears cookies
assert.equal((await instructorClient.request("/api/account")).status, 200);
const validCookies = instructorClient.cookieHeader();
const sessionVal = instructorClient.jar.get("decksupervisor_session");
assert.ok(sessionVal && sessionVal.includes("."), "expected signed session envelope cookie");
// Alter a full base64 digit. Changing only trailing padding bits may decode identically.
const offset = sessionVal.lastIndexOf(".") + 1;
assert.ok(offset < sessionVal.length);
const tamperedSessionVal = sessionVal.slice(0, offset) + (sessionVal[offset] === "A" ? "B" : "A") + sessionVal.slice(offset + 1);
const tamperedCookieHeader = validCookies.replace(sessionVal, tamperedSessionVal);

const tamperedRes = await makeCookieClient(VITE_URL).request("/api/account", {
    method: "GET",
    overrideCookies: tamperedCookieHeader,
});
assert.equal(tamperedRes.status, 401, `expected 401 for tampered session cookie, got ${tamperedRes.status}`);
const clearedNames = tamperedRes.setCookies
    .filter((c) => c.toLowerCase().includes("max-age=0") || c.includes("=;") || c.toLowerCase().includes("expires=thu, 01 jan 1970"))
    .map((c) => c.split("=", 1)[0]);
for (const cookieName of ["decksupervisor_access_token", "decksupervisor_refresh_token", "decksupervisor_session"]) {
    assert.ok(clearedNames.includes(cookieName), `expected ${cookieName} to be cleared on tampered session`);
}

summary.negativeControl = { tamperedSessionStatus: tamperedRes.status, clearedCookies: clearedNames };
console.log(JSON.stringify(summary, null, 2));

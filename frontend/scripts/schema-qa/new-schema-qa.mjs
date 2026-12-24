// Shared helpers for synthetic browser journeys under scripts/schema-qa.sh.
import assert from "node:assert/strict";
import { PASSWORD } from "./fixture.mjs";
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

export const VITE_URL = process.env.QA_VITE_URL || "http://127.0.0.1:18085";
const PG_HOST = process.env.QA_PG_HOST;
const PG_PORT = process.env.QA_PG_PORT || "55444";
const PG_USER = process.env.QA_PG_USER || "postgres";
const PG_DB = process.env.QA_PG_DB || "swimtest_qa";

assert.ok(PG_HOST && process.env.QA_ROOT === PG_HOST &&
    path.dirname(PG_HOST) === path.resolve(process.env.TMPDIR || "/tmp") &&
    /^cob-schema-qa\.[a-zA-Z0-9]{6}$/.test(path.basename(PG_HOST)),
    "Run this journey using the disposable scripts/schema-qa.sh stack");

export const SWIMMING_PROGRAM_ID = "00000000-0000-0000-0000-000000005001";
export const CAMPS_PROGRAM_ID = "00000000-0000-0000-0000-000000005002";
export const CEDAR_CENTRE_ID = "00000000-0000-0000-0000-000000006001";

export function psql(sql) {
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

export async function signUp(email, first, last) {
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

export async function signInViaUi(browser, email) {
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

export async function setupStaffAndRole(admin, staffRef, displayName, employmentStatus, accountId, programId, centreId = CEDAR_CENTRE_ID) {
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
            body: { staff_role_id: rRes.json.staffRole.id, centre_id: centreId },
        });
        assert.equal(scRes.status, 200, scRes.raw);
        return { staffId, roleId: rRes.json.staffRole.id, scopeId: scRes.json.scope.id };
    }
    return { staffId };
}

export function launchBrowser() {
    return chromium.launch({ executablePath: "/usr/bin/chromium", headless: true });
}

export async function api(account, reqPath, options, expected = 200) {
    const result = await account.client.request(reqPath, options);
    assert.equal(result.status, expected, `${options?.method ?? "GET"} ${reqPath}: ${result.raw}`);
    return result.json;
}

export async function browserWrite(page, method, path, click, expected = 200) {
    const [result] = await Promise.all([
        page.waitForResponse((res) => new URL(res.url()).pathname === path && res.request().method() === method),
        click(),
    ]);
    if (result.status() !== expected) {
        assert.equal(result.status(), expected, `${method} ${path}: ${await result.text()}`);
    }
    return expected === 204 ? null : result.json();
}

export function queryAs(account, sql) {
    return psql(`
        begin;
        set local role authenticated;
        set local request.jwt.claims = '{"sub":"${account.id}","role":"authenticated"}';
        ${sql};
        commit;
    `);
}

export async function seedSwimmingStaff(batch, secondCentre = null) {
    if (process.env.QA_REUSE_STAFF_BATCH) {
        const login = async (role) => {
            const client = makeCookieClient(VITE_URL);
            const email = `${process.env.QA_REUSE_STAFF_BATCH}-${role}@example.test`;
            const result = await client.request("/api/auth/sign-in", { method: "POST", body: { email, password: PASSWORD } });
            assert.equal(result.status, 200, result.raw);
            const account = await client.request("/api/account");
            assert.equal(account.status, 200, account.raw);
            const id = account.json?.profile?.id;
            assert.ok(id);
            return { client, email, id };
        };
        const [admin, programmer, supervisor, instructor] = await Promise.all(
            ["admin", "programmer", "supervisor", "instructor"].map(login),
        );
        if (secondCentre) {
            psql(`insert into public.centres (id, name) values ('${secondCentre}', 'Maple Pool');`);
            const mapleProgrammer = await signUp(`${batch}-maple-programmer@example.test`, "Morgan", "Programmer");
            await setupStaffAndRole(admin, `${batch.toUpperCase()}-MAPLE`, "Morgan Programmer", "full_time", mapleProgrammer.id, SWIMMING_PROGRAM_ID, secondCentre);
            return { admin, programmer, supervisor, instructor, mapleProgrammer };
        }
        return { admin, programmer, supervisor, instructor };
    }
    const admin = await signUp(`${batch}-admin@example.test`, "Ada", "Admin");
    const programmer = await signUp(`${batch}-programmer@example.test`, "Pat", "Programmer");
    const supervisor = await signUp(`${batch}-supervisor@example.test`, "Sam", "Supervisor");
    const instructor = await signUp(`${batch}-instructor@example.test`, "Jordan", "Instructor");
    psql(`
        select public.provision_central_admin('${admin.id}', now() + interval '10 minutes', 'Synthetic QA admin');
        insert into public.centres (id, name) values ('${CEDAR_CENTRE_ID}', 'Cedar Pool') on conflict (id) do nothing;
    `);
    const prefix = batch.toUpperCase();
    const programmerStaff = await setupStaffAndRole(admin, `${prefix}-PROG`, "Pat Programmer", "full_time", programmer.id, SWIMMING_PROGRAM_ID);
    const supervisorStaff = await setupStaffAndRole(admin, `${prefix}-SUP`, "Sam Supervisor", "part_time", supervisor.id, null);
    const appointSupervisor = (scopeId) => api(programmer, "/api/appointments/supervisors", {
        method: "POST",
        body: { staff_id: supervisorStaff.staffId, program_id: SWIMMING_PROGRAM_ID, scope_id: scopeId, part_time_confirmed: true },
    });
    await appointSupervisor(programmerStaff.scopeId);

    if (secondCentre) {
        psql(`insert into public.centres (id, name) values ('${secondCentre}', 'Maple Pool');`);
        // Use a separate programmer in B3 so the Cedar builder also has an out-of-scope template to exclude.
        const mapleProgrammer = await signUp(`${batch}-maple-programmer@example.test`, "Morgan", "Programmer");
        await setupStaffAndRole(admin, `${prefix}-MAPLE`, "Morgan Programmer", "full_time", mapleProgrammer.id, SWIMMING_PROGRAM_ID, secondCentre);
        return { admin, programmer, programmerRoleId: programmerStaff.roleId, supervisor, instructor, mapleProgrammer };
    }
    return { admin, programmer, supervisor, instructor };
}

export async function createSwimmingSession(supervisor, options = {}) {
    const { session } = await api(supervisor, "/api/sessions", {
        method: "POST",
        body: {
            csv: true, program_id: SWIMMING_PROGRAM_ID, centre_id: CEDAR_CENTRE_ID,
            season: "Winter", year: 2040, weekday: 6,
            start_date: "2040-01-01", end_date: "2040-03-31", start_time: "09:00", end_time: "12:00",
            ...options,
        },
    });
    return session;
}

export async function linkSwimmingClasses(supervisor, session, instructor, classes) {
    const base = `/api/sessions/${session.id}`;
    const { instructors: [entry], revision } = await api(supervisor, `${base}/instructors`, {
        method: "PUT",
        body: { roster: [{ display_name: "Jordan", position: 1 }], expected_revision: session.revision },
    });
    await api(supervisor, `${base}/instructors/${entry.id}/link`, {
        method: "PUT", body: { account_id: instructor.id },
    });
    await api(supervisor, `${base}/classes`, {
        method: "PUT",
        body: { expected_revision: revision, classes: classes.map((row) => ({
            level: "Swimmer 1", ...row, session_instructor_id: entry.id,
        })) },
    });
}

// The session boundary uses the role and device roster selected from Home.
// Exercise the same path as a user so the fixture includes the private key,
// roster and actual lesson dates without injecting any browser storage.
export async function chooseFixtureSession(page, session, role, code, hours = "10:00 AM - 10:30 AM") {
    const card = new RegExp(`${session.season}.*${role}.*Cedar Pool.*(?:Open|Manage) session`, "i");
    await page.getByRole("button", { name: card }).click();
    if (role === "Oversight") {
        await page.waitForURL(url => url.pathname === "/manage-sessions" && url.searchParams.get("session") === session.id);
        return;
    }
    if (role === "Instructor") {
        await page.getByRole("button", { name: "Claim a shared roster" }).click();
        await page.waitForURL(url => url.pathname === "/instructor/my-classes" && url.searchParams.get("session") === session.id);
        return;
    }
    const upload = page.getByRole("button", { name: "Upload session CSV", exact: true });
    const ready = page.getByRole("link", { name: "Exit setup", exact: true })
        .or(page.getByRole("heading", { name: "Manage Sessions", exact: true })).first();
    await upload.or(ready).first().waitFor();
    if (await upload.isVisible()) {
        const csv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,Booked",
            `${code},Swimmer 1,Saturday,${hours},From ${session.start_date} to ${session.end_date},Cedar Pool,Synthetic Fixture,1`,
        ].join("\n");
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), upload.click()]);
        await chooser.setFiles({ name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    }
    await ready.waitFor();
}

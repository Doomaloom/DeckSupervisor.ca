// Baseline capture: request counts, storage writes, console output, error text and screenshots per route.
// Disposable local environment only. Run through the QA harness (it exports qa_root):
//   bash scripts/instructor-qa.sh node frontend/scripts/benchmarks/capture-baseline-metrics.mjs <outdir>
// Output: <outdir>/metrics.json and <outdir>/screens/*.png (keep <outdir> OUTSIDE the source tree).
// Exit codes: 0 success, 1 a page or sign-in failed, 2 harness not ready or misconfigured.
// Only key names, counts and redacted text are stored: never storage values, credentials or fixture personal fields.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const base = "http://127.0.0.1:18082";
const apiBase = "http://127.0.0.1:18080";
const out = resolve(process.argv[2] || "");
if (!process.argv[2]) {
    console.error("usage: capture-baseline-metrics.mjs <outdir>");
    process.exit(2);
}
// Frozen inventory: the 23 paths in frontend/src/app/__tests__/navigation/routes.characterization.test.tsx.
const routes = [
    "/forgot-password", "/reset-password", "/instructor", "/instructor/my-classes",
    "/instructor/activity-library", "/instructor/lesson-plans", "/instructor/attendance",
    "/instructor/print", "/sign-in", "/account", "/team", "/", "/manage-sessions",
    "/device-exports", "/results", "/print", "/rosters", "/schematic", "/report-cards",
    "/staff-notes", "/session-planning", "/requests", "/full-timer-tools",
];
const viewports = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };
const PASSWORD = "Synthetic-test-only-42!";
// Callers. Sign-in accounts of the harness are all part_time; the full-time caller is the
// supervisor fixture account promoted to full_time inside the disposable database.
const callers = [
    { id: "guest", email: null, promote: false },
    { id: "part-time", email: "supervisor@example.invalid", promote: false },
    { id: "full-time", email: "supervisor@example.invalid", promote: true },
    { id: "instructor", email: "instructor-a@example.invalid", promote: false },
    // Same accounts with a session selected through the UI first (desktop only: the empty-selection
    // pages above are the bulk of the matrix; these show the loaded-data state). No full-time variant: the
    // full-time home is a Team + Year + Season picker and the fixtures give it no selectable session.
    { id: "part-time+session", email: "supervisor@example.invalid", promote: false, select: "supervisor", desktopOnly: true },
    { id: "instructor+session", email: "instructor-a@example.invalid", promote: false, select: "instructor", desktopOnly: true },
];

class Fatal extends Error {
    constructor(message, code = 1) {
        super(message);
        this.code = code;
    }
}

// ---- readiness (necessary, never sufficient: every page is still loaded and checked) ----
async function ready() {
    const probe = async (url) => {
        try {
            const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
            return r.status;
        } catch {
            return 0;
        }
    };
    const a = await probe(base + "/sign-in");
    const b = await probe(apiBase + "/api/health");
    if (a !== 200 || b !== 200) {
        throw new Fatal(`harness not ready (frontend ${a}, api ${b})`, 2);
    }
    if (!process.env.qa_root) throw new Fatal("qa_root not set: run through scripts/instructor-qa.sh", 2);
}

function setAccountType(email, type) {
    execFileSync("psql", [
        "-X", "-h", process.env.qa_root, "-p", "55440", "-U", "postgres", "-d", "postgres",
        "-v", "ON_ERROR_STOP=1", "-q", "-c",
        `update profiles set account_type='${type}' where email='${email}'`,
    ], { stdio: "pipe" });
}

// ---- normalisation / redaction ----
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function normSegment(s) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return ":id";
    if (/^\d+$/.test(s)) return ":id";
    if (/^[0-9a-f]{16,}$/i.test(s)) return ":id";
    return s;
}
function normPath(p) {
    return p.split("/").map(normSegment).join("/");
}
function normKey(k) {
    return k.replace(UUID, ":id").replace(/\d{4}-\d{2}-\d{2}/g, ":date").replace(/\d{3,}/g, ":n");
}
function redact(t) {
    return String(t)
        .replace(/[^\s@]+@[^\s@]+\.[a-z]+/gi, "<email>")
        .replace(UUID, "<id>")
        .replace(/(token|key|password|authorization)[=: ]+\S+/gi, "$1=<redacted>")
        .replace(/\s+/g, " ")
        .slice(0, 200);
}
function bump(map, key, n = 1) {
    map[key] = (map[key] || 0) + n;
}
function sorted(o) {
    return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// Records every storage write / IndexedDB open made by the page (names only).
const initScript = () => {
    const w = { local: {}, session: {}, idb: {}, ops: { setItem: 0, removeItem: 0, clear: 0 } };
    window.__baselineWrites = w;
    const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
    const proto = Storage.prototype;
    const set = proto.setItem, rem = proto.removeItem, clr = proto.clear;
    proto.setItem = function (k, v) {
        inc(this === window.localStorage ? w.local : w.session, "set " + k); w.ops.setItem++;
        return set.call(this, k, v);
    };
    proto.removeItem = function (k) {
        inc(this === window.localStorage ? w.local : w.session, "remove " + k); w.ops.removeItem++;
        return rem.call(this, k);
    };
    proto.clear = function () {
        inc(this === window.localStorage ? w.local : w.session, "clear"); w.ops.clear++;
        return clr.call(this);
    };
    const open = IDBFactory.prototype.open, del = IDBFactory.prototype.deleteDatabase;
    IDBFactory.prototype.open = function (name, ...a) { inc(w.idb, "open " + name); return open.call(this, name, ...a); };
    IDBFactory.prototype.deleteDatabase = function (name, ...a) { inc(w.idb, "delete " + name); return del.call(this, name, ...a); };
};

const errorText = () => {
    const sel = '[role="alert"], [role="status"], [class*="text-red"], [class*="error"], [class*="empty"]';
    const found = [];
    for (const el of document.querySelectorAll(sel)) {
        const t = (el.innerText || "").trim();
        if (t && el.offsetParent !== null) found.push(t);
    }
    const body = (document.querySelector("main") || document.body).innerText || "";
    for (const line of body.split("\n")) {
        const l = line.trim();
        if (l.length > 3 && l.length < 160 &&
            /(error|failed|unable|couldn.t|could not|no [a-z ]+ (found|yet|available)|nothing|not available|forbidden|denied|unauthori[sz]ed|select a session|choose a session|sign in to|invalid|expired|missing)/i.test(l)) {
            found.push(l);
        }
    }
    return [...new Set(found)].slice(0, 6);
};

async function capturePage(context, caller, vpName, route, screens) {
    const page = await context.newPage();
    const api = {};
    const other = {};
    const hosts = {};
    const consoleMsgs = {};
    const pending = new Map();
    page.on("request", (req) => {
        const u = new URL(req.url());
        if (u.origin === base && u.pathname.startsWith("/api/")) {
            const keys = [...new Set([...u.searchParams.keys()])].sort();
            const tpl = `${req.method()} ${normPath(u.pathname)}${keys.length ? "?" + keys.join("&") : ""}`;
            pending.set(req, tpl);
        } else if (u.origin === base) {
            bump(other, req.resourceType());
        } else {
            bump(other, req.resourceType());
            bump(hosts, u.protocol === "data:" || u.protocol === "blob:" ? u.protocol : u.host);
        }
    });
    page.on("requestfinished", async (req) => {
        const tpl = pending.get(req);
        if (!tpl) return;
        const res = await req.response().catch(() => null);
        bump(api, `${tpl} -> ${res ? res.status() : "no-response"}`);
        pending.delete(req);
    });
    page.on("requestfailed", (req) => {
        const tpl = pending.get(req);
        if (!tpl) return;
        bump(api, `${tpl} -> failed`);
        pending.delete(req);
    });
    page.on("console", (m) => {
        if (m.type() === "error" || m.type() === "warning") bump(consoleMsgs, `${m.type()}: ${redact(m.text())}`);
    });
    page.on("pageerror", (e) => bump(consoleMsgs, `pageerror: ${redact(e.message)}`));

    const label = `${caller}/${vpName}${route}`;
    let response;
    try {
        response = await page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 30000 });
    } catch (e) {
        throw new Fatal(`cannot load ${label}: ${redact(e.message)}`);
    }
    if (!response || response.status() >= 400) throw new Fatal(`bad document status for ${label}: ${response && response.status()}`);
    let idle = true;
    try {
        await page.waitForLoadState("networkidle", { timeout: 20000 });
    } catch {
        idle = false;
    }
    await page.waitForTimeout(800);
    try {
        await page.waitForLoadState("networkidle", { timeout: 5000 });
    } catch {
        idle = false;
    }
    const rootChildren = await page.evaluate(() => document.getElementById("root")?.childElementCount ?? -1);
    if (rootChildren < 1) throw new Fatal(`app did not render for ${label} (empty #root)`);
    // requestfinished handlers are async: let them settle before reading the maps.
    await page.waitForTimeout(150);
    const writes = await page.evaluate(() => window.__baselineWrites);
    const present = await page.evaluate(() => ({
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
    }));
    const finalPath = normPath(new URL(page.url()).pathname);
    const heading = redact(await page.evaluate(() => (document.querySelector("h1, h2")?.textContent || "")));
    const errors = (await page.evaluate(errorText)).map(redact);
    const file = `${caller}-${vpName}-${route === "/" ? "root" : route.slice(1).replace(/\//g, "_")}.png`;
    await page.screenshot({ path: resolve(screens, file), fullPage: true });
    const unfinished = pending.size;
    await page.close();

    const norm = (o) => {
        const r = {};
        for (const [k, v] of Object.entries(o)) bump(r, normKey(k), v);
        return sorted(r);
    };
    const apiTotal = Object.values(api).reduce((a, b) => a + b, 0);
    const otherTotal = Object.values(other).reduce((a, b) => a + b, 0);
    return {
        route,
        finalPath,
        networkIdle: idle,
        heading,
        api: sorted(api),
        apiTotal,
        unfinishedApiRequests: unfinished,
        other: sorted(other),
        otherTotal,
        externalHosts: sorted(hosts),
        console: sorted(consoleMsgs),
        consoleCount: Object.values(consoleMsgs).reduce((a, b) => a + b, 0),
        storageWrites: {
            localStorage: norm(writes.local),
            sessionStorage: norm(writes.session),
            indexedDB: norm(writes.idb),
        },
        storagePresent: {
            localStorage: [...new Set(present.local.map(normKey))].sort(),
            sessionStorage: [...new Set(present.session.map(normKey))].sort(),
        },
        errorOrEmptyText: errors,
        screenshot: file,
    };
}

async function signIn(context, email, vpName) {
    const page = await context.newPage();
    const requests = {};
    page.on("request", (req) => {
        const u = new URL(req.url());
        if (u.origin === base && u.pathname.startsWith("/api/")) bump(requests, `${req.method()} ${normPath(u.pathname)}`);
    });
    await page.goto(base + "/sign-in", { waitUntil: "domcontentloaded" });
    await page.getByPlaceholder("Email", { exact: true }).fill(email);
    await page.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    try {
        await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"), { timeout: 20000 });
        await page.waitForLoadState("networkidle", { timeout: 20000 });
    } catch (e) {
        throw new Fatal(`sign-in failed (${vpName}): ${redact(e.message)}`);
    }
    const w = await page.evaluate(() => window.__baselineWrites);
    const cookies = (await context.cookies()).map((c) => ({ name: c.name, httpOnly: c.httpOnly, sameSite: c.sameSite, secure: c.secure }));
    await page.close();
    const norm = (o) => {
        const r = {};
        for (const [k, v] of Object.entries(o)) bump(r, normKey(k), v);
        return sorted(r);
    };
    return {
        apiRequests: sorted(requests),
        cookies,
        storageWrites: { localStorage: norm(w.local), sessionStorage: norm(w.session), indexedDB: norm(w.idb) },
    };
}

// Selects a session through the UI and returns the browser storage to replay in fresh tabs
// (kept in memory only; values are never written to the output).
async function selectSession(context, kind) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
        const page = await context.newPage();
        try {
            if (kind === "supervisor") {
                await page.goto(base + "/", { waitUntil: "domcontentloaded" });
                await page.waitForLoadState("networkidle", { timeout: 20000 });
                await page.getByRole("button", { name: "Select Existing Session", exact: true }).click({ timeout: 20000 });
                await page.getByRole("button").filter({ hasText: "Synthetic Pool A" }).first().click({ timeout: 20000 });
            } else {
                await page.goto(base + "/instructor", { waitUntil: "domcontentloaded" });
                await page.getByRole("button", { name: /Fall 2026/ }).first().click({ timeout: 20000 });
            }
            await page.waitForLoadState("networkidle", { timeout: 20000 });
            await page.waitForTimeout(800);
            const snapshot = await page.evaluate(() => ({ session: { ...sessionStorage } }));
            snapshot.attempts = attempt;
            return snapshot;
        } catch (e) {
            lastError = e;
        } finally {
            await page.close();
        }
    }
    throw new Fatal(`session selection failed after 3 attempts (${kind}): ${redact(lastError.message)}`);
}
const restoreInit = (snapshot) => {
    // Runs before the instrumentation, with the native Storage methods.
    for (const [k, v] of Object.entries(snapshot.session)) sessionStorage.setItem(k, v);
};

const result = { schema: 1, base: "http://127.0.0.1:18082 (Vite dev server -> Go API 18080 -> fake provider 18081)", viewports, callers: {}, notes: [] };
let browser;
let code = 0;
try {
    await ready();
    await mkdir(resolve(out, "screens"), { recursive: true });
    browser = await chromium.launch({ executablePath: "/usr/bin/chromium", headless: true });
    for (const caller of callers) {
        if (caller.email) setAccountType(caller.email, caller.promote ? "full_time" : "part_time");
        result.callers[caller.id] = { account: caller.email ? "fixture account (synthetic)" : "signed out", accountType: caller.email ? (caller.promote ? "full_time (promoted in disposable DB)" : "part_time") : null, viewports: {} };
        for (const [vpName, viewport] of Object.entries(viewports)) {
            if (caller.desktopOnly && vpName !== "desktop") continue;
            let context = await browser.newContext({ viewport });
            await context.addInitScript(initScript);
            const entry = { signIn: null, routes: {} };
            if (caller.email) entry.signIn = await signIn(context, caller.email, vpName);
            if (caller.select) {
                const snapshot = await selectSession(context, caller.select);
                entry.selectedSession = Object.keys(snapshot.session).map(normKey).sort();
                entry.selectionAttempts = snapshot.attempts;
                const state = await context.storageState();
                await context.close();
                context = await browser.newContext({ viewport, storageState: state });
                await context.addInitScript(restoreInit, snapshot);
                await context.addInitScript(initScript);
            }
            for (const route of routes) {
                entry.routes[route] = await capturePage(context, caller.id, vpName, route, resolve(out, "screens"));
            }
            entry.totals = {
                apiRequests: Object.values(entry.routes).reduce((a, r) => a + r.apiTotal, 0),
                otherRequests: Object.values(entry.routes).reduce((a, r) => a + r.otherTotal, 0),
                consoleMessages: Object.values(entry.routes).reduce((a, r) => a + r.consoleCount, 0),
            };
            result.callers[caller.id].viewports[vpName] = entry;
            await context.close();
            console.log(`captured ${caller.id}/${vpName}: ${routes.length} routes, ${entry.totals.apiRequests} API requests`);
        }
        if (caller.promote) setAccountType(caller.email, "part_time");
    }
    await writeFile(resolve(out, "metrics.json"), JSON.stringify(result, null, 1));
    console.log(`wrote ${resolve(out, "metrics.json")}`);
} catch (e) {
    code = e instanceof Fatal ? e.code : 1;
    console.error(`FAILED: ${e instanceof Fatal ? e.message : redact(e && e.stack || e)}`);
} finally {
    if (browser) await browser.close().catch(() => {});
}
process.exit(code);

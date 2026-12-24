// Run after npm run build. The local preview server uses synthetic accounts and data.
// The page count check exercises Chromium pagination, not just the number of DOM nodes.
import assert from "node:assert/strict";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { preview } from "vite";
import { chromium } from "playwright-core";

const dist = process.env.DS_TEST_DIST || path.resolve(import.meta.dirname, "../../dist");
const id = (n) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0"),
  programId = "00000000-0000-0000-0000-000000005001";
const user = { id: id(1), email: "alex@example.invalid" },
  profile = { ...user, first_name: "Alex", last_name: "Morgan", account_type: "part_time" };
const capabilities = {
  accountId: user.id,
  emailConfirmed: true,
  staffLinked: true,
  roles: [{ role: "instructor", programId: null, scopes: [] }],
  designations: [{ programId }],
};
const session = {
  id: id(2),
  program_id: programId,
  centre_id: id(3),
  centre_name: "Lakeside Pool",
  season: "Fall",
  year: 2083,
  weekday: 6,
  start_date: "2083-09-11",
  end_date: "2083-11-13",
  start_time: "09:00:00",
  end_time: "10:00:00",
  team_id: null,
  access: "responsible",
  revision: 1,
};
const teaching = {
  ...session,
  id: id(5),
  centre_id: id(6),
  centre_name: "Cedar Pool",
  access: "linked",
  linked: true,
};
const old = {
  ...session,
  id: id(7),
  centre_id: id(77),
  centre_name: "Old Pool",
  year: 2024,
  end_date: "2024-11-09",
  start_date: "2024-09-07",
};
const instructors = [
  { id: id(8), display_name: "Jamie Wong", position: 0, active: true, account_id: null },
  { id: id(9), display_name: "Jordan Lee", position: 1, active: true, account_id: null },
];
const classes = [0, 1, 2, 3].map((i) => ({
  id: id(10 + i),
  session_id: session.id,
  code: String(3041 + i),
  level: ["Splash 1", "Splash 3", "Splash 2A", "Splash 5"][i],
  session_instructor_id: instructors[i % 2].id,
  start_time: i < 2 ? "09:00:00" : "09:30:00",
  end_time: i < 2 ? "09:30:00" : "10:00:00",
  active: true,
  pool_id: null,
}));
const assigned = classes
  .slice(0, 2)
  .map((c, i) => ({ ...c, id: id(100 + i), session_id: teaching.id, instructor: "Alex Morgan" }));
const updates = [
  { class_id: classes[0].id, code: classes[0].code, revision: "rev1", changed_at: "2083-09-11T12:00:00Z" },
];
const rows = [session, teaching, old],
  progress = { step: null, acceptedRevision: null, dayOneStatus: "pending" };
const csv = [
  "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeePhone,AttendeeStatus,Age",
  ...classes.flatMap((c, i) =>
    ["Alex", "Lily", "Eli"].map((n, j) =>
      [
        c.code,
        c.level,
        "Saturday",
        i < 2 ? "9:00 AM - 9:30 AM" : "9:30 AM - 10:00 AM",
        "From 2083-09-11 to 2083-11-13",
        "Lakeside Pool",
        n + " " + ["Stone", "Singh", "Brown", "Lee"][i],
        "416-555-010" + j,
        "Confirmed",
        "7",
      ].join(","),
    ),
  ),
].join("\n");
const layout = {
  session_id: session.id,
  revision: 1,
  data: {
    version: 1,
    assignments: instructors.map(({ id }, i) => ({
      lane: i,
      order: i,
      instructorId: id,
      classIds: classes.filter((c) => c.session_instructor_id === id).map((c) => c.id),
    })),
    spaces: [],
    cover: false,
  },
};
const sessions = [
  {
    ...teaching,
    location: teaching.centre_name,
    session_day: "Sa",
    session_season: "Fall",
    session_year: 2083,
    session_start_time24: "09:00",
    session_end_time24: "10:00",
    weeks: ["2083-09-11", "2083-09-18"],
  },
];
let setupRecord = layout;
let setupReads = 0;
const latency = Number(process.env.DS_TEST_LATENCY_MS || 0);
const rosterKeyBatches = [];
let sequence = 50;
const errors = [],
  unknown = new Set();
// Use a real loopback server for static resources. Intercepting popup font
// loads in Playwright can leave document.fonts.ready waiting indefinitely.
async function fixture(req, res) {
  const { pathname: u, searchParams } = new URL(req.url, "http://localhost");
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const body = Buffer.concat(chunks).toString();
  const data = body ? JSON.parse(body) : {};
  if (latency) await new Promise(resolve => setTimeout(resolve, latency));
  const json = (value) =>
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value));
  const identity = {
    user,
    session: {
      user,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: "bearer",
      expires_in: 3600,
    },
  };
  if (u === "/api/auth/session") return json(identity);
  const library = { sessions: rows, centres: rows.map((r) => ({ id: r.centre_id, name: r.centre_name })) };
  const account = {
    profile, capabilities, invites: [], memberships: [],
    ...(searchParams.get("include") === "home" ? { home: { ...library, assignments: sessions } } : {}),
  };
  if (u === "/api/account/bootstrap") return json({ ...identity, account });
  if (u === "/api/account") return json(account);
  if (u === "/api/sessions/mine")
    return json(searchParams.get("include") === "instructor" ? { ...library, assignments: sessions } : library);
  if (u === "/api/instructor/sessions")
    return json(searchParams.get("classesFor") === teaching.id ? { sessions, classes: assigned } : { sessions });
  if (u.startsWith("/api/instructor/sessions/") && u.endsWith("/classes"))
    return json({
      classes: assigned,
    });
  if (u.endsWith("/plans/read")) return json({ plans: [], rosters: [] });
  if (u.includes("/plans/")) return json({ plan: null });
  if (u === "/api/sessions/import-options")
    return json({
      sessions: rows.filter(r => !r.archived_at).map(r => ({
        ...r, classes: (r === teaching ? assigned : classes).map(({ id, code }) => ({ id, code })),
      })),
      centres: rows.map(r => ({ id: r.centre_id, name: r.centre_name })),
    });
  if (u.startsWith("/api/sessions/current/")) {
    const row = rows.find((r) => u.endsWith(r.id)) || session;
    const include = searchParams.get("include");
    const edits = { classes: [], enrolments: [] };
    return json({
      ...(include === "rosters" ? { edits, groups: [] } : {}),
      ...(include === "print" ? { edits, print: { progress, record: layout, pending_updates: updates.length } } : {}),
      session: row,
      access: { mode: row.access },
      classes: row === teaching ? assigned.map(cls => ({ ...cls, assigned: true })) : classes,
      instructors,
      pools: [],
    });
  }
  if (u.startsWith("/api/workspace-keys")) {
    const key = {
      key_ref: id(99),
      key: "ab".repeat(32),
      expires_at: new Date(Date.now() + 5400000).toISOString(),
    };
    if (u.endsWith("/rosters")) {
      rosterKeyBatches.push(data);
      return json({ keys: data.work_ids.map(work_id => ({ work_id, key })) });
    }
    return json(key);
  }
  if (u.includes("/enrolments"))
    return json({
      ...(data.commit ? { revisions: { [classes[0].id]: "rev1" } } : {}),
      ...(searchParams.get("include") === "setup" ? { setup: {
        detail: { session, access: { mode: session.access }, classes, instructors, pools: [] },
        record: setupRecord,
        progress,
      } } : {}),
      classes: data.classes.map(({ class_id, match_keys }) => ({
        class_id, revision: u.endsWith("/match") ? null : 1,
        enrolment_ids: match_keys.map(() => id(++sequence)),
      })),
    });
  if (u.endsWith("/setup") && searchParams.get("include") === "session") {
    setupReads++;
    return json({
      detail: { session, access: { mode: session.access }, classes, instructors, pools: [] },
      record: setupRecord,
      progress,
    });
  }
  if (u.endsWith("/setup")) return json(Object.assign(progress, data));
  if (u.endsWith("/print-updates")) return json({ updates });
  if (u.startsWith("/api/schematics/")) return json(layout);
  if (u === "/api/schematics") return json({ schematics: [layout] });
  if (u === "/api/roster-edits") return json({ classes: [], enrolments: [] });
  if (u === "/api/custom-rosters") return json({ groups: [] });
  if (u === "/api/teams/current" || u.endsWith("/custom-rosters")) return json({});
  unknown.add(u);
  return res.writeHead(404).end();
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium" });
let server;
try {
  server = await preview({
    configFile: false,
    build: { outDir: dist },
    preview: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "synthetic-sessions",
        configurePreviewServer({ middlewares }) {
          middlewares.use((req, res, next) => {
            if (!req.url?.startsWith("/api/")) return next();
            fixture(req, res).catch(next);
          });
        },
      },
    ],
  });
  const base = server.resolvedUrls.local[0];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 840 }, hasTouch: true });

  await ctx.addInitScript(() => {
    window.print = () => {
      document.documentElement.dataset.printReady = "yes";
    };
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const requests = [];
  const http = [];
  page.on("request", req => {
    const { pathname, search } = new URL(req.url());
    if (!pathname.startsWith("/api/")) return;
    requests.push(pathname);
    http.push(req.method() + " " + pathname + search);
    if (process.env.DS_TEST_TRACE) console.log(req.method(), pathname, search);
  });
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const lockControls = page.getByRole("button", { name: /lock workspace/i, includeHidden: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const checkWidth = async () =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  const startup = performance.now();
  await page.goto(base);
  await page.getByText("Lakeside Pool", { exact: true }).waitFor();
  await page.getByText("Cedar Pool", { exact: true }).waitFor();
  assert.deepEqual(http, ["GET /api/account/bootstrap?include=home"], "One request includes the browser session, account and both session lists");
  if (latency) console.log("Cold navigation to Home (ms)", Math.round(performance.now() - startup));
  assert.equal(await lockControls.count(), 0);
  const theme = page.locator("aside").getByRole("button", { name: "Night swim", exact: true });
  assert.equal(await button("Help with this page").count(), 0);
  assert.equal(await page.getByRole("main").getByRole("button", { name: "Night swim" }).count(), 0);
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    if (width < 768) await button("Open menu").tap();
    await theme.waitFor();
    assert.equal(await theme.getByText("Night swim", { exact: false }).isVisible(), width < 768);
    assert.equal(await link("DeckSupervisor.ca").count(), 1);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await theme.evaluate((el) => el.parentElement.scrollWidth <= el.parentElement.clientWidth));
    await theme.press("Enter");
    assert.equal(await page.locator("html").getAttribute("data-scheme"), width === 768 ? "night" : "pool");
    if (width < 768) await button("Close menu").tap();
  }
  await page.setViewportSize({ width: 1366, height: 840 });
  const shortcuts = /^(Manage Sessions|New Session|Staff Management|My Account)$/;
  assert.equal(await page.getByRole("main").getByRole("link", { name: shortcuts }).count(), 0);
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  assert.equal(await navigation.getByRole("link", { name: "New Session", exact: true }).getAttribute("href"), "/manage-sessions?new=1");
  await link("View past sessions").click();
  await page.getByText("Old Pool", { exact: true }).waitFor();
  await link("View active sessions").click();
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "lakeside.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  const loadSession = page.getByRole("button", { name: /Load existing session/i });
  await loadSession.waitFor();
  assert.equal(await page.getByRole("dialog").locator("select").count(), 0);
  const loadStart = performance.now();
  const beforeLoad = requests.length;
  await loadSession.click();
  await page.getByText("Revision 1", { exact: true }).waitFor();
  assert.equal(await page.locator("input[type=password]").count(), 0);
  assert.deepEqual(requests.filter(path => path.startsWith("/api/account")), ["/api/account/bootstrap"], "Share the initial account verification");
  assert.equal(setupReads, 0, "Use the setup snapshot from successful registration");
  assert.deepEqual(http.slice(beforeLoad, beforeLoad + 3), [
    "GET /api/sessions/current/" + session.id,
    "POST /api/sessions/" + session.id + "/enrolments?include=setup",
    "POST /api/workspace-keys",
  ], "After inspection, load with one fresh check, registration with setup and the local key");
  assert.deepEqual(http.slice(beforeLoad + 3).sort(), [
    "GET /api/sessions/current/" + session.id,
    "GET /api/sessions/mine",
    "GET /api/teams/current",
  ], "Manage Session reads the selected session, library and team choices once");
  if (latency) console.log("Load existing CSV to Manage Session (ms)", Math.round(performance.now() - loadStart));
  await link("Home").click();
  setupRecord = null;
  const lakeside = page.getByText("Lakeside Pool", { exact: true });
  await lakeside.waitFor();
  assert.equal(requests.filter(path => path === "/api/sessions/mine").length, 2, "Refresh both Home feeds in one read");
  assert.equal(requests.includes("/api/instructor/sessions"), false);
  const beforeResume = requests.length;
  const resumeStart = performance.now();
  await lakeside.click();
  await page.getByRole("heading", { name: "Build the schematic" }).waitFor();
  assert.deepEqual(requests.slice(beforeResume), ["/api/sessions/" + session.id + "/setup"]);
  assert.equal(setupReads, 1, "Opening incomplete setup should reuse the initial load");
  if (latency) console.log("Open unfinished session to setup (ms)", Math.round(performance.now() - resumeStart));
  setupRecord = layout;
  await link("Exit setup").click();
  await link("Switch session on Home").waitFor();
  assert.equal(setupReads, 2, "Manual exit should reflect the latest saved layout");
  const beforePrint = requests.length;
  await link("Print").click();
  const counter = page.getByText(/^Page \d+ of \d+$/);
  for (const [section, start] of [
    ["Masterlist", 2],
    ["Instructor sheets", 3],
    ["Schematic", 1],
  ]) {
    await button("Preview " + section + " in Day 1 pack").click();
    await page.getByText("Page " + start + " of 10", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
  }
  const currentPath = "/api/sessions/current/" + session.id;
  assert.deepEqual(http.slice(beforePrint), ["GET " + currentPath + "?include=print"], "One read opens Print and previews all documents");
  for (const covers of [false, true]) {
    await button("Open Day 1 pack").click();
    await counter.waitFor();
    if (covers) await page.getByText("Schematic Cover Page", { exact: true }).click();
    const total = covers ? 16 : 10;
    await page.getByText("Page 1 of " + total, { exact: true }).waitFor();
    const jobs = page.getByLabel("Print jobs");
    assert.equal(await jobs.inputValue(), "one");
    await jobs.selectOption("three");
    assert.equal(await counter.innerText(), "Page 1 of " + total);
    await jobs.selectOption("one");
    const awaitingPrint = page.waitForEvent("popup");
    await button("Print").click();
    const popup = await awaitingPrint;
    // The popup starts blank while the application renders the printable pages.
    await popup.locator(".print-page").first().waitFor({ state: "attached" });
    await popup.waitForSelector("html[data-print-ready=yes]", { timeout: 30000 });
    // Snapshot after print layout. The actual popup closes itself on
    // afterprint, which would race the DevTools printToPDF response.
    const markup = await popup.evaluate(() => {
      window.dispatchEvent(new Event("beforeprint"));
      return document.documentElement.outerHTML;
    });
    const capture = await ctx.newPage();
    // Serve the print snapshot at the same origin so fonts and images resolve.
    // Opening Home here would unlock the account again for each PDF capture.
    await capture.route(base, route => route.fulfill({
      contentType: "text/html",
      body: "<!doctype html>" + markup,
    }));
    await capture.goto(base);
    await capture.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.querySelectorAll(".pack-pdf")].map((image) => image.decode()));
    });
    const pdf = await PDFDocument.load(await capture.pdf({ preferCSSPageSize: true, printBackground: true }));
    await capture.close();
    assert.equal(pdf.getPageCount(), total, "Combined print pagination must agree with the pack preview");
    await popup.close();
    await page.keyboard.press("Escape");
    await button("Mark printed").waitFor();
    assert.equal(progress.dayOneStatus, "pending");
  }
  // Completing Day 1 and cancelling a reprint must leave the revision queued.
  await button("Mark printed").click();
  await page.getByText("Marked printed", { exact: true }).waitFor();
  const printReads = () => requests.slice(beforePrint);
  assert.deepEqual(http.slice(beforePrint), [
    "GET " + currentPath + "?include=print",
    "PATCH /api/sessions/" + session.id + "/setup",
  ], "Only the Day 1 status change needs the server");
  await button("Review changes").click();
  const reprint = page.waitForEvent("popup");
  await button("Print class 3041").click();
  const sheet = await reprint;
  await sheet.bringToFront();
  await button("Keep queued").click();
  await sheet.close();
  assert.equal(progress.dayOneStatus, "printed");
  await button("Print class 3041").waitFor();
  await page.keyboard.press("Escape");
  await button("Review changes").waitFor();
  await button("Night swim").click();
  assert.equal(printReads().filter(path => path.startsWith("/api/schematics/")).length, 0, "Reuse layout while printing");
  assert.equal(printReads().filter(path => path.endsWith("/print-updates")).length, 3, "Refresh queue on review, reprint and return");
  const beforeRosters = requests.length;
  await link("Rosters").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("searchbox", { name: "Search rosters" }).fill("Wong Stone");
  await page.getByText("Alex Stone", { exact: true }).waitFor();
  assert.equal(await lockControls.count(), 0);
  await checkWidth();
  await page.getByRole("searchbox", { name: "Search rosters" }).clear();
  const filters = page.getByRole("dialog", { name: "Filter and sort" });
  for (const action of ["Apply", "Reset", "Cancel"]) {
    await page.getByRole("button", { name: /^Filters/ }).tap();
    await filters.getByLabel("Swimmer level").selectOption({ label: "Splash 1" });
    await filters.getByRole("button", { name: action }).tap();
    await filters.waitFor({ state: "hidden" });
    await page.getByText("Alex Stone", { exact: true }).tap();
  }
  for (const [width, height] of [
    [320, 640],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await checkWidth();
  }
  assert.deepEqual(http.slice(beforeRosters), ["GET " + currentPath + "?include=rosters"], "One read opens Rosters with edits and custom groups");
  assert.equal(requests.filter(path => path === "/api/teams/current").length, 1, "Only Manage Session loads team choices");
  // A session in the instructor role must ask for its own roster. Only
  // read-only matching is allowed even though this account also supervises.
  await page.setViewportSize({ width: 1366, height: 840 });
  await link("Home").click();
  await page.getByText("Cedar Pool", { exact: true }).click();
  await button("Upload session CSV").waitFor();
  const beforeTeaching = requests.length;
  const calls = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/") && request.method() !== "GET") calls.push(path);
  });
  const file = page.waitForEvent("filechooser");
  await button("Upload session CSV").click();
  await (
    await file
  ).setFiles({
    name: "cedar.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv.replaceAll("Lakeside Pool", "Cedar Pool")),
  });
  await page.waitForURL("**/instructor/my-classes?session=*");
  await link("Print").click();
  await page
    .getByText(/No saved lesson plan/)
    .first()
    .waitFor();
  assert.equal(await link("Rosters").count(), 0);
  assert.equal(await lockControls.count(), 0);
  assert.equal(await button("Open Day 1 pack").count(), 0);
  assert.deepEqual(
    calls.filter((p) => p.includes("/enrolments")).sort(),
    ["/api/sessions/" + teaching.id + "/enrolments/match"],
  );
  assert.deepEqual(
    calls.filter((p) => /\/(setup|csv-lessons|csv-schedule|result-rosters?|roster-hashes|classes|instructors)$/.test(p)),
    [],
  );
  const teachingCalls = requests.slice(beforeTeaching);
  assert.equal(teachingCalls.some(path => path.endsWith("/classes")), false, "Session responses include assigned classes");
  assert.deepEqual(teachingCalls.filter(path => path.includes("/plans/")), [
    "/api/instructor/sessions/" + teaching.id + "/plans/read",
  ]);
  assert.deepEqual(teachingCalls.filter(path => path.startsWith("/api/workspace-keys")), ["/api/workspace-keys/rosters"]);
  assert.deepEqual(rosterKeyBatches, [
    { account_id: user.id, work_ids: assigned.map(row => row.id), session_id: teaching.id },
  ]);
  const beforeReload = requests.length;
  await page.reload();
  await page.getByText(/No saved lesson plan/).first().waitFor();
  assert.deepEqual(http.slice(beforeReload).filter(path => /\/api\/(account|auth)/.test(path)), ["GET /api/account/bootstrap"], "Deep link needs one verification without Home");
  assert.deepEqual(requests.slice(beforeReload).filter(path => path.startsWith("/api/workspace-keys")), ["/api/workspace-keys/rosters"]);
  assert.equal(rosterKeyBatches[1]?.session_id, undefined);
  assert.deepEqual(rosterKeyBatches[1]?.work_ids.slice().sort(), [session.id, ...assigned.map(row => row.id)].sort());
  assert.deepEqual(errors, []);
  assert.deepEqual([...unknown], []);
  console.log(
    "PASS Home, local CSV, Day 1 pagination, print status, mobile roster filters and instructor-only import",
  );
} finally {
  await browser.close();
  await server?.close();
}

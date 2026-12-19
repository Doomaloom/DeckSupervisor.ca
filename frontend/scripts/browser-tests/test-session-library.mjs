// Run after npm run build. All HTTP requests are intercepted, including the synthetic account.
// The page count check exercises Chromium pagination, not just the number of DOM nodes.
import assert from "node:assert/strict";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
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
let sequence = 50;
const errors = [],
  unknown = new Set();
const base = "http://127.0.0.1:5149";
async function intercept(route) {
  const req = route.request(),
    url = new URL(req.url()),
    u = url.pathname,
    json = (data) => route.fulfill({ json: data });
  if (url.origin !== base) return route.abort();
  if (!u.startsWith("/api/")) {
    const asset = u.includes(".") ? u : "index.html";
    return route.fulfill({ path: path.join(dist, asset) }).catch(() => route.abort());
  }
  const data = req.postDataJSON?.() || {};
  if (u === "/api/auth/session" || u === "/api/auth/sign-in")
    return json({
      user,
      session: {
        user,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: "bearer",
        expires_in: 3600,
      },
    });
  if (u === "/api/account") return json({ profile, capabilities, invites: [], memberships: [] });
  if (u === "/api/sessions/mine")
    return json({ sessions: rows, centres: rows.map((r) => ({ id: r.centre_id, name: r.centre_name })) });
  if (u === "/api/instructor/sessions") return json({ sessions });
  if (u.startsWith("/api/instructor/sessions/") && u.endsWith("/classes"))
    return json({
      classes: assigned,
    });
  if (u.includes("/plans/")) return json({ plan: null });
  if (u === "/api/sessions/match") return json({ sessions: [{ ...session, instructors, classes }] });
  if (u.startsWith("/api/sessions/current/")) {
    const row = rows.find((r) => u.endsWith(r.id)) || session;
    return json({
      session: row,
      access: { mode: row.access },
      classes: row === teaching ? assigned : classes,
      instructors,
      pools: [],
    });
  }
  if (u.startsWith("/api/workspace-keys"))
    return json({
      key_ref: id(99),
      key: "ab".repeat(32),
      expires_at: new Date(Date.now() + 5400000).toISOString(),
    });
  if (u.endsWith("/result-roster")) return json({ revision: 1, enrolmentIds: data.enrolmentIds || [] });
  if (u.includes("/enrolments"))
    return json({
      review: [],
      enrolments: data.match_keys.map((k) => ({ match_key: k, enrolment_id: id(++sequence) })),
    });
  if (u.includes("roster-hashes")) return json({ revisions: {} });
  if (u.endsWith("/csv-lessons")) {
    return json({ ok: true });
  }
  if (u.endsWith("/setup")) return json(Object.assign(progress, data));
  if (u.endsWith("/print-updates")) return json({ updates: [] });
  if (u.startsWith("/api/schematics/")) return json(layout);
  if (u === "/api/schematics") return json({ schematics: [layout] });
  if (u === "/api/roster-edits") return json({ classes: [], enrolments: [] });
  if (u === "/api/custom-rosters") return json({ groups: [] });
  if (u === "/api/teams/current" || u.endsWith("/custom-rosters")) return json({});
  unknown.add(u);
  return route.fulfill({ status: 404, json: {} });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium" });
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 840 }, hasTouch: true });
  await ctx.route("**/*", intercept);
  await ctx.addInitScript(() => {
    window.print = () => {};
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const checkWidth = async () =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.goto(base);
  await page.getByText("Lakeside Pool", { exact: true }).waitFor();
  await page.getByText("Cedar Pool", { exact: true }).waitFor();
  await link("View past sessions").click();
  await page.getByText("Old Pool", { exact: true }).waitFor();
  await link("View active sessions").click();
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "lakeside.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: /Load existing session/i }).click();
  await page.locator("input[type=password]").last().fill("test-fixture");
  await page.getByText("Verify password").click();
  await link("Open print centre").click();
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
    await popup.waitForFunction(
      () =>
        [...document.querySelectorAll(".pack-pdf")].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      undefined,
      { polling: 100, timeout: 15000 },
    );
    await popup.bringToFront();
    const pdf = await PDFDocument.load(await popup.pdf({ preferCSSPageSize: true, printBackground: true }));
    assert.equal(pdf.getPageCount(), total, "Combined print pagination must agree with the pack preview");
    await popup.close();
    await page.keyboard.press("Escape");
    await button("Mark printed").waitFor();
    assert.equal(progress.dayOneStatus, "pending");
  }
  await button("Night swim").click();
  await link("Rosters").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("searchbox", { name: "Search rosters" }).fill("Wong Stone");
  await page.getByText("Alex Stone", { exact: true }).waitFor();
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
  // A session in the instructor role must ask for its own roster. Only
  // read-only matching is allowed even though this account also supervises.
  await page.setViewportSize({ width: 1366, height: 840 });
  await link("Home").click();
  await page.getByText("Cedar Pool", { exact: true }).click();
  await button("Upload session CSV").waitFor();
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
  assert.equal(await button("Open Day 1 pack").count(), 0);
  assert.deepEqual(
    calls.filter((p) => p.includes("/enrolments")).sort(),
    assigned.map((c) => "/api/classes/" + c.id + "/enrolments/match"),
  );
  assert.deepEqual(
    calls.filter((p) => /\/(setup|csv-lessons|result-roster|roster-hashes|classes|instructors)$/.test(p)),
    [],
  );
  assert.deepEqual(errors, []);
  assert.deepEqual([...unknown], []);
  console.log(
    "PASS Home, local CSV, Day 1 pagination, print status, mobile roster filters and instructor-only import",
  );
} finally {
  await browser.close();
}

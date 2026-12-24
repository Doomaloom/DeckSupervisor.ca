#!/usr/bin/env node
// Real route, loaded browser data, native browser downloads, and ID restore.
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { strict as assert } from "node:assert";
import { transform } from "esbuild";
import { chromium } from "playwright-core";
const root = resolve(import.meta.dirname, "../..");
const output = resolve(
    process.env.REC_TABLET_EXPORT_FIXTURES || `${root}/tmp/device-export-check`,
);
await mkdir(output, { recursive: true });
const fixtureJS = await transform(
    await readFile(
        resolve(root, "src/test/deviceExportFixtures.ts"),
        "utf8",
    ),
    { loader: "ts", format: "esm" },
);
const fixtures = await import(
    `data:text/javascript;base64,${
        Buffer.from(fixtureJS.code).toString("base64")
    }`
);
const { session, students, classes } = fixtures;
const port = process.env.DEVICE_EXPORT_TEST_PORT || "5193";
const server = spawn(process.execPath, [
    resolve(root, "node_modules/vite/bin/vite.js"),
    "--host",
    "127.0.0.1",
    "--port",
    port,
    "--strictPort",
], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
let serverOutput = "";
server.stdout.on("data", (value) => {
    serverOutput += value;
});
server.stderr.on("data", (value) => {
    serverOutput += value;
});
let browser;
try {
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
        if (server.exitCode !== null) {
            throw new Error(`Vite exited: ${serverOutput}`);
        }
        try {
            if ((await fetch(base)).ok) {
                ready = true;
                break;
            }
        } catch {}
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }
    assert(ready, "Vite did not start");
    browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
        headless: true,
    });
    const page = await browser.newPage({
        viewport: { width: 1440, height: 1100 },
        acceptDownloads: true,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(
        (url) => url.pathname.startsWith("/api/"),
        (route) => new URL(route.request().url()).pathname === "/api/health"
            ? route.fulfill({ headers: { "X-Data-Version": "1" }, json: { status: "ok" } })
            : route.fulfill({ json: { session: null } }),
    );
    const importGuestRoster = async () => {
        await page.getByText(/Select a session and load its class data/).waitFor();
        return page.evaluate(async ({ session, classes, students }) => {
            const { createGuestSessionFromCandidate } = await import("/src/app/csv-import/guestCsvSession.ts");
            const { setCurrentSessionId } = await import("/src/lib/storage/sessionStorage.ts");
            const { setExtractedClassesForSession } = await import("/src/lib/storage/extractedClassesStorage.ts");
            const { setStudentsForDay } = await import("/src/lib/storage/storage.ts");
            const { id } = createGuestSessionFromCandidate({
                dayOfWeek: session.session_day,
                sessionSeason: session.session_season,
                sessionYear: session.session_year,
                startDate: session.start_date,
                endDate: session.end_date,
                sessionStartTime24: session.session_start_time24,
                sessionEndTime24: session.session_end_time24,
                location: session.location,
                rawLocations: session.source_locations,
            }, "guest-roster-test.csv");
            setExtractedClassesForSession(id, classes);
            setStudentsForDay(session.session_day, students, id);
            setCurrentSessionId(id);
            return id;
        }, { session, students, classes });
    };
    const restoreGuest = async filename => {
        await page.getByRole("option", { name: "Alex", exact: true }).waitFor({state:"attached"});
        await page.getByLabel(/Backup passphrase/).fill("test guest backup");
        page.once("dialog", async dialog => {
            assert.match(dialog.message(), /Restore the original guest export IDs/);
            await dialog.accept();
        });
        await page.getByLabel("Restore ID backup").setInputFiles(resolve(output, filename));
        await page.getByText("Export IDs restored for this session.").waitFor();
    };
    await page.goto(`${base}/device-exports`);
    await page.waitForURL(`${base}/sign-in`);
    await page.getByRole("button", { name: "Continue as guest", exact: true }).click();
    await page.waitForURL(`${base}/device-exports`);
    const originalId = await importGuestRoster();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("option", { name: "Alex", exact: true }).waitFor({
        state: "attached",
    });
    assert(
        await page.getByRole("link", { name: "Device Exports", exact: true })
            .count() > 0,
    );
    const exportButton = page.getByRole("button", {
        name: "Download instructor classes",
    });
    assert(await exportButton.isDisabled());
    const download = async (filename) => {
        await page.getByRole("combobox").selectOption("Alex");
        const pending = page.waitForEvent("download");
        await exportButton.click();
        const file = await pending;
        await file.saveAs(resolve(output, filename));
        return JSON.parse(await readFile(resolve(output, filename), "utf8"));
    };
    const initial = await download("initial.json");
    assert.equal(initial.courses.length, 2);
    assert.equal(initial.instructor, "Alex");
    assert(!JSON.stringify(initial).match(/phone|email|Waiting|Morgan|555-/));
    await page.locator("details").first().locator("summary").click();
    await page.screenshot({
        path: resolve(output, "device-exports.png"),
        fullPage: true,
    });
    const passphrase = "test guest backup";
    await page.getByLabel(/Backup passphrase/).fill(passphrase);
    const backupPending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download ID backup" }).click();
    await (await backupPending).saveAs(resolve(output, "ids.json"));
    assert(!/Harrold|Johnny|decksupervisor/.test(await readFile(resolve(output, "ids.json"), "utf8")));
    assert(!await page.evaluate(() => /Harrold|Johnny|rec-tablet-export/.test(JSON.stringify([localStorage,sessionStorage]))));
    await page.getByLabel(/Backup passphrase/).fill(passphrase);
    await page.getByLabel("Restore ID backup").setInputFiles(
        resolve(output, "ids.json"),
    );
    await page.getByText("Export IDs restored for this session.").waitFor();
    assert.deepEqual(await download("restored.json"), initial);
    const updated = students.filter((student) => student.name !== "Johnny")
        .reverse().map((student, i) => ({
            ...student,
            id: `changed-${i}`,
            level: student.name === "Harrold" ? "Splash2A" : student.level,
        }));
    const updateRoster = async (rows) => {
        await page.evaluate(async ({ rows, day, sessionId }) => {
            const { getStoredItem, setStoredItem } = await import("/src/lib/storage/browserStorage.ts");
            const all = JSON.parse(
                getStoredItem("cob:guest:studentsBySession") || "{}",
            );
            all[sessionId] = { ...(all[sessionId] ?? {}), [day]: rows };
            setStoredItem(
                "cob:guest:studentsBySession",
                JSON.stringify(all),
            );
            window.dispatchEvent(
                new CustomEvent("cob:guest:students-updated", {
                    detail: { day, sessionId },
                }),
            );
        }, { rows, day: session.session_day, sessionId: originalId });
        await page.getByText("Loading classes and saved assignments…").waitFor({
            state: "hidden",
        });
    };
    await updateRoster(updated);
    const second = await download("updated.json");
    assert.equal(second.courses[0].swimmers.length, 1);
    assert.equal(
        second.courses[0].swimmers[0].sourceId,
        initial.courses[0].swimmers.find((student) =>
            student.name === "Harrold"
        )
            .sourceId,
    );
    await updateRoster(students);
    assert.deepEqual(await download("returned.json"), initial);
    await page.reload();
    const reimportId = await importGuestRoster();
    assert.notEqual(reimportId, originalId);
    await restoreGuest("ids.json");
    assert.deepEqual(await download("reloaded.json"), initial);
    // Simulate an older browser with a guest registry and require proof plus
    // a verified encrypted copy before the original can be removed.
    const legacyKey = `cob:guest:rec-tablet-export:${originalId}`;
    await page.evaluate(async ({sessionId, key}) => {
        const { loadRegistry } = await import("/src/features/decksupervisor/DeviceExport/services/exportStorage.ts");
        const {guestSchedule, ...legacy} = loadRegistry(sessionId);
        localStorage.setItem(key, JSON.stringify(legacy));
    }, {sessionId: reimportId, key: legacyKey});
    await page.reload();
    await page.getByLabel(/Dataset ID from your original/).fill("wrong guest");
    await page.getByLabel(/Recovery passphrase/).fill(passphrase);
    await page.getByRole("button", {name: "Save encrypted copy"}).click();
    await page.getByText(/Cannot verify the old IDs/).waitFor();
    assert(await page.evaluate(key => !!localStorage.getItem(key), legacyKey));
    await page.getByLabel(/Dataset ID from your original/).fill(initial.datasetId);
    await page.getByLabel(/Recovery passphrase/).fill(passphrase);
    const migration = page.waitForEvent("download");
    await page.getByRole("button", {name: "Save encrypted copy"}).click();
    await (await migration).saveAs(resolve(output, "migration.json"));
    assert(await page.evaluate(key => !!localStorage.getItem(key), legacyKey));
    // Interrupt recovery before verification. The same old record must remain.
    await page.reload();
    await page.getByLabel(/Dataset ID from your original/).fill(initial.datasetId);
    await page.getByLabel(/Recovery passphrase/).fill(passphrase);
    await page.getByLabel(/Verify backup and remove old copy/).setInputFiles(resolve(output, "migration.json"));
    await page.getByText(/Backup verified/).waitFor();
    assert.equal(await page.evaluate(key => localStorage.getItem(key), legacyKey), null);
    const migratedId = await importGuestRoster();
    assert.notEqual(migratedId, originalId);
    await restoreGuest("migration.json");
    assert.deepEqual(await download("migrated.json"), initial);
    await page.evaluate(async () => {
        const { setCurrentSessionId } = await import("/src/lib/storage/sessionStorage.ts");
        setCurrentSessionId("unloaded-session");
    });
    await page.getByText(
        "Select a session and load its class data to export instructor lessons.",
    ).waitFor();
    assert.equal(await exportButton.count(), 0);
    assert.deepEqual(errors, []);
    console.log(
        `Browser route, downloads, reload, ID restore, migration, roster updates and session switching passed. Artifacts: ${output}`,
    );
} finally {
    await browser?.close();
    server.kill("SIGTERM");
}

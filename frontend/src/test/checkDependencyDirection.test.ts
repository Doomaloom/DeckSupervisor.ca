import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../../scripts/check-dependency-direction.mjs");

type Report = {
    rules: Record<string, string[]>;
    unresolved: string[];
    baseline?: { newViolations: string[]; disappeared: string[] };
};

let root: string;

function write(rel: string, body: string) {
    const full = path.join(root, "src", rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
}

function run(extra: string[] = []) {
    const res = spawnSync("node", [script, "--json", "--root", root, ...extra], { encoding: "utf8" });
    return { status: res.status, report: JSON.parse(res.stdout || "{}") as Report, stderr: res.stderr };
}

beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "deps-check-"));
    write("features/instructor/Lessons/skills.json", "{}");
    write("features/instructor/Lessons/skills.ts", "export const skills = 1;\nexport type Skill = string;\n");
    write("features/instructor/Lessons/extra.ts", "export const extra = 1;\n");
    write("features/instructor/Lessons/data/a.json", "{}");
    write("features/results/results.ts", "export const r = 1;\n");
    write("workflows/swimming/w.ts", "export const w = 1;\n");
    write("app/ctx.ts", "export const ctx = 1;\n");
    // violations of each kind
    write("shared/static.ts", 'import { skills } from "../features/instructor/Lessons/skills";\nexport const s = skills;\n');
    write("shared/typeonly.ts", 'import type { Skill } from "../features/instructor/Lessons/skills";\nexport type T = Skill;\n');
    write("shared/typemodifier.ts", 'import { type Skill } from "../features/instructor/Lessons/skills";\nexport type T = Skill;\n');
    write("shared/reexport.ts", 'export { extra } from "../features/instructor/Lessons/extra";\n');
    write("lib/dynamic.ts", 'export const load = () => import("../features/instructor/Lessons/extra");\n');
    write("lib/glob.ts", 'export const mods = import.meta.glob("../features/instructor/Lessons/data/*.json", { eager: true });\n');
    write("lib/json.ts", 'import data from "../features/instructor/Lessons/skills.json";\nexport default data;\n');
    write("shared/thing.test.ts", 'import { vi } from "vitest";\nvi.mock("../features/results/results");\n');
    write("components/Ui.ts", 'import { w } from "../workflows/swimming/w";\nexport const u = w;\n');
    // informational
    write("features/results/uses-instructor.ts", 'import { skills } from "../instructor/Lessons/skills";\nexport const x = skills;\n');
    write("shared/uses-app.ts", 'import { ctx } from "../app/ctx";\nexport const c = ctx;\n');
    // clean cases
    write("features/instructor/Lessons/clean.ts", 'import { r } from "../../../lib/clean";\nexport const c = r;\n');
    write("lib/clean.ts", "export const r = 1;\n");
    write("app/uses-app.ts", 'import { ctx } from "./ctx";\nexport const a = ctx;\n');
});

afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

describe("check-dependency-direction", () => {
    it("reports every import kind as a violation with its resolved target", () => {
        const { report, status } = run();
        expect(status).toBe(0);
        expect(report.rules["neutral-to-feature"]).toEqual([
            "lib/dynamic.ts → features/instructor/Lessons/extra.ts (dynamic)",
            "lib/glob.ts → features/instructor/Lessons/data/a.json (glob)",
            "lib/json.ts → features/instructor/Lessons/skills.json (json)",
            "shared/reexport.ts → features/instructor/Lessons/extra.ts (reexport)",
            "shared/static.ts → features/instructor/Lessons/skills.ts (static)",
            "shared/thing.test.ts → features/results/results.ts (mock)",
            "shared/typemodifier.ts → features/instructor/Lessons/skills.ts (type)",
            "shared/typeonly.ts → features/instructor/Lessons/skills.ts (type)",
        ]);
        expect(report.rules["neutral-ui-to-feature"]).toEqual(["components/Ui.ts → workflows/swimming/w.ts (static)"]);
        expect(report.unresolved).toEqual([]);
    });

    it("keeps clean files out and lists informational rules separately", () => {
        const { report } = run();
        const all = Object.values(report.rules).flat().join("\n");
        expect(all).not.toContain("clean.ts");
        expect(all).not.toContain("app/uses-app.ts");
        expect(report.rules["cross-workspace"]).toEqual([
            "features/results/uses-instructor.ts → features/instructor/Lessons/skills.ts (static)",
        ]);
        expect(report.rules["app-import"]).toEqual(["shared/uses-app.ts → app/ctx.ts (static)"]);
    });

    it("fails on growth and reports disappeared entries on shrink", () => {
        const baselineFile = path.join(root, "baseline.json");
        execFileSync("node", [script, "--root", root, "--write-baseline", baselineFile]);
        const clean = run(["--baseline", baselineFile]);
        expect(clean.status).toBe(0);
        expect(clean.report.baseline).toEqual({ newViolations: [], disappeared: [] });

        write("shared/newviolation.ts", 'import { r } from "../features/results/results";\nexport const n = r;\n');
        const grown = run(["--baseline", baselineFile]);
        expect(grown.status).toBe(1);
        expect(grown.report.baseline?.newViolations).toEqual([
            "neutral-to-feature: shared/newviolation.ts → features/results/results.ts (static)",
        ]);
        fs.rmSync(path.join(root, "src/shared/newviolation.ts"));

        fs.rmSync(path.join(root, "src/shared/static.ts"));
        const shrunk = run(["--baseline", baselineFile]);
        expect(shrunk.status).toBe(0);
        expect(shrunk.report.baseline?.disappeared).toEqual([
            "neutral-to-feature: shared/static.ts → features/instructor/Lessons/skills.ts (static)",
        ]);
    });

    it("exits 2 on an internal error", () => {
        const res = spawnSync("node", [script, "--root", path.join(root, "does-not-exist")], { encoding: "utf8" });
        expect(res.status).toBe(2);
    });
});

describe("check-dependency-direction: workflow and Results domain rules", () => {
    let other: string;
    const put = (rel: string, body: string) => {
        const full = path.join(other, "src", rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body);
    };
    const runOther = (extra: string[] = []) => {
        const res = spawnSync("node", [script, "--json", "--root", other, ...extra], { encoding: "utf8" });
        return { status: res.status, report: JSON.parse(res.stdout || "{}") as Report };
    };

    beforeAll(() => {
        other = fs.mkdtempSync(path.join(os.tmpdir(), "deps-check-results-"));
        put("features/decksupervisor/DeviceExport/services/loadExportCourses.ts", "export const load = 1;\n");
        put("features/decksupervisor/DeviceExport/services/other.ts", "export const o = 1;\n");
        put("features/decksupervisor/Print/utils/printPayloads.ts", "export const p = 1;\n");
        put("features/instructor/session/InstructorSessionContext.ts", "export const useSession = 1;\n");
        put("features/instructor/Attendance/Wrapper.ts", 'import { r } from "../../results/Results.component";\nexport const w = r;\n');
        put("features/results/Results.component.ts", "export const r = 1;\n");
        // allowed: the adapter importing Device Export services
        put("features/results/adapters/deviceExport.ts", 'export { load } from "../../decksupervisor/DeviceExport/services/loadExportCourses";\n');
        // violations
        put("features/results/direct.ts", 'import { load } from "../decksupervisor/DeviceExport/services/loadExportCourses";\nexport const d = load;\n');
        put("features/results/print.ts", 'import { p } from "../decksupervisor/Print/utils/printPayloads";\nexport const x = p;\n');
        put("features/results/hook.ts", 'import { useSession } from "../instructor/session/InstructorSessionContext";\nexport const h = useSession;\n');
        put("features/results/adapters/other.ts", 'export { o } from "../../decksupervisor/DeviceExport/services/other";\n');
        put("workflows/swimming/uses-feature.ts", 'import { r } from "../../features/results/Results.component";\nexport const u = r;\n');
        // tests may import Device Export code, and a workflow test is still a workflow file
        put("features/results/thing.test.ts", 'import { load } from "../decksupervisor/DeviceExport/services/loadExportCourses";\nexport const t = load;\n');
    });

    afterAll(() => {
        fs.rmSync(other, { recursive: true, force: true });
    });

    it("enforces workflow-to-feature", () => {
        const { report } = runOther();
        expect(report.rules["workflow-to-feature"]).toEqual([
            "workflows/swimming/uses-feature.ts → features/results/Results.component.ts (static)",
        ]);
    });

    it("enforces results-domain: only the adapter file, only toward Device Export services, non-test files only", () => {
        const { report } = runOther();
        expect(report.rules["results-domain"]).toEqual([
            "features/results/adapters/other.ts → features/decksupervisor/DeviceExport/services/other.ts (reexport)",
            "features/results/direct.ts → features/decksupervisor/DeviceExport/services/loadExportCourses.ts (static)",
            "features/results/hook.ts → features/instructor/session/InstructorSessionContext.ts (static)",
            "features/results/print.ts → features/decksupervisor/Print/utils/printPayloads.ts (static)",
        ]);
        // the allowed adapter edge, the test edge and the instructor wrapper still show as informational cross-workspace edges
        const cross = report.rules["cross-workspace"].join("\n");
        expect(cross).toContain("features/results/adapters/deviceExport.ts → ");
        expect(cross).toContain("features/results/thing.test.ts → ");
        expect(cross).toContain("features/instructor/Attendance/Wrapper.ts → features/results/Results.component.ts");
    });

    it("fails a new Results import of a supervisor feature against the baseline", () => {
        const baselineFile = path.join(other, "baseline.json");
        execFileSync("node", [script, "--root", other, "--write-baseline", baselineFile]);
        put("features/results/newdirect.ts", 'import { p } from "../decksupervisor/Print/utils/printPayloads";\nexport const n = p;\n');
        const grown = runOther(["--baseline", baselineFile]);
        expect(grown.status).toBe(1);
        expect(grown.report.baseline?.newViolations).toEqual([
            "results-domain: features/results/newdirect.ts → features/decksupervisor/Print/utils/printPayloads.ts (static)",
        ]);
    });
});

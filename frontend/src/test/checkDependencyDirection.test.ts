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

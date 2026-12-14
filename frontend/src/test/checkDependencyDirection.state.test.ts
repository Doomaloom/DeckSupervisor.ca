import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../../scripts/check-dependency-direction.mjs");

type Report = {
    rules: Record<string, string[]>;
    baseline?: { newViolations: string[]; disappeared: string[] };
};

describe("check-dependency-direction: state/ is a neutral area below app/", () => {
    let root: string;
    const put = (rel: string, body: string) => {
        const full = path.join(root, "src", rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body);
    };
    const run = (extra: string[] = []) => {
        const res = spawnSync("node", [script, "--json", "--root", root, ...extra], { encoding: "utf8" });
        return { status: res.status, report: JSON.parse(res.stdout || "{}") as Report };
    };

    beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "deps-check-state-"));
        put("features/instructor/Lessons/extra.ts", "export const extra = 1;\n");
        put("workflows/swimming/w.ts", "export const w = 1;\n");
        put("app/store.ts", "export const store = 1;\n");
        put("lib/clean.ts", "export const c = 1;\n");
        put("state/clean.ts", 'import { c } from "../lib/clean";\nexport const ok = c;\n');
        put("state/slices/feature.ts", 'import { extra } from "../../features/instructor/Lessons/extra";\nexport const f = extra;\n');
        put("state/workflow.ts", 'import { w } from "../workflows/swimming/w";\nexport const x = w;\n');
        put("state/api/toApp.ts", 'import { store } from "../../app/store";\nexport const a = store;\n');
        put("state/api/toApp.test.ts", 'import { store } from "../../app/store";\nexport const t = store;\n');
        put("app/usesState.ts", 'import { ok } from "../state/clean";\nexport const u = ok;\n');
    });

    afterAll(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("rejects state/ importing a feature or a workflow", () => {
        const { report } = run();
        expect(report.rules["neutral-to-feature"]).toEqual([
            "state/slices/feature.ts → features/instructor/Lessons/extra.ts (static)",
            "state/workflow.ts → workflows/swimming/w.ts (static)",
        ]);
    });

    it("rejects state/ importing app/, tests included, and allows app/ importing state/", () => {
        const { report } = run();
        expect(report.rules["state-to-app"]).toEqual([
            "state/api/toApp.test.ts → app/store.ts (static)",
            "state/api/toApp.ts → app/store.ts (static)",
        ]);
        const all = Object.values(report.rules).flat().join("\n");
        expect(all).not.toContain("state/clean.ts");
        expect(all).not.toContain("app/usesState.ts");
    });

    it("fails a new state/ to feature import against a recorded baseline", () => {
        const baselineFile = path.join(root, "baseline.json");
        execFileSync("node", [script, "--root", root, "--write-baseline", baselineFile]);
        put("state/newfeature.ts", 'import { extra } from "../features/instructor/Lessons/extra";\nexport const n = extra;\n');
        const grown = run(["--baseline", baselineFile]);
        expect(grown.status).toBe(1);
        expect(grown.report.baseline?.newViolations).toEqual([
            "neutral-to-feature: state/newfeature.ts → features/instructor/Lessons/extra.ts (static)",
        ]);
    });
});

#!/usr/bin/env node
/*
 * Dependency-direction check for frontend/src.
 *
 * Resolves every import with the TypeScript compiler API (resolved module paths, not string
 * matching) and reports edges that point the wrong way:
 *
 *   neutral-to-feature     shared/, lib/, types/, state/  ->  features/, workflows/        (enforced)
 *   state-to-app           state/  ->  app/ (the store factory and providers live in app/; state/ is below them)  (enforced)
 *   neutral-ui-to-feature  components/, general-components/ -> features/, workflows/       (enforced)
 *   workflow-to-feature    workflows/ importing features/                                  (enforced)
 *   results-domain         non-test files of features/results importing features/decksupervisor or
 *                          features/instructor, except the one allowed adapter path               (enforced)
 *   api-barrel-private     modules in lib/api/ re-exported by lib/serverApi.ts (the per-resource pieces of the API barrel)
 *                          imported from anywhere except lib/serverApi.ts and lib/api/ itself             (enforced)
 *   cross-workspace        features/{decksupervisor,instructor,results} importing each other (informational)
 *   app-import             anything outside app/ importing app/                            (informational)
 *
 * Edge kinds: static, type (import type / all-type specifiers), reexport, type-reexport, dynamic,
 * glob (import.meta.glob), json (static JSON import), mock (vi.mock / vi.doMock / vi.importActual
 * path strings; reported with their rule but flagged as mock).
 *
 * Usage:
 *   node scripts/check-dependency-direction.mjs [--json] [--root <frontendDir>]
 *        [--baseline <file>] [--write-baseline <file>]
 *
 * Exit codes: 0 ok, 1 violations not in the baseline, 2 internal error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const NEUTRAL = new Set(["shared", "lib", "types", "state", "platform"]);
const NEUTRAL_UI = new Set(["components", "general-components"]);
const FEATURE_AREAS = new Set(["features", "workflows"]);
const WORKSPACES = new Set(["decksupervisor", "instructor", "results"]);
// The only file in the Results module that may import supervisor code, and the only place it may import from.
const RESULTS_ADAPTER_FILE = "features/results/adapters/deviceExport.ts";
const RESULTS_ADAPTER_TARGET_PREFIX = "features/decksupervisor/DeviceExport/services/";
const isTestFile = (relPath) => /\.test\.tsx?$/.test(relPath);
// The API barrel: lib/serverApi.ts re-exports the per-resource modules of lib/api/. Browser QA scripts and many tests replace
// lib/serverApi.ts by path; a consumer importing a piece directly would bypass that replacement and reach the real fetch.
const API_BARREL_FILE = "lib/serverApi.ts";
const API_PIECES_DIR = "lib/api/";
let apiBarrelPieces = new Set(); // filled by analyse() from the barrel's own re-export edges

const RULES = [
    {
        id: "neutral-to-feature",
        title: "shared/, lib/, types/, state/ importing features/ or workflows/",
        enforced: true,
        test: (f, t) => NEUTRAL.has(f.area) && FEATURE_AREAS.has(t.area),
    },
    {
        id: "state-to-app",
        title: "state/ importing app/ (the store factory and providers live in app/)",
        enforced: true,
        test: (f, t) => f.area === "state" && t.area === "app",
    },
    {
        id: "neutral-ui-to-feature",
        title: "neutral UI (components/, general-components/) importing features/ or workflows/",
        enforced: true,
        test: (f, t) => NEUTRAL_UI.has(f.area) && FEATURE_AREAS.has(t.area),
    },
    {
        id: "workflow-to-feature",
        title: "workflows/ importing features/",
        enforced: true,
        test: (f, t) => f.area === "workflows" && t.area === "features",
    },
    {
        id: "results-domain",
        title: "Results (non-test) importing supervisor or instructor features other than through the Device Export adapter",
        enforced: true,
        test: (f, t, e) =>
            f.area === "features" &&
            f.workspace === "results" &&
            !isTestFile(e.from) &&
            t.area === "features" &&
            (t.workspace === "decksupervisor" || t.workspace === "instructor") &&
            !(e.from === RESULTS_ADAPTER_FILE && e.to.startsWith(RESULTS_ADAPTER_TARGET_PREFIX)),
    },
    {
        id: "api-barrel-private",
        title: "per-resource API modules (re-exported by lib/serverApi.ts) imported outside the barrel",
        enforced: true,
        test: (f, t, e) => apiBarrelPieces.has(e.to) && e.from !== API_BARREL_FILE && !e.from.startsWith(API_PIECES_DIR),
    },
    {
        id: "cross-workspace",
        title: "feature-to-feature imports across workspaces (informational)",
        enforced: false,
        test: (f, t) =>
            f.area === "features" &&
            t.area === "features" &&
            WORKSPACES.has(f.workspace) &&
            WORKSPACES.has(t.workspace) &&
            f.workspace !== t.workspace,
    },
    {
        id: "app-import",
        title: "files outside app/ importing app/ (informational)",
        enforced: false,
        test: (f, t) => f.area !== "app" && t.area === "app",
    },
];

function parseArgs(argv) {
    const args = { json: false, root: null, baseline: null, writeBaseline: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--json") args.json = true;
        else if (a === "--root") args.root = argv[++i];
        else if (a === "--baseline") args.baseline = argv[++i];
        else if (a === "--write-baseline") args.writeBaseline = argv[++i];
        else throw new Error(`Unknown argument: ${a}`);
    }
    return args;
}

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === "node_modules") continue;
            walk(full, out);
        } else {
            out.push(full);
        }
    }
    return out;
}

function globToRegExp(glob) {
    let re = "";
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === "*") {
            if (glob[i + 1] === "*") {
                i++;
                if (glob[i + 1] === "/") {
                    i++;
                    re += "(?:.*/)?";
                } else re += ".*";
            } else re += "[^/]*";
        } else if (c === "?") re += "[^/]";
        else if (c === "{") {
            const end = glob.indexOf("}", i);
            if (end > i) {
                re += "(?:" + glob.slice(i + 1, end).split(",").map((s) => s.replace(/[.+^$()|[\]\\]/g, "\\$&")).join("|") + ")";
                i = end;
            } else re += "\\{";
        } else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
    return new RegExp("^" + re + "$");
}

function stringLiteralValue(node) {
    if (!node) return null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    return null;
}

function analyse(rootDir) {
    const srcDir = path.join(rootDir, "src");
    if (!fs.existsSync(srcDir)) throw new Error(`No src directory under ${rootDir}`);

    let options = {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        resolveJsonModule: true,
        jsx: ts.JsxEmit.ReactJSX,
        allowJs: false,
    };
    const tsconfigPath = path.join(rootDir, "tsconfig.json");
    if (fs.existsSync(tsconfigPath)) {
        const cfg = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
        if (cfg.error) throw new Error("Cannot read tsconfig.json");
        options = ts.parseJsonConfigFileContent(cfg.config, ts.sys, rootDir).options;
    }

    const allFiles = walk(srcDir);
    const sourceFiles = allFiles.filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".d.ts"));
    const rel = (abs) => path.relative(srcDir, abs).split(path.sep).join("/");
    const describe = (relPath) => {
        const parts = relPath.split("/");
        return { area: parts.length > 1 ? parts[0] : "(root)", workspace: parts[1] ?? null };
    };

    const edges = new Map(); // key -> edge
    const unresolved = [];

    const resolveSpecifier = (spec, fromAbs) => {
        if (!spec.startsWith(".") && !spec.startsWith("/")) {
            const r = ts.resolveModuleName(spec, fromAbs, options, ts.sys).resolvedModule;
            if (!r || r.resolvedFileName.includes("node_modules")) return { external: true };
            return { file: r.resolvedFileName };
        }
        const clean = spec.split("?")[0].split("#")[0];
        const r = ts.resolveModuleName(clean, fromAbs, options, ts.sys).resolvedModule;
        if (r && !r.resolvedFileName.endsWith(".d.ts")) return { file: r.resolvedFileName };
        const direct = path.resolve(path.dirname(fromAbs), clean);
        if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return { file: direct };
        if (r) return { file: r.resolvedFileName };
        return { missing: true };
    };

    const addEdge = (fromAbs, toAbs, kind) => {
        const to = path.resolve(toAbs);
        if (!to.startsWith(srcDir + path.sep)) return;
        const from = rel(fromAbs);
        const target = rel(to);
        if (from === target) return;
        let k = kind;
        if (k === "static" && target.endsWith(".json")) k = "json";
        const key = `${from} → ${target} (${k})`;
        if (!edges.has(key)) edges.set(key, { from, to: target, kind: k });
    };

    const addSpec = (fromAbs, spec, kind) => {
        const res = resolveSpecifier(spec, fromAbs);
        if (res.file) addEdge(fromAbs, res.file, kind);
        else if (res.missing) unresolved.push(`${rel(fromAbs)} → ${spec} (${kind})`);
    };

    for (const file of sourceFiles) {
        const text = fs.readFileSync(file, "utf8");
        const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

        const visit = (node) => {
            if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
                const clause = node.importClause;
                let isType = false;
                if (clause) {
                    if (clause.isTypeOnly) isType = true;
                    else if (!clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
                        const els = clause.namedBindings.elements;
                        isType = els.length > 0 && els.every((e) => e.isTypeOnly);
                    }
                }
                addSpec(file, node.moduleSpecifier.text, isType ? "type" : "static");
            } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
                let isType = node.isTypeOnly;
                if (!isType && node.exportClause && ts.isNamedExports(node.exportClause)) {
                    const els = node.exportClause.elements;
                    isType = els.length > 0 && els.every((e) => e.isTypeOnly);
                }
                addSpec(file, node.moduleSpecifier.text, isType ? "type-reexport" : "reexport");
            } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
                const v = stringLiteralValue(node.moduleReference.expression);
                if (v) addSpec(file, v, node.isTypeOnly ? "type" : "static");
            } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
                const v = stringLiteralValue(node.argument.literal);
                if (v) addSpec(file, v, "type");
            } else if (ts.isCallExpression(node)) {
                const callee = node.expression;
                if (callee.kind === ts.SyntaxKind.ImportKeyword) {
                    const v = stringLiteralValue(node.arguments[0]);
                    if (v !== null) addSpec(file, v, "dynamic");
                    else unresolved.push(`${rel(file)} → <non-literal import()> (dynamic)`);
                } else if (
                    ts.isPropertyAccessExpression(callee) &&
                    ts.isIdentifier(callee.expression) &&
                    callee.expression.text === "vi" &&
                    ["mock", "doMock", "importActual", "importMock"].includes(callee.name.text)
                ) {
                    const v = stringLiteralValue(node.arguments[0]);
                    if (v !== null && v.startsWith(".")) addSpec(file, v, "mock");
                } else if (
                    ts.isPropertyAccessExpression(callee) &&
                    callee.name.text === "glob" &&
                    ts.isMetaProperty(callee.expression)
                ) {
                    const first = node.arguments[0];
                    const patterns = [];
                    if (first && ts.isArrayLiteralExpression(first)) first.elements.forEach((e) => patterns.push(stringLiteralValue(e)));
                    else patterns.push(stringLiteralValue(first));
                    for (const p of patterns) {
                        if (p === null) {
                            unresolved.push(`${rel(file)} → <non-literal import.meta.glob> (glob)`);
                            continue;
                        }
                        if (p.startsWith("!") || !p.startsWith(".")) continue;
                        const absPattern = path.resolve(path.dirname(file), p.split("?")[0]);
                        const base = absPattern.split(/[*?{]/)[0];
                        const baseDir = base.endsWith(path.sep) ? base : path.dirname(base);
                        const re = globToRegExp(absPattern.split(path.sep).join("/"));
                        const matched = fs.existsSync(baseDir)
                            ? walk(baseDir).filter((f) => re.test(f.split(path.sep).join("/")))
                            : [];
                        if (matched.length === 0) unresolved.push(`${rel(file)} → ${p} (glob, no match)`);
                        for (const m of matched) addEdge(file, m, "glob");
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(sf);
    }

    apiBarrelPieces = new Set(
        [...edges.values()]
            .filter((e) => e.from === API_BARREL_FILE && e.kind === "reexport" && e.to.startsWith(API_PIECES_DIR))
            .map((e) => e.to),
    );
    const result = {};
    for (const rule of RULES) result[rule.id] = [];
    for (const key of [...edges.keys()].sort()) {
        const e = edges.get(key);
        const f = describe(e.from);
        const t = describe(e.to);
        for (const rule of RULES) {
            if (rule.test(f, t, e)) result[rule.id].push(key);
        }
    }
    return { fileCount: sourceFiles.length, edgeCount: edges.size, rules: result, unresolved: [...new Set(unresolved)].sort() };
}

const isTest = (entry) => /\.test\.tsx?$/.test(entry.split(" → ")[0]);

function counts(entries) {
    const byKind = {};
    for (const e of entries) {
        const kind = e.slice(e.lastIndexOf("(") + 1, -1);
        byKind[kind] = (byKind[kind] ?? 0) + 1;
    }
    return {
        total: entries.length,
        nonTest: entries.filter((e) => !isTest(e)).length,
        test: entries.filter(isTest).length,
        byKind: Object.fromEntries(Object.entries(byKind).sort()),
    };
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const root = path.resolve(args.root ?? path.join(scriptDir, ".."));
    const analysis = analyse(root);
    const summary = Object.fromEntries(RULES.map((r) => [r.id, counts(analysis.rules[r.id])]));

    if (args.writeBaseline) {
        const body = {
            note: "Initial dependency-direction violations. Entries may only be removed, never added. Regenerate with --write-baseline after fixing.",
            rules: analysis.rules,
        };
        fs.writeFileSync(path.resolve(args.writeBaseline), JSON.stringify(body, null, 2) + "\n");
    }

    let newViolations = [];
    let gone = [];
    if (args.baseline) {
        const baseline = JSON.parse(fs.readFileSync(path.resolve(args.baseline), "utf8"));
        for (const rule of RULES.filter((r) => r.enforced)) {
            const base = new Set(baseline.rules?.[rule.id] ?? []);
            const cur = new Set(analysis.rules[rule.id]);
            for (const e of cur) if (!base.has(e)) newViolations.push(`${rule.id}: ${e}`);
            for (const e of base) if (!cur.has(e)) gone.push(`${rule.id}: ${e}`);
        }
        newViolations.sort();
        gone.sort();
    }

    if (args.json) {
        process.stdout.write(
            JSON.stringify(
                {
                    files: analysis.fileCount,
                    edges: analysis.edgeCount,
                    summary,
                    rules: analysis.rules,
                    unresolved: analysis.unresolved,
                    baseline: args.baseline ? { newViolations, disappeared: gone } : undefined,
                },
                null,
                2,
            ) + "\n",
        );
    } else {
        const out = [];
        out.push(`Scanned ${analysis.fileCount} files, ${analysis.edgeCount} resolved edges inside src/`);
        for (const rule of RULES) {
            const list = analysis.rules[rule.id];
            const c = summary[rule.id];
            out.push("", `== ${rule.id}${rule.enforced ? "" : " [informational]"}: ${rule.title}`);
            out.push(`   ${c.total} edges (${c.nonTest} non-test, ${c.test} test); by kind: ${JSON.stringify(c.byKind)}`);
            for (const e of list) out.push(`   ${e}`);
        }
        if (analysis.unresolved.length) {
            out.push("", `== unresolved (${analysis.unresolved.length})`);
            for (const u of analysis.unresolved) out.push(`   ${u}`);
        }
        if (args.baseline) {
            out.push("", `== baseline comparison: ${newViolations.length} new, ${gone.length} disappeared`);
            for (const e of newViolations) out.push(`   NEW      ${e}`);
            for (const e of gone) out.push(`   GONE     ${e}`);
            if (gone.length) out.push("   (baseline can shrink: regenerate with --write-baseline)");
        }
        process.stdout.write(out.join("\n") + "\n");
    }
    process.exitCode = newViolations.length > 0 ? 1 : 0;
}

try {
    main();
} catch (err) {
    process.stderr.write(`check-dependency-direction: internal error: ${err?.stack ?? err}\n`);
    process.exit(2);
}

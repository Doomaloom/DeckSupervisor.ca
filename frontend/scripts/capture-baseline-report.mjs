// Compares two capture-baseline-metrics runs and renders markdown tables.
//   node capture-baseline-report.mjs <run1/metrics.json> <run2/metrics.json> <out-prefix>
// Writes <out-prefix>.stability.json and <out-prefix>.tables.md. Reads JSON only; starts nothing.
import { readFileSync, writeFileSync } from "node:fs";

const [a, b, prefix] = process.argv.slice(2).map((x, i) => (i < 2 ? JSON.parse(readFileSync(x, "utf8")) : x));
if (!a || !b || !prefix) {
    console.error("usage: capture-baseline-report.mjs <run1.json> <run2.json> <out-prefix>");
    process.exit(2);
}
const eq = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const diffs = [];
let compared = 0;
for (const [caller, cv] of Object.entries(a.callers)) {
    for (const [vp, ev] of Object.entries(cv.viewports)) {
        const other = b.callers[caller]?.viewports?.[vp];
        if (!other) { diffs.push({ caller, vp, what: "missing in run 2" }); continue; }
        if (!eq(ev.signIn, other.signIn)) diffs.push({ caller, vp, route: "(sign-in)", what: "sign-in differs", a: ev.signIn?.apiRequests, b: other.signIn?.apiRequests });
        for (const [route, r] of Object.entries(ev.routes)) {
            compared++;
            const o = other.routes[route];
            const fields = ["finalPath", "api", "other", "console", "storageWrites", "storagePresent", "errorOrEmptyText", "networkIdle", "heading"];
            for (const f of fields) {
                if (!eq(r[f], o[f])) diffs.push({ caller, vp, route, what: f, run1: r[f], run2: o[f] });
            }
        }
    }
}
// Stable counts: ignore the dev-server module count ("other") when classifying API stability.
const apiDiffs = diffs.filter((d) => d.what === "api");
writeFileSync(`${prefix}.stability.json`, JSON.stringify({ routePagesCompared: compared, differences: diffs.length, apiDifferences: apiDiffs.length, diffs }, null, 1));

// ---- tables ----
const callers = Object.keys(a.callers);
const routes = Object.keys(a.callers.guest.viewports.desktop.routes);
let md = "";
md += "| Caller | Viewport | Routes | API requests (sum) | Other requests (sum, Vite dev) | Console msgs (sum) |\n|---|---|---|---|---|---|\n";
for (const c of callers) {
    for (const [vp, ev] of Object.entries(a.callers[c].viewports)) {
        md += `| ${c} | ${vp} | ${Object.keys(ev.routes).length} | ${ev.totals.apiRequests} | ${ev.totals.otherRequests} | ${ev.totals.consoleMessages} |\n`;
    }
}
md += "\nAPI requests per route (desktop; mobile equal unless noted)\n\n| Route | " + callers.join(" | ") + " |\n|---|" + callers.map(() => "---").join("|") + "|\n";
for (const r of routes) {
    const cells = callers.map((c) => {
        const d = a.callers[c].viewports.desktop?.routes[r];
        const m = a.callers[c].viewports.mobile?.routes[r];
        if (!d) return "-";
        return m && m.apiTotal !== d.apiTotal ? `${d.apiTotal} (m ${m.apiTotal})` : String(d.apiTotal);
    });
    md += `| \`${r}\` | ${cells.join(" | ")} |\n`;
}
const all = [];
for (const c of callers) for (const [vp, ev] of Object.entries(a.callers[c].viewports)) for (const [r, x] of Object.entries(ev.routes)) all.push({ c, vp, r, n: x.apiTotal });
all.sort((x, y) => y.n - x.n);
md += "\nHeaviest pages by API requests\n\n| Rank | Caller | Viewport | Route | API requests |\n|---|---|---|---|---|\n";
all.slice(0, 5).forEach((x, i) => (md += `| ${i + 1} | ${x.c} | ${x.vp} | \`${x.r}\` | ${x.n} |\n`));
// API templates by caller, (desktop), max count seen on any route
md += "\nAPI request templates per caller (desktop): max count on one route, routes where it appears\n\n| Caller | Request | Status | Max per route | Routes |\n|---|---|---|---|---|\n";
for (const c of callers) {
    const t = {};
    for (const [r, x] of Object.entries(a.callers[c].viewports.desktop.routes)) {
        for (const [k, n] of Object.entries(x.api)) {
            const [tpl, st] = k.split(" -> ");
            const key = tpl + " | " + st;
            t[key] ||= { max: 0, routes: 0 };
            t[key].max = Math.max(t[key].max, n);
            t[key].routes++;
        }
    }
    for (const [k, v] of Object.entries(t).sort()) {
        const [tpl, st] = k.split(" | ");
        md += `| ${c} | \`${tpl}\` | ${st} | ${v.max} | ${v.routes} |\n`;
    }
}
md += "\nStorage keys written (union over all routes, desktop)\n\n| Caller | Area | Key (op) | Routes writing it |\n|---|---|---|---|\n";
for (const c of callers) {
    const u = {};
    const ev = a.callers[c].viewports.desktop;
    const sources = [["(sign-in)", ev.signIn?.storageWrites], ...Object.entries(ev.routes).map(([r, x]) => [r, x.storageWrites])];
    for (const [r, w] of sources) {
        if (!w) continue;
        for (const area of ["localStorage", "sessionStorage", "indexedDB"]) {
            for (const k of Object.keys(w[area])) {
                const key = `${area}|${k}`;
                u[key] ||= new Set();
                u[key].add(r);
            }
        }
    }
    for (const [k, rs] of Object.entries(u).sort()) {
        const [area, key] = k.split("|");
        md += `| ${c} | ${area} | \`${key}\` | ${rs.size >= routes.length ? "all" : rs.size} |\n`;
    }
}
md += "\nVisible error or empty-state text (distinct, desktop)\n\n| Caller | Route | Text |\n|---|---|---|\n";
for (const c of callers) {
    for (const [r, x] of Object.entries(a.callers[c].viewports.desktop.routes)) {
        if (x.errorOrEmptyText.length) md += `| ${c} | \`${r}\` | ${x.errorOrEmptyText.map((t) => t.replace(/\|/g, "/")).join("; ")} |\n`;
    }
}
md += "\nConsole messages (distinct text, caller, max count on a route)\n\n| Caller | Message | Max per route |\n|---|---|---|\n";
for (const c of callers) {
    const t = {};
    for (const ev of Object.values(a.callers[c].viewports)) for (const x of Object.values(ev.routes)) for (const [k, n] of Object.entries(x.console)) t[k] = Math.max(t[k] || 0, n);
    for (const [k, n] of Object.entries(t).sort()) md += `| ${c} | ${k.replace(/\|/g, "/")} | ${n} |\n`;
}
writeFileSync(`${prefix}.tables.md`, md);
console.log(`compared ${compared} route captures; ${diffs.length} differing fields (${apiDiffs.length} in API requests)`);

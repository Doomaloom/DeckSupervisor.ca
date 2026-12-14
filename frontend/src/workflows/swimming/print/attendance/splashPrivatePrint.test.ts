import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAttendancePrintDocument } from "./buildAttendancePrintDocument";
import type { AttendancePrintItem } from "./types";

// Splash Private prints its roster on the front and every skill list on the back. Review 2894e6a found
// the first line of each skill column split across the page boundary: the shared back-page shift
// (translateY(-24px)) pulls the first line of the skills up onto the front. The skill table was also
// wider than the printable width, so the rightmost column was clipped. jsdom cannot measure layout,
// so these tests check the structure and the cascade that cause both; real renders confirm the pixels.

const SKILL_HEADINGS = [
    "Splash 1", "Splash 2", "Splash 3", "Splash 4", "Splash 5", "Splash 6",
    "Splash 7", "Splash 8", "Splash 9", "Teen/Adult 1", "Teen/Adult 2", "Teen/Adult 3",
    "Little Splash 1", "Little Splash 2", "Little Splash 3", "Little Splash 4", "Little Splash 5",
];

const item = (template: string): AttendancePrintItem => ({
    template,
    roster: {
        code: "P",
        level: template,
        serviceName: template,
        time: "9:00 AM",
        instructor: "Alex",
        location: "Pool",
        schedule: "Mon 2026-07-06",
        students: [{ name: "Student" }],
    },
});

const compatibilityCss = readFileSync(
    resolve(process.cwd(), "src/workflows/swimming/print/attendance/attendanceCompatibility.css"),
    "utf8",
);

// The built document is detached and the stylesheet import is empty under Vitest, so the pages are
// adopted into the test document together with the real compatibility CSS and the template's own CSS.
const adopted: Element[] = [];
afterEach(() => adopted.splice(0).forEach((node) => node.remove()));

async function pages(template: string) {
    const built = await buildAttendancePrintDocument({ session: "Summer", rosters: [item(template)] });
    const style = document.createElement("style");
    style.textContent = [compatibilityCss, ...Array.from(built.head.querySelectorAll("style"), (node) => node.textContent ?? "")].join("\n");
    document.head.append(style);
    adopted.push(style);
    const [front, back] = Array.from(built.querySelectorAll<HTMLElement>(".print-page"), (page) => {
        const copy = document.importNode(page, true) as HTMLElement;
        document.body.append(copy);
        adopted.push(copy);
        return copy;
    });
    return { front, back };
}

function specificity(selector: string) {
    const ids = (selector.match(/#[\w-]+/g) ?? []).length;
    const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+(?:\([^)]*\))?/g) ?? []).length;
    const tags = (selector.replace(/\[[^\]]*\]|[.#:][\w-]+(?:\([^)]*\))?/g, " ").match(/(?:^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
    return ids * 10000 + classes * 100 + tags;
}

// The declared value of a property on an element after the document's own style sheets (print styles
// only), by specificity and then source order.
function declared(element: Element, property: string) {
    let best: { value: string; spec: number; order: number } | undefined;
    let order = 0;
    for (const sheet of Array.from(element.ownerDocument.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules)) {
            order += 1;
            if (rule.constructor.name !== "CSSStyleRule") continue;
            const styleRule = rule as CSSStyleRule;
            const value = styleRule.style.getPropertyValue(property);
            if (!value) continue;
            for (const selector of styleRule.selectorText.split(",").map((part) => part.trim())) {
                let matched = false;
                try { matched = element.matches(selector); } catch { /* unsupported selector */ }
                if (!matched) continue;
                const spec = specificity(selector);
                if (!best || spec > best.spec || (spec === best.spec && order > best.order)) best = { value, spec, order };
            }
        }
    }
    return best?.value;
}

describe("Splash Private print pages", () => {
    it("holds the roster on the front and each skill heading once, in order, on the back", async () => {
        const { front, back } = await pages("SplashPrivate");
        expect(front.querySelector("#attendance-rows")).not.toBeNull();
        expect(front.querySelector(".private-skills-table")).toBeNull();
        expect(front.textContent).not.toMatch(/- 1\. /);
        // The roster's rotated column headers legitimately repeat the level names, so check the skill blocks.
        expect(front.querySelector(".private-skill-block")).toBeNull();
        const headings = Array.from(back.querySelectorAll(".private-skill-block > strong"), (node) => node.textContent);
        expect(headings).toEqual(SKILL_HEADINGS);
        expect(back.querySelector("#attendance-rows")).toBeNull();
    });

    it("does not shift the skills page upward, which would paint its first lines on the front", async () => {
        const { back } = await pages("SplashPrivate");
        const sheet = back.querySelector(".templatePage")!;
        const transform = declared(sheet, "transform");
        expect(transform === undefined || transform === "none").toBe(true);
    });

    it("reserves a right-hand margin in the skills table so the last column is not clipped", async () => {
        const { back } = await pages("SplashPrivate");
        const table = back.querySelector<HTMLElement>(".private-skills-table")!;
        // The table keeps its 1200pt width, which sets the print scale shared with the roster front. Fixed
        // layout stops the columns growing past it, and the cell padding keeps the last column's text
        // about 0.35 in inside the page edge (measured at 144 dpi; the rendered page clips at 0.2 in).
        expect(table.style.width).toBe("1200pt");
        expect(table.style.tableLayout).toBe("fixed");
        const cell = table.querySelector<HTMLElement>(".private-skills-cell")!;
        expect(parseFloat(cell.style.paddingRight)).toBeGreaterThanOrEqual(100);
        expect(cell.style.paddingRight).toMatch(/px$/);
    });

    it("leaves the shared back-page shift in place for the other templates", async () => {
        const { back } = await pages("Splash7");
        expect(declared(back.querySelector(".templatePage")!, "transform")).toBe("translateY(-24px)");
    });
});

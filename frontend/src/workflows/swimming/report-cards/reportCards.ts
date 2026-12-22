import curriculum from '../curriculum/results/curriculum.json';
import type { ResultRecord } from '../../../lib/api/results/results';
import { toCurrentRecords } from '../curriculum/results/translate';
import { levelName, levelPassed, type Outcome } from '../curriculum/progression/outcome';

type CardPage = 'outside' | 'inside';
type CardRect = { x: number; y: number; w: number; h: number };
type CardPoint = { page: CardPage; x: number; y: number; highlight?: CardRect };
export type ReportCardMap = {
    level: string;
    images: Record<CardPage, string>;
    source?: { pdf: string; outsidePage: number; insidePage: number };
    fields: Partial<Record<'participant' | 'instructor' | 'date' | 'session', CardPoint>>;
    nextLevel: (CardPoint & { level: string })[];
    criteria: Record<string, CardPoint>;
    /** Skill headings on the card, highlighted while the skill is not achieved. */
    skills?: Record<string, (CardRect & { page: CardPage }) | (CardRect & { page: CardPage })[]>;
    unmapped?: { criterionId: string; reason: string }[];
    /** Boxes with no criterion of their own. One with `ticksWith` ticks when all (or, with match "any", one) of those criteria are ticked. */
    extraBoxes?: (CardPoint & { label: string; ticksWith?: string[]; match?: 'all' | 'any' })[];
};
const maps = import.meta.glob<ReportCardMap>('./maps/*.json', { eager: true, import: 'default' });
const byLevel = new Map(Object.values(maps).map(m => [m.level.toLowerCase(), m]));
export const reportCardMap = (levelId: string) => byLevel.get(levelId.toLowerCase());

/** Successful marks needed on one criterion before its box is ticked, matching the 3 successful attempts that complete a skill. */
export const CRITERION_TICK_THRESHOLD = 3;

// Build the two ordered indexes once from the shipped curriculum. Never cache
// participant data or return a mutable reference to a shared list.
function indexChildren(ids: string[]) {
    const index = new Map<string, string[]>();
    for (const id of ids) {
        const parent = id.slice(0, id.lastIndexOf(':'));
        const children = index.get(parent);
        if (children) children.push(id);
        else index.set(parent, [id]);
    }
    return index;
}
const skillsByLevel = indexChildren(Object.keys(curriculum.skills));
const criteriaBySkill = indexChildren(Object.keys(curriculum.criteria));
export const levelSkills = (levelId: string) => skillsByLevel.get(levelId)?.slice() ?? [];
export const skillCriteria = (skillId: string) => criteriaBySkill.get(skillId)?.slice() ?? [];

type ReportCardMarks = { ticked: Set<string>; completeSkills: Set<string>; levelComplete: boolean };
// Older attempts are translated into the current curriculum before counting.
// Three successes on a skill also tick all of its individual criteria.
export function reportCardMarks(
    records: ResultRecord[],
    levelId: string,
    curriculumVersion: string,
): ReportCardMarks {
    const skillSuccess = new Map<string, number>();
    const criterionSuccess = new Map<string, number>();
    for (const record of toCurrentRecords(records)) {
        if (record.deleted || record.kind !== 'attempt' || record.curriculumVersion !== curriculumVersion) continue;
        const { skillId, results } = record.payload;
        if (!skillId?.startsWith(`${levelId}:`)) continue;

        if (record.success) skillSuccess.set(skillId, (skillSuccess.get(skillId) ?? 0) + 1);
        for (const { subskillId, status } of results ?? []) {
            if (status === 'successful') {
                criterionSuccess.set(subskillId, (criterionSuccess.get(subskillId) ?? 0) + 1);
            }
        }
    }

    const skills = skillsByLevel.get(levelId) ?? [];
    const completeSkills = new Set<string>();
    const ticked = new Set<string>();
    for (const skillId of skills) {
        const complete = (skillSuccess.get(skillId) ?? 0) >= CRITERION_TICK_THRESHOLD;
        if (complete) completeSkills.add(skillId);
        for (const criterionId of criteriaBySkill.get(skillId) ?? []) {
            if (complete || (criterionSuccess.get(criterionId) ?? 0) >= CRITERION_TICK_THRESHOLD) {
                ticked.add(criterionId);
            }
        }
    }
    return {
        ticked,
        completeSkills,
        levelComplete: skills.length > 0 && completeSkills.size === skills.length,
    };
}

export function recommendedNextLevel(map: ReportCardMap, levelComplete: boolean) {
    const current = map.nextLevel.find(option => option.level.toLowerCase() === map.level.toLowerCase());
    return levelComplete ? map.nextLevel.find(option => option !== current) : current;
}
const levelKey = (level: string) => level.toLowerCase().replace(/[^a-z0-9]/g, '');

function nextLevelMark(
    map: ReportCardMap,
    levelComplete: boolean,
    outcome?: Outcome,
): { box?: ReportCardMap['nextLevel'][number]; text?: CardPoint & { level: string; name: string } } {
    const override = outcome?.nextLevel;
    if (!override) return { box: recommendedNextLevel(map, levelPassed(levelComplete, outcome)) };
    const box = map.nextLevel.find(option => levelKey(option.level) === levelKey(override));
    if (box) return { box };

    // The chosen level has no printed box. Write it one and a half box
    // spacings below the last option, using a 4% gap for a single box.
    const last = map.nextLevel.at(-1);
    const before = map.nextLevel.at(-2);
    if (!last) return {};
    const gap = before && before.page === last.page && last.y > before.y ? last.y - before.y : 4;
    const round = (v: number) => Math.round(v * 100) / 100;
    return {
        text: {
            page: last.page,
            x: round(last.x - 1.2),
            y: round(last.y + gap * 1.5),
            level: override,
            name: levelName(override),
        },
    };
}

// An outcome override changes the recommendation. Skill marks still come from attempts.
export type ReportCardPrint = {
    map: ReportCardMap;
    participant: string;
    instructor: string;
    date: string;
    session: string;
    marks: ReportCardMarks;
    outcome?: Outcome;
};
export type ReportCardPaper = 'blank' | 'preprinted';
const esc = (v: string) =>
    v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const at = (p: CardPoint) => `left:${p.x}%;top:${p.y}%`;

type ExtraBox = NonNullable<ReportCardMap['extraBoxes']>[number];

function linkedTicked(box: ExtraBox, ticked: Set<string>) {
    if (!box.ticksWith?.length) return false;
    const checked = (id: string) => ticked.has(id);
    return box.match === 'any' ? box.ticksWith.some(checked) : box.ticksWith.every(checked);
}

// Some cards print just a subset of the criteria for a skill. Only the
// printed criteria count when deciding whether its heading needs shading.
function skillAchieved(map: ReportCardMap, skillId: string, marks: ReportCardMarks) {
    const onCard = Object.keys(map.criteria).filter(id => id.startsWith(`${skillId}:`));
    return onCard.length ? onCard.every(id => marks.ticked.has(id)) : marks.completeSkills.has(skillId);
}

// Offsets are in millimetres. Stretch is a percentage around the horizontal centre.
export type ReportCardAlign = {
    frontX: number;
    frontY: number;
    insideX: number;
    insideY: number;
    stretch: number;
};
type ReportCardContent = {
    frontPage?: boolean;
    checkMarks?: boolean;
    highlight?: boolean;
    align?: ReportCardAlign;
};

function highlightAreas({ map, marks }: ReportCardPrint, side: CardPage) {
    const areas = new Map<string, string>();
    function add(rect: CardRect | undefined, kind: string, id: string) {
        if (!rect) return;
        const { x, y, w, h } = rect;
        // Two criteria may share a printed area. Shading it twice would darken it.
        const key = `${x}:${y}:${w}:${h}`;
        if (areas.has(key)) return;
        const style = `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
        areas.set(key, `<span class="rc-hl" data-${kind}="${esc(id)}" style="${style}"></span>`);
    }

    for (const [id, point] of Object.entries(map.criteria)) {
        if (point.page === side && !marks.ticked.has(id)) add(point.highlight, 'hl-criterion', id);
    }
    for (const box of map.extraBoxes ?? []) {
        if (box.page === side && box.ticksWith?.length && !linkedTicked(box, marks.ticked)) {
            add(box.highlight, 'hl-linked', box.ticksWith.join(' '));
        }
    }
    for (const [id, value] of Object.entries(map.skills ?? {})) {
        for (const rect of Array.isArray(value) ? value : [value]) {
            if (rect.page === side && !skillAchieved(map, id, marks)) add(rect, 'hl-skill', id);
        }
    }
    return [...areas.values()].join('');
}

function printedMarks({ map, marks, outcome }: ReportCardPrint, side: CardPage) {
    const ticks: string[] = [];
    for (const [id, point] of Object.entries(map.criteria)) {
        if (point.page !== side || !marks.ticked.has(id)) continue;
        ticks.push(`<span class="rc-tick" data-criterion="${esc(id)}" style="${at(point)}">✓</span>`);
    }
    for (const box of map.extraBoxes ?? []) {
        if (box.page !== side || !box.ticksWith || !linkedTicked(box, marks.ticked)) continue;
        const ids = esc(box.ticksWith.join(' '));
        ticks.push(`<span class="rc-tick" data-linked="${ids}" style="${at(box)}">✓</span>`);
    }
    const { box, text } = nextLevelMark(map, marks.levelComplete, outcome);
    if (box?.page === side) {
        ticks.push(`<span class="rc-tick rc-next" data-next-level="${esc(box.level)}" style="${at(box)}">✓</span>`);
    }
    if (text?.page === side) {
        ticks.push(`<span class="rc-field rc-next-text" data-next-level-text="${esc(text.level)}" style="${at(text)}">${esc(text.name)}</span>`);
    }
    return ticks.join('');
}

function printedFields(card: ReportCardPrint, side: CardPage) {
    const fields: string[] = [];
    for (const name of ['participant', 'instructor', 'date', 'session'] as const) {
        const point = card.map.fields[name];
        if (point?.page !== side) continue;
        fields.push(`<span class="rc-field" data-field="${name}" style="${at(point)}">${esc(card[name])}</span>`);
    }
    return fields.join('');
}

// Firefox reserves printer margins. Centre the full-size sheet in that
// space and clip its edges so marks still line up with preprinted boxes.
export function buildReportCardHtml(
    cards: ReportCardPrint[],
    {
        paper,
        imageBase,
        title,
        highlight = false,
        frontPage = true,
        checkMarks = true,
        align,
    }: { paper: ReportCardPaper; imageBase: string; title: string } & ReportCardContent,
) {
    const num = (v: number) => (Number.isFinite(v) ? v : 0);
    const sheetStyle = (side: CardPage) => {
        if (!align) return '';
        const x = num(side === 'outside' ? align.frontX : align.insideX);
        const y = num(side === 'outside' ? align.frontY : align.insideY);
        const scale = (num(align.stretch) || 100) / 100;
        return x || y || scale !== 1 ? ` style="transform:translate(${x}mm,${y}mm) scaleX(${scale})"` : '';
    };
    const page = (card: ReportCardPrint, side: CardPage) => {
        const scan = paper === 'blank' ? `<img class="rc-scan" alt="" src="${esc(imageBase + card.map.images[side])}">` : '';
        const areas = highlight ? highlightAreas(card, side) : '';
        const fields = printedFields(card, side);
        const ticks = checkMarks ? printedMarks(card, side) : '';
        const sheet = `<div class="rc-sheet"${sheetStyle(side)}>${scan}${areas}${fields}${ticks}</div>`;
        return `<section class="rc-page" data-level="${esc(card.map.level)}" data-side="${side}">${sheet}</section>`;
    };

    // Print each pair together for short-edge duplex printing.
    const pages = cards.flatMap(card => frontPage
        ? [page(card, 'outside'), page(card, 'inside')]
        : [page(card, 'inside')]);
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:11in 8.5in;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
.rc-page{position:relative;width:11in;height:8.5in;overflow:hidden;break-after:page;page-break-after:always}
.rc-page:last-child{break-after:auto;page-break-after:auto}
.rc-sheet{position:absolute;left:50%;top:50%;width:11in;height:8.5in;margin:-4.25in 0 0 -5.5in}
@supports (-moz-appearance:none){@media print{html,body{height:100%}.rc-page{width:100%;height:100%}}}
.rc-scan{position:absolute;inset:0;width:100%;height:100%}
.rc-hl{position:absolute;background:rgba(255,222,0,.45);mix-blend-mode:multiply;border-radius:2px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.rc-tick{position:absolute;transform:translate(-45%,-58%);font:700 0.26in/1 Arial,sans-serif;color:#0b2a8a}
.rc-field{position:absolute;transform:translate(0.06in,-55%);font:600 11pt/1 Arial,sans-serif;color:#0b2a8a;white-space:nowrap}
@media screen{body{background:#666}.rc-page{margin:0.25in auto;background:#fff;box-shadow:0 2px 8px #0006}}
</style></head><body>${pages.join('')}</body></html>`;
}

function waitForScan(image: HTMLImageElement) {
    if (image.complete) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => {
            reject(new Error(`Report card scan did not load: ${image.getAttribute('src')}`));
        }, { once: true });
    });
}

/** Writes the cards into an already-open window, waits for the scans, then opens the print dialog. */
export async function printReportCards(html: string, printWindow: Window, timeoutMs = 20_000) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    const images = [...printWindow.document.images];
    await Promise.race([
        Promise.all(images.map(waitForScan)),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Report card scans took too long to load.')), timeoutMs),
        ),
    ]);
    printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true });
    printWindow.focus();
    printWindow.print();
}

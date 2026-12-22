import manifest from './completedPrintMap.json';
import type { AttendancePrintRoster, AttendancePrintStudent } from './types';
import { handMarkSvg, handTextSvg } from './handMarks';
import { levelCode, levelResult } from '../../curriculum/progression/levelProgression';
import { currentFromColumns } from '../../curriculum/results/translate';

// The printed columns still use the previous curriculum. Decide completion
// using current skills, but draw each check in its original printed column.
export const COMPLETED_PRINT_CURRICULUM_VERSION = manifest.curriculumVersion;
export type CompletedPrintColumn = {
    cellIndex: number;
    heading: string;
    skillIds: string[];
    aggregation: 'all' | 'any';
};
const mappings = manifest.levels as Record<string, CompletedPrintColumn[]>;
const clean = (value: string) => value.replace(/\s+/g, ' ').trim();

// A shared column earns as many checks as its strongest skill for "any",
// or its weakest required skill for "all". Never sum distinct skills.
export function earnedChecks(column: CompletedPrintColumn, attempts: Record<string, number>): number {
    if (!column.skillIds.length) return 0;
    const counts = column.skillIds.map(id => Math.min(3, Math.max(0, Math.floor(attempts[id] || 0))));
    return column.aggregation === 'any' ? Math.max(...counts) : Math.min(...counts);
}

export function validateCompletedRoster(roster: AttendancePrintRoster, template: string): void {
    const { completed } = roster;
    if (!completed) return;
    if (completed.unresolvedConflicts)
        throw new Error('Resolve result conflicts before printing completed sheets.');
    if (completed.curriculumVersion !== manifest.curriculumVersion)
        throw new Error('These results use a different curriculum. Review the curriculum before printing.');
    if (!mappings[template]?.length)
        throw new Error('Choose the swimmer’s assessed curriculum sheet for completed printing.');
    const ids = new Set<string>();
    for (const student of roster.students) {
        if (!student.name.trim() || !student.enrollmentId || !student.results)
            throw new Error('Resolve every student from the local roster before printing completed sheets.');
        if (ids.has(student.enrollmentId))
            throw new Error('A student identity occurs twice in the completed sheet.');
        ids.add(student.enrollmentId);
        const counts = [
            ...Object.values(student.results.successfulAttempts),
            ...Object.values(student.results.currentAttempts ?? {}),
        ];
        if (counts.some(count => !Number.isInteger(count) || count < 0)) {
            throw new Error('Invalid saved skill progress.');
        }
        const override = student.results.outcome?.nextLevel;
        if (override !== undefined) {
            try {
                levelCode(override);
            } catch {
                throw new Error(`“${override}” is not a level that can be written in Register in.`);
            }
        }
        for (const [date, value] of Object.entries(student.results.attendance)) {
            if (!completed.lessonDates.includes(date) || !['present', 'absent', 'unmarked'].includes(value)) {
                throw new Error('Attendance does not match the selected lesson dates.');
            }
        }
    }

    const { lessonDates } = completed;
    if (!lessonDates.length || new Set(lessonDates).size !== lessonDates.length || !lessonDates.every(validDate)) {
        throw new Error('Completed sheets need valid, unique lesson dates.');
    }
}

function validDate(date: string) {
    // Parsing alone accepts rollover dates such as February 30.
    return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date;
}

function drawSkillChecks(cell: HTMLElement, count: number, seed: string) {
    cell.style.position = 'relative';
    const marks = cell.ownerDocument.createElement('span');
    marks.className = 'hand-checks';
    marks.dataset.count = String(count);
    for (let mark = 0; mark < count; mark += 1) {
        marks.append(handMarkSvg(cell.ownerDocument, 'check', `${seed}:${mark}`));
    }
    cell.append(marks);
}

function drawOutcome(
    row: HTMLTableRowElement,
    index: number,
    name: 'result' | 'registerIn',
    text: string,
    enrollmentId: string,
) {
    const cell = row.children[index] as HTMLElement | undefined;
    if (index < 0 || !cell) return;
    cell.dataset[name] = text;
    cell.style.position = 'relative';
    const holder = row.ownerDocument.createElement('span');
    holder.className = 'hand-outcome';
    holder.append(handTextSvg(row.ownerDocument, text, `${enrollmentId}:${name}`, { strokeWidth: ATTENDANCE_STROKE }));
    cell.append(holder);
}

function drawAttendance(
    row: HTMLTableRowElement,
    attendance: NonNullable<AttendancePrintStudent['results']>['attendance'],
    enrollmentId: string,
) {
    for (const slot of row.querySelectorAll<HTMLElement>('[data-date]')) {
        const date = slot.dataset.date!;
        const status = attendance[date];
        if (status !== 'present' && status !== 'absent') continue;
        slot.dataset.attendance = status;
        const letter = status === 'present' ? 'P' : 'A';
        const mark = handMarkSvg(row.ownerDocument, letter, `${enrollmentId}:${date}`, { strokeWidth: ATTENDANCE_STROKE });
        mark.classList.add('hand-attendance');
        slot.append(mark);
    }
}

export function fillCompletedMarks(root: HTMLElement, roster: AttendancePrintRoster, template: string): void {
    if (!roster.completed) return;
    validateCompletedRoster(roster, template);
    const header = root.querySelector('#student-rows');
    if (!header) return; // Back page retains the historical requirements verbatim.
    const columns = mappings[template];
    const {
        attendance: showAttendance = true,
        skillChecks = true,
        completion = true,
        highlights = false,
    } = roster.completed.options ?? {};
    for (const column of columns) {
        if (clean(header.children[column.cellIndex]?.textContent || '') !== column.heading)
            throw new Error('The attendance template changed. Regenerate and review its curriculum mapping.');
    }
    // Result and registration columns move between templates. Locate them
    // by their printed headings, leaving missing columns untouched.
    const headings = [...header.children].map(cell => clean(cell.textContent || '').toLowerCase());
    const resultIndex = headings.findIndex(text => text.startsWith('result'));
    const registerIndex = headings.findIndex(text => text.startsWith('register in'));

    const rows = root.querySelectorAll<HTMLTableRowElement>('[data-generated-attendance-row]');
    rows.forEach((row, index) => {
        const student = roster.students[index];
        // validateCompletedRoster checked each student's identity and results.
        const id = student.enrollmentId!;
        const results = student.results!;
        const hideResult = results.outcome?.hideResult;
        row.dataset.enrollmentId = id;

        for (const column of columns) {
            const cell = row.children[column.cellIndex] as HTMLElement;
            const count = earnedChecks(column, results.successfulAttempts);
            cell.dataset.earnedChecks = String(count);
            if (highlights && !hideResult && column.skillIds.length && count < 3) {
                // Add shading first so the pen strokes stay visible above it.
                cell.style.position = 'relative';
                const shade = root.ownerDocument.createElement('span');
                shade.className = 'hand-highlight';
                cell.append(shade);
            }
            if (count && skillChecks) drawSkillChecks(cell, count, `${id}:${column.cellIndex}`);
        }

        // Hidden outcomes suppress recommendations and shading. The instructor
        // can still print attendance and the individual checks already earned.
        if (completion && !hideResult) {
            const attempts = results.currentAttempts ?? currentFromColumns(results.successfulAttempts);
            const outcome = levelResult(template, attempts, results.outcome);
            drawOutcome(row, resultIndex, 'result', outcome.result, id);
            drawOutcome(row, registerIndex, 'registerIn', outcome.registerIn, id);
        }
        if (showAttendance) drawAttendance(row, results.attendance, id);
    });
}

// P and A need heavier strokes to stay legible over the grey day labels.
export const ATTENDANCE_STROKE = 13;

/** Sizes and places the pen marks inside their cells; part of the print document's stylesheet. */
export const HAND_MARK_CSS = `
.hand-checks{position:absolute;inset:6% 8%;display:flex;flex-direction:column;align-items:center;justify-content:space-evenly;pointer-events:none}
.hand-checks .hand-mark{width:78%;height:30%;flex:0 0 30%;overflow:visible}
.hand-checks .hand-mark:nth-child(2){transform:translateX(8%)}
.hand-checks .hand-mark:nth-child(3){transform:translateX(-5%)}
/* The hidden copy of a completed row's [Day n] line (templateDom): out of flow over the visible text and as
   wide as the name cell's content plus its 1px padding each side, so it wraps where the text does unless the
   text only just fits. */
.hand-days{position:absolute;width:100%;visibility:hidden;pointer-events:none}
.hand-slot{position:relative}
.hand-slot::before{content:attr(data-label)}
.hand-attendance{visibility:visible;position:absolute;left:50%;top:-0.62em;width:1.9em;height:1.9em;margin-left:-0.95em;overflow:visible;pointer-events:none}
.hand-outcome{position:absolute;inset:22% 8%;display:flex;align-items:center;justify-content:center;pointer-events:none}
.hand-outcome .hand-mark{width:100%;height:100%;max-height:2.4em}
.hand-highlight{position:absolute;inset:0;background:rgba(255,222,0,.45);mix-blend-mode:multiply;pointer-events:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.hand-mark{-webkit-print-color-adjust:exact;print-color-adjust:exact}
`;

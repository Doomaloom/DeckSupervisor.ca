import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import planningLevels from '../../workflows/swimming/curriculum/planning/lessonSkills.json';
import { buildAttendancePrintDocument } from './buildAttendancePrintDocument';
import { ATTENDANCE_STROKE, COMPLETED_PRINT_CURRICULUM_VERSION, earnedChecks } from './completedAttendance';
import manifest from './completedPrintMap.json';
import curriculum from '../../workflows/swimming/curriculum/results/curriculum.json';
import { LEGACY_ATTENDANCE_TEMPLATE_KEYS, loadAttendanceTemplate } from './templateRegistry';
import { extractAttendanceTemplateSections } from './templateDom';
import type { AttendancePrintRoster } from './types';
const roster = (): AttendancePrintRoster => ({
    code:'001', level:'Splash1', serviceName:'Splash 1', time:'09:00', instructor:'Alex', location:'Pool', schedule:'Mon 2026-09-07',
    completed:{curriculumVersion:COMPLETED_PRINT_CURRICULUM_VERSION, lessonDates:['2026-09-07','2026-09-14','2026-09-21']},
    students:[{name:'Avery <Test>', enrollmentId:'enrollment-1', results:{attendance:{'2026-09-07':'present','2026-09-14':'absent'},successfulAttempts:{'Splash1:1':1,'Splash1:2':2,'Splash1:3':4}}}],
});
const slots = (row: Element) => [...row.querySelectorAll<HTMLElement>('[data-date]')].map(slot => `${slot.dataset.date}:${slot.querySelector('svg')?.dataset.mark ?? ''}`);
describe('completed historical attendance sheets', () => {
    it('fills earned checks and dated attendance safely, leaves administrative fields blank', async () => {
        const document = await buildAttendancePrintDocument({template:'Splash1', roster:roster()});
        const row = document.querySelector('[data-generated-attendance-row]')!;
        // Checks are pen strokes over the blank cell, never typed characters.
        expect([...row.querySelectorAll('[data-earned-checks]')].slice(0,4).map(cell => cell.querySelectorAll('svg[data-mark="check"]').length)).toEqual([1,2,3,0]);
        expect([...row.querySelectorAll('[data-earned-checks]')].slice(0,4).map(cell => cell.textContent?.trim())).toEqual(['','','','']);
        expect(row.textContent).toContain('Avery <Test>');
        expect(row.querySelector('test')).toBeNull();
        // The blank sheet's A/P prompt and [Day n] slots stay; P and A are written over the slot of each lesson date.
        expect(row.textContent).toContain('Absent/Present');
        expect(row.textContent).toContain(Array.from({length:14},(_,d)=>`[Day ${d+1}]`).join(' '));
        expect(slots(row)).toEqual(['2026-09-07:P','2026-09-14:A','2026-09-21:']);
        expect([...row.querySelectorAll('[data-date] svg path')].every(path => path.getAttribute('stroke-width') === String(ATTENDANCE_STROKE))).toBe(true);
        expect(row.children[1].textContent?.trim()).toBe('');
        expect(document.querySelector('#start_time')?.textContent).toBe('2026-09-07 09:00');
        expect(document.querySelector('[data-page-kind="attendance-back"]')?.textContent).toContain('Foot-first entry');
    });
    it('writes C and the next level for a swimmer who completed every skill three times, I and the same level otherwise', async () => {
        const r = roster();
        const splash1 = Object.keys(curriculum.skills as Record<string, string>).filter(id => id.startsWith('Splash1:'));
        r.students.push({name:'Done Swimmer', enrollmentId:'enrollment-2', results:{attendance:{}, successfulAttempts:{}, currentAttempts:Object.fromEntries(splash1.map(id => [id, 3]))}});
        const document = await buildAttendancePrintDocument({template:'Splash1', roster:r});
        const outcome = (row: Element) => [...row.querySelectorAll('svg[data-mark="text"]')].map(svg => svg.getAttribute('data-text'));
        const rows = [...document.querySelectorAll('[data-generated-attendance-row]')];
        expect(outcome(rows[0])).toEqual(['I', 'S1']);
        expect(outcome(rows[1])).toEqual(['C', 'S2A']);
        expect((rows[1].querySelector('[data-result]') as HTMLElement).dataset.result).toBe('C');
    });
    it('writes C for a swimmer the instructor passed and the overridden next level, without adding skill checks', async () => {
        const r = roster();
        r.students.push({name:'Passed Swimmer', enrollmentId:'enrollment-2', results:{attendance:{}, successfulAttempts:{'Splash1:1':1}, currentAttempts:{}, outcome:{pass:true}}});
        r.students.push({name:'Skipping Swimmer', enrollmentId:'enrollment-3', results:{attendance:{}, successfulAttempts:{}, currentAttempts:{}, outcome:{nextLevel:'Splash3'}}});
        const document = await buildAttendancePrintDocument({template:'Splash1', roster:r});
        const outcome = (row: Element) => [...row.querySelectorAll('svg[data-mark="text"]')].map(svg => svg.getAttribute('data-text'));
        const rows = [...document.querySelectorAll('[data-generated-attendance-row]')];
        expect(outcome(rows[1])).toEqual(['C', 'S2A']);
        expect(outcome(rows[2])).toEqual(['I', 'S3']);
        expect([...rows[1].querySelectorAll('[data-earned-checks]')].map(cell => cell.querySelectorAll('svg[data-mark="check"]').length).reduce((a, b) => a + b, 0)).toBe(1);
        r.students[2].results!.outcome = {nextLevel:'Nowhere'};
        await expect(buildAttendancePrintDocument({template:'Splash1', roster:r})).rejects.toThrow('is not a level that can be written in Register in');
    });
    it('derives the level result from the column counts when a roster has no current-skill counts', async () => {
        const r = roster();
        const columns = (manifest.levels as Record<string, {skillIds: string[]}[]>).Splash1.flatMap(column => column.skillIds);
        r.students.push({name:'Done Swimmer', enrollmentId:'enrollment-2', results:{attendance:{}, successfulAttempts:Object.fromEntries(columns.map(id => [id, 3]))}});
        const document = await buildAttendancePrintDocument({template:'Splash1', roster:r});
        const rows = [...document.querySelectorAll('[data-generated-attendance-row]')];
        expect((rows[1].querySelector('[data-result]') as HTMLElement).dataset.result).toBe('C');
        expect((rows[0].querySelector('[data-result]') as HTMLElement).dataset.result).toBe('I');
    });
    it('blocks unresolved names, conflicts, unknown curriculum, or wrong lesson attendance', async () => {
        for (const change of [
            (r:AttendancePrintRoster) => {r.students[0].enrollmentId = undefined;},
            (r:AttendancePrintRoster) => {r.completed!.unresolvedConflicts = true;},
            (r:AttendancePrintRoster) => {r.completed!.curriculumVersion = 'unknown';},
            (r:AttendancePrintRoster) => {r.students[0].results!.attendance['2026-01-01'] = 'present';},
        ]) { const r=roster(); change(r); await expect(buildAttendancePrintDocument({template:'Splash1',roster:r})).rejects.toThrow(); }
        await expect(buildAttendancePrintDocument({template:'SplashPrivate',roster:roster()})).rejects.toThrow('assessed curriculum');
    });
    it('repeats complete sheets only for long sessions, never for a large class', async () => {
        const r=roster(); r.students=Array.from({length:30},(_,i)=>({...r.students[0],enrollmentId:`e${i}`}));
        r.completed!.lessonDates=Array.from({length:15},(_,i)=>`2026-09-${String(i+1).padStart(2,'0')}`);
        r.students.forEach(s=>s.results={attendance:{},successfulAttempts:{}});
        const document=await buildAttendancePrintDocument({template:'Splash1',roster:r});
        expect(document.querySelectorAll('[data-page-kind="attendance-front"]')).toHaveLength(2);
        expect(document.querySelectorAll('[data-page-kind="attendance-back"]')).toHaveLength(2);
        expect(document.querySelectorAll('.combined-page')).toHaveLength(0);
        expect(document.querySelectorAll('.print-page:not([data-completed="true"])')).toHaveLength(0);
    });
    const classOf = (count: number, lessonDates = ['2026-09-10','2026-09-17']): AttendancePrintRoster => ({
        code:'98012', level:'Splash7', serviceName:'Splash 7', time:'17:00', instructor:'Alex', location:'Pool', schedule:'Thu 2026-09-10',
        completed:{curriculumVersion:COMPLETED_PRINT_CURRICULUM_VERSION, lessonDates},
        students:Array.from({length:count},(_,i)=>({
            name:`Swimmer ${i+1}`, enrollmentId:`e${i+1}`,
            results:{attendance:{[lessonDates[0]]:i%2?'absent':'present'}, successfulAttempts:{'Splash7:1':i%3+1,'Splash7:2':(i+1)%3}},
        })),
    });
    const fronts = (document: Document) => [...document.querySelectorAll('[data-page-kind="attendance-front"]')].map(page =>
        [...page.querySelectorAll<HTMLElement>('[data-generated-attendance-row]')].map(row => {
            const marks = [...row.querySelectorAll<HTMLElement>('[data-earned-checks]')].map(cell => Number(cell.dataset.earnedChecks));
            return {label: row.querySelector('td strong')!.textContent, id: row.dataset.enrollmentId, marks: marks.slice(0,2), ticks: slots(row).join(' ')};
        }));
    const expected = (n: number, lessonDates = ['2026-09-10','2026-09-17']) => ({
        label:`${n}. Swimmer ${n}`, id:`e${n}`, marks:[(n-1)%3+1, n%3],
        ticks:lessonDates.map((date,d)=>`${date}:${d===0 && date==='2026-09-10' ? ((n-1)%2?'A':'P') : ''}`).join(' '),
    });
    it('keeps every class on one sheet numbered 1 to N with each swimmer\'s results on their row, as the blank sheet does', async () => {
        for (const count of [1, 8, 11, 12, 14, 18, 19, 30]) {
            const document = await buildAttendancePrintDocument({template:'Splash7', roster:classOf(count)});
            expect(fronts(document), `${count} swimmers`).toEqual([Array.from({length:count},(_,i)=>expected(i+1))]);
            expect(document.querySelectorAll('[data-page-kind="attendance-back"]'), `${count} swimmers`).toHaveLength(1);
        }
    });
    it('maps marks by enrolment ID whatever order the roster lists swimmers in', async () => {
        const r = classOf(12); r.students.reverse();
        const rows = fronts(await buildAttendancePrintDocument({template:'Splash7', roster:r}))[0];
        expect(rows.map(row => row.id)).toEqual(Array.from({length:12},(_,i)=>`e${12-i}`));
        rows.forEach((row, i) => expect(row).toEqual({...expected(12-i), label:`${i+1}. Swimmer ${12-i}`}));
    });
    it('repeats the same row numbers on date-continuation sheets', async () => {
        const dates = Array.from({length:15},(_,i)=>`2026-09-${String(i+10).padStart(2,'0')}`);
        const pages = fronts(await buildAttendancePrintDocument({template:'Splash7', roster:classOf(11, dates)}));
        expect(pages.map(rows => rows.map(row => row.label))).toEqual([
            Array.from({length:11},(_,i)=>i+1), Array.from({length:11},(_,i)=>i+1),
        ].map(sheet => sheet.map(n => `${n}. Swimmer ${n}`)));
        expect(pages[0][1]).toEqual(expected(2, dates.slice(0,14)));
        expect(pages[1][10]).toEqual(expected(11, dates.slice(14)));
    });
    it('prints the name cell exactly like the blank sheet, with only the hidden P/A overlay added on completed rows', async () => {
        const completed = await buildAttendancePrintDocument({template:'Splash7', roster:classOf(2)});
        const cell = completed.querySelector('[data-generated-attendance-row] td')!.cloneNode(true) as HTMLElement;
        // The [Day n] text stays one run, as on the blank sheet; the overlay carrying the marks sits beside it.
        const overlay = cell.querySelector('.hand-days')!;
        expect(overlay.nextSibling?.nodeType).toBe(Node.TEXT_NODE);
        expect(overlay.nextSibling?.textContent).toBe(Array.from({length:14},(_,d)=>`[Day ${d+1}]`).join(' '));
        expect(overlay.getAttribute('aria-hidden')).toBe('true');
        expect([...overlay.querySelectorAll<HTMLElement>('.hand-slot')].map(slot => slot.dataset.label)).toEqual(Array.from({length:14},(_,d)=>`[Day ${d+1}]`));
        overlay.remove(); cell.style.removeProperty('position'); if (!cell.getAttribute('style')) cell.removeAttribute('style');
        const r = classOf(2); delete r.completed; r.students.forEach(s => { delete s.results; delete s.enrollmentId; });
        const blank = await buildAttendancePrintDocument({template:'Splash7', roster:r});
        expect(blank.querySelector('[data-generated-attendance-row] td')!.textContent).toContain('Absent/Present');
        expect(blank.querySelector('[data-generated-attendance-row] td [data-day], .hand-days')).toBeNull();
        expect(cell.outerHTML).toBe(blank.querySelector('[data-generated-attendance-row] td')!.outerHTML);
        expect(blank.querySelectorAll('.print-page[data-completed]')).toHaveLength(0);
    });
    it('pairs the levels of a mixed class on one page, as the blank sheets do, but never a date continuation', async () => {
        const items = (r: AttendancePrintRoster) => ['Splash7','Splash6'].map(template => ({template, roster:{...r, level:template}}));
        const blank = classOf(2); delete blank.completed; blank.students.forEach(s => { delete s.results; delete s.enrollmentId; });
        const pages = async (r: AttendancePrintRoster) => [...(await buildAttendancePrintDocument({rosters:items(r)})).querySelectorAll<HTMLElement>('.print-page')].map(page => `${page.dataset.pageKind}${page.classList.contains('combined-page') ? '+' : ''}`);
        expect(await pages(classOf(2))).toEqual(await pages(blank));
        expect(await pages(classOf(2))).toEqual(['attendance-front+', 'attendance-back+']);
        const long = classOf(2, Array.from({length:15},(_,i)=>`2026-09-${String(i+10).padStart(2,'0')}`));
        expect(await pages(long)).toEqual(Array(4).fill(['attendance-front', 'attendance-back']).flat());
    });
    it('numbers blank sheets from 1 in one table for every level template', async () => {
        for (const key of LEGACY_ATTENDANCE_TEMPLATE_KEYS) {
            const r = classOf(20); delete r.completed; r.students.forEach(s => { delete s.results; delete s.enrollmentId; });
            const document = await buildAttendancePrintDocument({template:key, roster:r});
            expect(document.querySelectorAll('[data-page-kind="attendance-front"]'), key).toHaveLength(1);
            expect([...document.querySelectorAll('[data-generated-attendance-row] td strong')].map(cell => cell.textContent), key)
                .toEqual(Array.from({length:20},(_,i)=>`${i+1}. Swimmer ${i+1}`));
        }
    });
    it('uses required minimum and alternative maximum, never sums components', () => {
        const column={cellIndex:1,heading:'group',skillIds:['front','back'],aggregation:'all' as const};
        expect(earnedChecks(column,{front:3,back:1})).toBe(1);
        expect(earnedChecks({...column,aggregation:'any'},{front:3,back:1})).toBe(3);
        expect(earnedChecks(column,{front:3})).toBe(0);
    });
    it('maps every numbered column and curriculum ID in all production templates', async () => {
        const source=resolve(process.cwd(),'../../rec-tablet/src/workflows/swimming/curriculum/catalog-templates-b50c7f987e101b7e.json');
        const catalog=existsSync(source) ? JSON.parse(readFileSync(source,'utf8')) : {levels:planningLevels,version:manifest.curriculumVersion};
        expect(manifest.curriculumVersion).toBe(catalog.version);
        for(const key of LEGACY_ATTENDANCE_TEMPLATE_KEYS) {
            const template=await loadAttendanceTemplate(key);
            const {frontFragment}=extractAttendanceTemplateSections(key,template.html);
            const cells=[...frontFragment.querySelector('#student-rows')!.children];
            const columns=manifest.levels[key];
            const numbered=cells.filter(cell=>/^\d+[a-z]?\s*\./i.test(cell.textContent!.trim()));
            expect(columns.length,key).toBe(numbered.length);
            expect(columns.flatMap(c=>c.skillIds),key).toEqual(catalog.levels.find((l:{id:string})=>l.id===key).skills.map((s:{id:string})=>s.id));
            for(const column of columns) expect(cells[column.cellIndex].textContent!.replace(/\s+/g,' ').trim()).toBe(column.heading);
        }
    });
});

describe('completed sheet content options', () => {
    const build = async (options?: NonNullable<AttendancePrintRoster['completed']>['options']) => {
        const r = roster(); r.students[0].results!.successfulAttempts = {'Splash1:1':1,'Splash1:2':3,'Splash1:3':0}; if (options) r.completed!.options = options;
        const doc = await buildAttendancePrintDocument({template:'Splash1', roster:r});
        return doc.querySelector('[data-generated-attendance-row]')!;
    };
    const cells = (row: Element) => [...row.querySelectorAll<HTMLElement>('[data-earned-checks]')];
    it('prints exactly as before when no options, or only the defaults, are given', async () => {
        const plain = (await build()).outerHTML;
        expect((await build({})).outerHTML).toBe(plain);
        expect((await build({attendance:true, skillChecks:true, completion:true, highlights:false})).outerHTML).toBe(plain);
        expect(plain).not.toContain('hand-highlight');
    });
    it('leaves out the P/A marks, the check strokes, or C/I and the register-in level on request', async () => {
        const noAttendance = await build({attendance:false});
        expect(noAttendance.querySelectorAll('.hand-attendance')).toHaveLength(0);
        expect(noAttendance.querySelectorAll('svg[data-mark="check"]').length).toBeGreaterThan(0);
        expect(noAttendance.querySelectorAll('.hand-outcome')).toHaveLength(2);
        const noChecks = await build({skillChecks:false});
        expect(noChecks.querySelectorAll('svg[data-mark="check"]')).toHaveLength(0);
        expect(noChecks.querySelectorAll('.hand-attendance').length).toBeGreaterThan(0);
        const noCompletion = await build({completion:false});
        expect(noCompletion.querySelectorAll('.hand-outcome')).toHaveLength(0);
        expect(noCompletion.querySelectorAll('svg[data-mark="check"]').length).toBeGreaterThan(0);
    });
    it('shades only mapped skill cells that are not fully complete, keeping the strokes', async () => {
        const row = await build({highlights:true});
        const shaded = [...row.children].map(c => !!c.querySelector(':scope > .hand-highlight'));
        const mapped = new Set(manifest.levels.Splash1.filter(c => c.skillIds.length).map(c => c.cellIndex));
        const expected = [...row.children].map((_, i) => mapped.has(i) && cells(row).find(c => c === row.children[i])!.dataset.earnedChecks !== '3');
        expect(shaded).toEqual(expected);
        expect(shaded.some(Boolean)).toBe(true);
        expect(row.children[0].querySelector('.hand-highlight')).toBeNull();
        expect(cells(row).filter(c => c.dataset.earnedChecks === '3').every(c => !c.querySelector('.hand-highlight'))).toBe(true);
        expect(cells(row).filter(c => c.dataset.earnedChecks === '1')[0].querySelectorAll('svg[data-mark="check"]')).toHaveLength(1);
        const noChecks = await build({highlights:true, skillChecks:false});
        expect(noChecks.querySelectorAll('.hand-highlight')).toHaveLength(shaded.filter(Boolean).length);
    });
    it('leaves the result, register-in level and highlights off a hideResult swimmer only, keeping checks and attendance', async () => {
        const r = roster(); r.completed!.options = {highlights:true, completion:true};
        const done = {attendance:{'2026-09-07':'present' as const}, successfulAttempts:{'Splash1:1':1,'Splash1:2':3,'Splash1:3':0}};
        r.students[0] = {...r.students[0], results:{...done, outcome:{pass:true, nextLevel:'Splash3', hideResult:true}}};
        r.students.push({name:'Other Swimmer', enrollmentId:'enrollment-2', results:{...done}});
        const rows = [...(await buildAttendancePrintDocument({template:'Splash1', roster:r})).querySelectorAll('[data-generated-attendance-row]')];
        expect(rows[0].querySelectorAll('.hand-highlight, .hand-outcome')).toHaveLength(0);
        expect(rows[0].querySelector('[data-result], [data-register-in]')).toBeNull();
        expect(rows[0].querySelectorAll('.hand-checks').length).toBeGreaterThan(0);
        expect(rows[0].querySelectorAll('.hand-attendance').length).toBeGreaterThan(0);
        expect(rows[1].querySelectorAll('.hand-highlight').length).toBeGreaterThan(0);
        expect(rows[1].querySelectorAll('.hand-outcome')).toHaveLength(2);
    });
    it('shades nothing for a swimmer with every skill complete', async () => {
        const r = roster(); r.completed!.options = {highlights:true};
        r.students[0].results!.successfulAttempts = Object.fromEntries(manifest.levels.Splash1.flatMap(c => c.skillIds.map(id => [id, 3])));
        const doc = await buildAttendancePrintDocument({template:'Splash1', roster:r});
        expect(doc.querySelectorAll('.hand-highlight')).toHaveLength(0);
    });
});

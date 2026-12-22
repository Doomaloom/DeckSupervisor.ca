import { expect, it, vi } from 'vitest';
import { batchPrintTarget } from '../classViews';
import type { ClassView } from '../resultsTypes';
import { resolvePrintSelection } from './printSelection';

function view(code: string, instructor: string): ClassView {
    return {
        code,
        instructor,
        title: 'Splash 1',
        serviceName: 'Splash 1',
        course: { classId: code, sourceId: code, instructorId: instructor, swimmers: [], lessonDates: [] },
    };
}

const first = view('101', 'Alex');
const second = view('102', 'Alex');
const other = view('103', 'Jordan');
const classes = [first, second, other];

it('keeps only classes both selected and still assigned when the print dialog updates', () => {
    const request = batchPrintTarget(classes, [first, second], 'Alex');
    const full = resolvePrintSelection(request, classes, vi.fn());
    expect(full?.dialog.name).toBe('Alex (2 classes)');
    const reduced = resolvePrintSelection(request, [second, other], vi.fn());
    expect(reduced?.classes).toEqual([second]);
    expect(reduced?.dialog.name).toBe('Alex (1 class)');
    expect(resolvePrintSelection(request, [other], vi.fn())).toBeNull();
});

it('keeps the filtered title when a search excludes some of the selected instructor’s classes', () => {
    const request = batchPrintTarget(classes, [first], 'Alex');
    const selected = resolvePrintSelection(request, classes, vi.fn());
    expect(selected?.dialog.name).toBe('Filtered classes (1 class)');
    expect(selected?.printLabel).toBe('filtered classes');
    expect(selected?.classes).toEqual([first]);
});

it('does not look up the swimmer’s name after the selected class disappears', () => {
    const nameFor = vi.fn();
    const request = { kind: 'student' as const, classId: '101', enrollmentId: 'swimmer' };
    expect(resolvePrintSelection(request, [second, other], nameFor)).toBeNull();
    expect(nameFor).not.toHaveBeenCalled();
});

import type { PrintTarget } from '../modals/PrintOptionsModal';
import type { ClassView, PrintFor } from '../resultsTypes';

export type PrintSelection = {
    request: PrintFor;
    classes: ClassView[];
    dialog: PrintTarget;
    printLabel: string;
};

/** Keep the original selection across filter changes, but drop classes the user can no longer see. */
export function resolvePrintSelection(
    request: PrintFor | null,
    available: ClassView[],
    nameFor: (enrollmentId: string) => string,
): PrintSelection | null {
    if (!request) return null;
    const classes = request.kind === 'batch'
        ? available.filter(view => request.classIds.includes(view.course.classId))
        : available.filter(view => view.course.classId === request.classId);
    const first = classes[0];
    if (!first) return null;

    if (request.kind === 'student') {
        const name = nameFor(request.enrollmentId);
        return {
            request,
            classes,
            printLabel: name,
            dialog: { kind: 'student', name, details: `${first.title} · ${first.code}` },
        };
    }
    if (request.kind === 'class') {
        return {
            request,
            classes,
            printLabel: first.code,
            dialog: { kind: 'class', name: first.title, details: first.code },
        };
    }
    return {
        request,
        classes,
        printLabel: request.label,
        dialog: { kind: 'batch', name: batchName(request.label, classes.length) },
    };
}

function batchName(label: string, count: number) {
    if (label === 'all instructors') return `All classes (${count})`;
    const title = label === 'filtered classes' ? 'Filtered classes' : label;
    return `${title} (${count} ${count === 1 ? 'class' : 'classes'})`;
}

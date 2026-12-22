import type * as api from '../../../lib/api/results/results';
import type {
    AttendancePrintItem,
    CompletedPrintOptions,
} from '../../../workflows/swimming/print/attendance/types';
import { findCurriculumLevel } from '../../../workflows/swimming/curriculum/planning/lessonSkills';
import type { LocalIdentity } from '../identity/identity';
import {
    CURRENT_CURRICULUM_VERSION,
    PREVIOUS_CURRICULUM_VERSION,
    successfulByCurrentSkill,
    columnSuccesses,
} from '../../../workflows/swimming/curriculum/results/translate';
import { COMPLETED_PRINT_CURRICULUM_VERSION } from '../../../workflows/swimming/print/attendance/completedAttendance';
import {
    reportCardMap,
    reportCardMarks,
    type ReportCardMap,
    type ReportCardPrint,
} from '../../../workflows/swimming/report-cards/reportCards';
import { hasOutcome, outcomeOf } from '../assessment/outcomes';

type CompletedSwimmer = { enrollmentId: string; local?: LocalIdentity };
export type CompletedClassInput = {
    instructor?: string;
    course: api.ResultCourse;
    swimmers: CompletedSwimmer[];
    data: api.Results;
};

type NamedSwimmer = CompletedSwimmer & { local: LocalIdentity };

function completedStudent({ enrollmentId, local }: NamedSwimmer, records: api.ResultRecord[]) {
    const attendance: Record<string, 'present' | 'absent' | 'unmarked'> = {};
    const swimmerRecords = records.filter(record => record.enrollmentId === enrollmentId);
    for (const record of swimmerRecords) {
        if (record.kind === 'attendance' && record.payload.status) {
            attendance[record.lessonDate] = record.payload.status;
        }
    }

    // Current skills decide completion. The printed sheet still uses the
    // previous curriculum's columns, so keep both sets of counts.
    const currentAttempts = successfulByCurrentSkill(swimmerRecords);
    const outcome = outcomeOf(swimmerRecords, enrollmentId);
    return {
        name: local.name,
        enrollmentId,
        results: {
            attendance,
            successfulAttempts: columnSuccesses(currentAttempts),
            currentAttempts,
            ...(hasOutcome(outcome) ? { outcome } : {}),
        },
    };
}

/** Builds one class's completed sheets, or throws the reason it cannot print yet. Swimmers arrive in blank-sheet order. */
export function buildCompletedClass(
    { course, swimmers, data, instructor }: CompletedClassInput,
    options?: CompletedPrintOptions,
): AttendancePrintItem[] {
    assertNoConflicts({ course, data });
    requireNames(swimmers);
    const accepted = data.records.filter(r => r.classId === course.classId && !r.deleted);
    const hasSupportedResults = accepted.some(record =>
        record.curriculumVersion === CURRENT_CURRICULUM_VERSION ||
        record.curriculumVersion === PREVIOUS_CURRICULUM_VERSION,
    );
    if (!hasSupportedResults) {
        throw new Error('Completed printing needs submitted results from the current or previous curriculum version.');
    }

    // Mixed classes need one sheet per level, each in blank-sheet order.
    const groups = new Map<string, NamedSwimmer[]>();
    for (const swimmer of swimmers) {
        const level = findCurriculumLevel(swimmer.local.level);
        if (!level) throw new Error(`Choose a supported curriculum level for ${swimmer.local.name}.`);
        const group = groups.get(level.id);
        if (group) group.push(swimmer);
        else groups.set(level.id, [swimmer]);
    }
    return [...groups].map(([template, group]) => {
        const info = group[0].local.course;
        // Prefer the full CSV time range. A tablet package can contain only the start time.
        const csv = info.students.find(s => s.time);
        return {
            template,
            roster: {
                code: info.code,
                level: template,
                serviceName: info.name,
                time: csv?.time ?? info.startTime,
                instructor: info.instructor || instructor || '',
                location: csv?.location ?? info.location,
                schedule: course.lessonDates.join(', '),
                completed: {
                    curriculumVersion: COMPLETED_PRINT_CURRICULUM_VERSION,
                    lessonDates: course.lessonDates,
                    ...(options ? { options } : {}),
                },
                students: group.map(swimmer => completedStudent(swimmer, accepted)),
            },
        };
    });
}

// Show a short reason in the batch list and a full error for an individual card.
type SkippedSwimmer = { name: string; reason: string; error: string };
/** `swimmers` (report cards only) lists, per class that still printed, the swimmers who were left out of it. */
export type PrintBatch<T> = {
    items: T[];
    printed: string[];
    skipped: { label: string; reason: string }[];
    swimmers?: { label: string; skipped: SkippedSwimmer[] }[];
};
// One class can fail independently of the others in a print job.
export function buildBatch<I extends { label: string }, T>(
    classes: I[],
    build: (c: I) => T[] | { items: T[]; skippedSwimmers: SkippedSwimmer[] },
): PrintBatch<T> {
    const batch: PrintBatch<T> = { items: [], printed: [], skipped: [] };
    for (const c of classes) {
        try {
            const out = build(c);
            const items = Array.isArray(out) ? out : out.items;
            batch.items.push(...items);
            batch.printed.push(c.label);
            if (!Array.isArray(out) && out.skippedSwimmers.length)
                (batch.swimmers ??= []).push({ label: c.label, skipped: out.skippedSwimmers });
        } catch (e) {
            batch.skipped.push({ label: c.label, reason: e instanceof Error ? e.message : String(e) });
        }
    }
    return batch;
}
export const buildCompletedBatch = (
    classes: (CompletedClassInput & { label: string })[],
    options?: CompletedPrintOptions,
) => buildBatch(classes, c => buildCompletedClass(c, options));

/** Unresolved conflicts of the class block every kind of printing. */
const assertNoConflicts = ({ course, data }: Pick<CompletedClassInput, 'course' | 'data'>) => {
    if (data.conflicts.some(c => !c.resolved && c.operation.classId === course.classId))
        throw new Error('Resolve this class’s conflicts before printing.');
};
// A sheet needs a name on every row. Individual report cards can skip
// an unresolved swimmer and list the reason alongside the printed cards.
function requireNames(swimmers: CompletedSwimmer[]): asserts swimmers is NamedSwimmer[] {
    if (!swimmers.length || swimmers.some(swimmer => !swimmer.local)) {
        throw new Error('Load and reconcile every student name before printing.');
    }
}

type ReportCardClass = { items: ReportCardPrint[]; skippedSwimmers: SkippedSwimmer[] };
// Individual cards use each swimmer’s assessed level. Only an unresolved
// class conflict or an entirely unprintable class blocks the whole group.
export function buildReportCards(
    input: CompletedClassInput & {
        session: string;
        curriculumVersion: string;
        mapForLevel?: (level: string) => ReportCardMap | undefined;
    },
): ReportCardClass {
    assertNoConflicts(input);
    const { course, swimmers, data, session, curriculumVersion } = input;
    const date = [...course.lessonDates].sort().at(-1) ?? '';
    const items: ReportCardPrint[] = [];
    const skippedSwimmers: SkippedSwimmer[] = [];
    if (!swimmers.length) throw new Error('There are no swimmers to print report cards for.');
    for (const swimmer of swimmers) {
        const local = swimmer.local;
        if (!local) {
            skippedSwimmers.push({
                name: `Unresolved student (${swimmer.enrollmentId.slice(0, 8)})`,
                reason: 'name not resolved yet',
                error: 'Load and reconcile every student name before printing.',
            });
            continue;
        }
        const level = findCurriculumLevel(local.level);
        if (!level) {
            skippedSwimmers.push({
                name: local.name,
                reason: `“${local.level}” is not a supported curriculum level`,
                error: `Choose a supported curriculum level for ${local.name}.`,
            });
            continue;
        }
        const map = (input.mapForLevel ?? reportCardMap)(level.id);
        if (!map) {
            skippedSwimmers.push({
                name: local.name,
                reason: `no report card scan for ${level.id} yet`,
                error: `There is no report card scan for ${local.name}’s level (${level.id}) yet.`,
            });
            continue;
        }
        const records = data.records.filter(
            r => r.enrollmentId === swimmer.enrollmentId && r.classId === course.classId,
        );
        const outcome = outcomeOf(records, swimmer.enrollmentId);
        items.push({
            map,
            participant: local.name,
            instructor: local.course.instructor || input.instructor || '',
            date,
            session,
            marks: reportCardMarks(records, level.id, curriculumVersion),
            ...(hasOutcome(outcome) ? { outcome } : {}),
        });
    }
    if (!items.length)
        throw new Error(
            skippedSwimmers.length === 1
                ? skippedSwimmers[0].error
                : `No report cards can be printed: ${skippedSwimmers.map(s => `${s.name} (${s.reason})`).join('; ')}.`,
        );
    return { items, skippedSwimmers };
}
/** The cards alone (see buildReportCards for who is skipped). */
export const buildReportCardClass = (
    input: CompletedClassInput & { session: string; curriculumVersion: string },
): ReportCardPrint[] => buildReportCards(input).items;

import type { ResultOperation, ResultRecord, ResultRegistry } from '../../../lib/api/results/results';
import type { FixPlan, Oddity } from './oddities';

export type ReviewUndo =
    | { kind: 'ignore'; id: string; ignored: boolean }
    | {
          kind: 'correction';
          oddity: Oddity;
          plan: FixPlan;
          before: (ResultRecord | undefined)[];
      };

type Correction = Extract<ReviewUndo, { kind: 'correction' }>;

// Current results can still include records for a waitlisted or inactive swimmer.
export function correctionInRoster({ oddity, plan }: Correction, registry: ResultRegistry | null) {
    const course = registry?.courses.find(c => c.classId === oddity.classId);
    return (
        !!registry &&
        !!course?.swimmers.some(s => s.enrollmentId === oddity.enrollmentId && s.active !== false) &&
        plan.operations.every(
            op =>
                op.sessionId === registry.sessionId &&
                op.datasetId === registry.datasetId &&
                op.classId === oddity.classId &&
                op.enrollmentId === oddity.enrollmentId,
        )
    );
}

// Undo is a new revision. Only offer it while every record still has our exact
// accepted operation, so a later correction cannot be silently overwritten.
export function canUndoCorrection(
    undo: Correction,
    records: ReadonlyMap<string, ResultRecord>,
    registry: ResultRegistry | null,
) {
    if (!correctionInRoster(undo, registry)) return false;
    return undo.plan.operations.every((op, index) => {
        const record = records.get(op.recordId);
        return (
            record?.operationId === op.operationId &&
            record.classId === op.classId &&
            record.enrollmentId === op.enrollmentId &&
            record.datasetId === op.datasetId &&
            record.revision === op.baseRevision + 1 &&
            (undo.before[index]?.revision ?? 0) === op.baseRevision
        );
    });
}

export function planUndo(undo: Correction): FixPlan {
    const operations = undo.plan.operations.map((op, index): ResultOperation => {
        const previous = undo.before[index];
        return {
            ...op,
            operationId: crypto.randomUUID(),
            baseRevision: op.baseRevision + 1,
            action: previous ? 'upsert' : 'delete',
            payload: previous?.payload ?? {},
        };
    });
    // The confirmation describes the original correction and its warnings.
    return { ...undo.plan, operations };
}

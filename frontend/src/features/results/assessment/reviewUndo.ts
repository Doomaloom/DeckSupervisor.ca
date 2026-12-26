import type { ResultOperation, ResultRecord } from '../../../lib/api/results/results';
import type { FixPlan, Oddity } from './oddities';

export type ReviewUndo =
    | { kind: 'ignore'; id: string; ignored: boolean }
    | {
          kind: 'correction';
          oddity: Oddity;
          plan: FixPlan;
          before: (ResultRecord | undefined)[];
      };

// Undo is a new revision. Only offer it while every record still has our exact
// accepted operation, so a later correction cannot be silently overwritten.
export function canUndoCorrection(
    undo: Extract<ReviewUndo, { kind: 'correction' }>,
    records: ReadonlyMap<string, ResultRecord>,
) {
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

export function planUndo(undo: Extract<ReviewUndo, { kind: 'correction' }>): FixPlan {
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

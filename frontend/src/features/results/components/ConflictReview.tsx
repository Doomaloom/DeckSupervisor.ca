import { ActionButton } from '../../../general-components';
import type { ResultConflict } from '../../../lib/api/results/results';
import { RecordValue } from '../modals/StudentProgressModal';

type ConflictReviewProps = {
    conflicts: ResultConflict[];
    busy: boolean;
    codeFor: (classId: string) => string;
    nameFor: (enrollmentId: string) => string;
    onResolve: (conflict: ResultConflict, choice: 'current' | 'incoming') => void;
};

export function ConflictReview({ conflicts, busy, codeFor, nameFor, onResolve }: ConflictReviewProps) {
    return (
        <>
            <h3 className="text-xl font-semibold">Conflicts requiring review</h3>
            {conflicts.length === 0 && <p>No conflicts to review.</p>}
            {conflicts.map(conflict => (
                <article key={conflict.id} className="rounded-2xl border-2 border-secondary/20 p-3">
                    <p>
                        {codeFor(conflict.operation.classId)} · {nameFor(conflict.operation.enrollmentId)} ·{' '}
                        {conflict.operation.lessonDate}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <h4>Current accepted</h4>
                            <RecordValue value={conflict.current} />
                            <ActionButton
                                className="max-lg:min-h-11"
                                disabled={busy}
                                onClick={() => onResolve(conflict, 'current')}
                            >
                                Keep current
                            </ActionButton>
                        </div>
                        <div>
                            <h4>Incoming submission</h4>
                            <RecordValue value={conflict.operation} />
                            <ActionButton
                                className="max-lg:min-h-11"
                                disabled={busy}
                                onClick={() => onResolve(conflict, 'incoming')}
                            >
                                Accept incoming
                            </ActionButton>
                        </div>
                    </div>
                </article>
            ))}
        </>
    );
}

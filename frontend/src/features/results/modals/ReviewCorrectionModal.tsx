import { ActionButton } from '../../../general-components';
import type { FixPlan, Oddity } from '../assessment/oddities';
import { levelName } from '../assessment/outcomes';
import { ResultsDialog } from './ResultsDialog';

type ReviewCorrectionModalProps = {
    name: string;
    oddity: Oddity;
    plan: FixPlan;
    onApply: () => void;
    onClose: () => void;
    undo?: boolean;
};

export function ReviewCorrectionModal({
    name, oddity, plan, onApply, onClose, undo = false,
}: ReviewCorrectionModalProps) {
    const tick = plan.direction === 'tick';
    const direction = tick ? 'Tick everywhere' : 'Untick everywhere';
    const affected = oddity.criteria.filter(c => c.ticked !== tick);
    const allowed = plan.possible && plan.operations.length > 0;

    return (
        <ResultsDialog
            title={undo ? 'Undo correction' : direction}
            description={`${name} · ${levelName(oddity.level)}`}
            onClose={onClose}
            panelClassName="max-w-xl [overflow-wrap:anywhere]"
        >
            <div className="mt-5 space-y-3">
                <section>
                    <h4 className="text-lg font-semibold">{oddity.label}</h4>
                    <p>Only {name}’s report card will change.</p>
                    {undo && <p>Revert the original correction “{direction}” shown below.</p>}
                </section>
                {affected.map(c => (
                    <div key={c.criterionId} className="rounded-xl border border-control bg-bg p-3">
                        <strong>{c.skillName}</strong>
                        <p>{tick !== undo ? 'Blank → Ticked' : 'Ticked → Blank'}</p>
                    </div>
                ))}
                {plan.changes.length > 0 && (
                    <section>
                        <h4 className="font-semibold">
                            {undo ? 'Original attempt changes to revert' : 'Attempt changes'}
                        </h4>
                        <ul className="list-disc space-y-1 pl-5 text-sm">
                            {plan.changes.map((change, index) => <li key={index}>{change}</li>)}
                        </ul>
                    </section>
                )}
                {undo && plan.warnings.length > 0 && <h4>Original warnings</h4>}
                {plan.warnings.map((warning, index) => (
                    <p key={index} className="rounded-xl bg-danger/10 p-3 text-sm font-semibold text-danger">
                        {warning}
                    </p>
                ))}
                {!allowed && !plan.warnings.length && <p>No changes are available.</p>}
                <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
                    <ActionButton variant="outline" onClick={onClose}>Cancel</ActionButton>
                    <ActionButton variant="primary" disabled={!allowed} onClick={onApply}>
                        {undo ? 'Undo correction' : 'Apply correction'}
                    </ActionButton>
                </div>
            </div>
        </ResultsDialog>
    );
}

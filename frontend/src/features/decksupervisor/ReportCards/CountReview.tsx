import { useEffect, useRef, useState } from 'react';
import type { ReportCardSnapshot } from '../../../lib/serverApi';

type Count = ReportCardSnapshot['counts'][number];

export function compareCounts(saved: Count[], calculated: { id: string; total: number }[], names: Record<string, string>) {
    const previous = new Map(saved.map(c => [c.sessionInstructorId, c.count]));
    const next = new Map(calculated.map(c => [c.id, c.total]));
    return [...new Set([...next.keys(), ...previous.keys()])].map(id => ({
        id, name: names[id] ?? 'Instructor', saved: previous.get(id), calculated: next.get(id) ?? 0,
    }));
}

export const actionClass = 'rounded bg-primary px-4 py-2.5 text-sm font-medium text-onAction hover:bg-actionHover disabled:opacity-50';

export function CountReview({ rows, firstSave, empty, onCancel, onSave }: {
    rows: ReturnType<typeof compareCounts>;
    firstSave: boolean;
    empty: boolean;
    onCancel: () => void;
    onSave: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [confirmed, setConfirmed] = useState(false);
    useEffect(() => {
        const node = dialog.current!;
        if (node.showModal) node.showModal();
        else node.open = true;
        return () => node.close?.();
    }, []);

    return <dialog ref={dialog} aria-labelledby="count-review" onCancel={onCancel}
        className="m-auto max-h-[90dvh] w-[min(32rem,94vw)] rounded-card bg-accent p-5 text-text backdrop:bg-black/40 max-sm:p-3">
        <h3 id="count-review" className="text-xl font-semibold">Review payroll totals</h3>
        {firstSave && <p className="text-muted">No saved counts.</p>}
        <table aria-label={firstSave ? 'Calculated payroll totals' : 'Saved and calculated payroll totals'}
            className="my-4 w-full text-right text-sm tabular-nums [&_th]:py-2 [&_th:first-child]:text-left">
            <thead><tr><th>Instructor</th>{!firstSave && <th>Saved</th>}<th>Calculated</th></tr></thead>
            <tbody>{rows.map(row => <tr className="border-t border-line" key={row.id}>
                <th scope="row" className="font-medium [overflow-wrap:anywhere]">{row.name}</th>
                {!firstSave && <td>{row.saved ?? 'Unsaved'}</td>}
                <td>{firstSave || (row.saved ?? 0) === row.calculated ? row.calculated : <strong className="text-primary">{row.calculated}</strong>}</td>
            </tr>)}</tbody>
            <tfoot className="border-t border-line font-semibold"><tr>
                <th scope="row">Total</th>
                {!firstSave && <td>{rows.reduce((sum, row) => sum + (row.saved ?? 0), 0)}</td>}
                <td>{rows.reduce((sum, row) => sum + row.calculated, 0)}</td>
            </tr></tfoot>
        </table>
        {empty && <label className="mb-4 flex items-center gap-2">
            <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
            Confirm there are no booked students
        </label>}
        <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className="px-3 py-2 text-sm font-medium" onClick={onCancel}>Cancel</button>
            <button type="button" className={actionClass} disabled={empty && !confirmed} onClick={onSave}>Save calculated counts</button>
        </div>
    </dialog>;
}

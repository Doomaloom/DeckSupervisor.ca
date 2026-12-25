import type { ReactNode } from 'react';
import type { LevelCount } from './utils';

type Row = { id: string; name: string; total: number; levels?: LevelCount[] };

export function LevelBands({ levels }: { levels: LevelCount[] }) {
    return <dl className="-mx-2 -my-[3px] grid gap-px">
        {levels.map(({ level, count }) => <div key={level}
            className="flex items-baseline justify-between gap-3 rounded px-2 py-[3px] odd:bg-hover/65">
            <dt className="text-muted [overflow-wrap:anywhere]">{level}</dt>
            <dd className="font-medium">{count}</dd>
        </div>)}
    </dl>;
}

export function CountGrid({ rows, label, changes, children }: {
    rows: Row[];
    label: string;
    changes?: number;
    children?: ReactNode;
}) {
    return <div className="@container text-[15px] leading-[1.45] tabular-nums">
        <div className="mb-[18px] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <h3 className="flex items-center gap-2 text-base font-medium">
                    {label} <strong className="text-2xl">{rows.reduce((sum, row) => sum + row.total, 0)}</strong>
                </h3>
                {changes !== undefined && <span className="text-sm text-muted">
                    {changes} {changes === 1 ? 'instructor' : 'instructors'} changed
                </span>}
            </div>
            {children}
        </div>
        <div className="grid grid-cols-1 gap-4 @min-[611px]:grid-cols-2 @min-[921px]:grid-cols-3">
            {rows.map(({ id, name, total, levels }) => <article key={id} aria-label={name}
                className="rounded-[8px] border border-line bg-accent px-[18px] pt-4 pb-[18px]">
                <div className="flex items-baseline justify-between gap-3">
                    <h4 className="text-[17px] font-semibold [overflow-wrap:anywhere]">{name}</h4>
                    <div className="flex items-baseline gap-2 text-sm text-muted" role="group"
                        aria-label={`Payroll total for ${name}: ${total}`}>
                        Payroll <strong className="text-2xl leading-[1.1] text-primary">{total}</strong>
                    </div>
                </div>
                {levels && <div className="pt-[14px]">
                    {levels.length ? <LevelBands levels={levels} /> : <p className="text-muted">No cards needed</p>}
                </div>}
            </article>)}
        </div>
    </div>;
}

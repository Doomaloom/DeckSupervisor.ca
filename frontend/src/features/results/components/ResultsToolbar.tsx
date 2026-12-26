import { ActionButton, Notice } from '../../../general-components';
import { inputClass, selectClass } from '../../../shared/components/formStyles';
import type { ClassFilters } from '../classViews';
import type { PrintBatch } from '../printing/completedPrint';
import type { ClassView } from '../resultsTypes';

type FiltersProps = {
    classes: ClassView[];
    filters: ClassFilters;
    onChange: (filters: ClassFilters) => void;
};

export function ResultsFilters({ classes, filters, onChange }: FiltersProps) {
    const instructors = [...new Set(classes.map(c => c.instructor))].sort((a, b) => a.localeCompare(b));
    const services = [...new Set(classes.map(c => c.serviceName).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
    );

    return (
        <div
            data-component="results-filters-bar"
            className="grid min-w-0 gap-4 rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md md:grid-cols-3 md:p-6"
        >
            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                Instructor
                <select
                    className={`${selectClass} max-lg:text-base`}
                    value={filters.instructor}
                    onChange={e => onChange({ ...filters, instructor: e.target.value })}
                >
                    <option value="">All instructors</option>
                    {instructors.map(name => (
                        <option key={name} value={name}>
                            {name}
                        </option>
                    ))}
                </select>
            </label>
            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                Service name
                <select
                    className={`${selectClass} max-lg:text-base`}
                    value={filters.service}
                    onChange={e => onChange({ ...filters, service: e.target.value })}
                >
                    <option value="">All services</option>
                    {services.map(name => (
                        <option key={name} value={name}>
                            {name}
                        </option>
                    ))}
                </select>
            </label>
            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
                Search
                <input
                    className={`${inputClass} max-lg:text-base`}
                    type="search"
                    placeholder="Student or course code"
                    value={filters.search}
                    onChange={e => onChange({ ...filters, search: e.target.value })}
                />
            </label>
        </div>
    );
}

type PrintBarProps = {
    supervisor?: boolean;
    busy: boolean;
    visibleCount: number;
    totalCount?: number;
    oddityCount: number;
    onPrint: () => void;
    onReviewOddities: () => void;
};

export function ResultsPrintBar({
    supervisor,
    busy,
    visibleCount,
    totalCount,
    oddityCount,
    onPrint,
    onReviewOddities,
}: PrintBarProps) {
    const reviewLabel = supervisor ? 'Report card inconsistencies' : 'Review report card oddities';
    return (
        <div
            data-component="results-print-bar"
            className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:items-center"
        >
            <ActionButton
                className="max-lg:min-h-11 max-md:order-2 max-md:min-h-12 max-md:text-base"
                variant="primary"
                disabled={busy || !visibleCount}
                onClick={onPrint}
            >
                Print
            </ActionButton>
            <ActionButton
                className="max-lg:min-h-11 max-md:order-1 max-md:min-h-12 max-md:text-base"
                variant="outline"
                aria-label={`${reviewLabel} (${oddityCount})`}
                disabled={busy}
                onClick={onReviewOddities}
            >
                <span className="max-md:hidden">{reviewLabel} ({oddityCount})</span>
                <span aria-hidden="true" className="md:hidden">
                    {supervisor ? 'Inconsistencies' : 'Oddities'}
                    {oddityCount > 0 && (
                        <span className="ml-2 inline-block min-w-6 rounded-full bg-primary px-2 text-sm text-white">
                            {oddityCount}
                        </span>
                    )}
                </span>
            </ActionButton>
            {totalCount !== undefined && (
                <span className="text-sm text-secondary/80 max-md:col-span-2">
                    Showing {visibleCount} of {totalCount} classes
                </span>
            )}
        </div>
    );
}

export function ResultsPrintReport({ report }: { report: PrintBatch<unknown> }) {
    const tone = report.skipped.length ? 'danger' : report.swimmers?.length ? 'warning' : undefined;
    return (
        <Notice tone={tone}>
            <p className="font-semibold">
                Printed {report.printed.length} of{' '}
                {report.printed.length + report.skipped.length} classes.
            </p>
            {report.skipped.length > 0 && (
                <>
                    <p>Not printed:</p>
                    <ul className="list-disc pl-5">
                        {report.skipped.map(s => (
                            <li key={s.label}>
                                {s.label}: {s.reason}
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {!!report.swimmers?.length && (
                <>
                    <p>Swimmers not printed:</p>
                    <ul className="list-disc pl-5">
                        {report.swimmers.flatMap(g =>
                            g.skipped.map(s => (
                                <li key={`${g.label}:${s.name}`}>
                                    {g.label}: {s.name} ({s.reason})
                                </li>
                            )),
                        )}
                    </ul>
                </>
            )}
        </Notice>
    );
}

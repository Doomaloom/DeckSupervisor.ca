import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, XMarkIcon } from '@heroicons/react/24/solid';

import { errorMessage } from '../resultsErrors';

export type AttendanceStatus = 'present' | 'absent' | 'unmarked';
/** Review keeps the previously saved value. Failed saves reject the promise. */
export type AttendanceTapResult = 'saved' | 'review';

function localDate(date: Date) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

/** Build the date in local time to keep the lesson on the same calendar day. */
export function formatLessonDate(iso: string) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!parts) return iso;
    const [, year, month, day] = parts;
    return new Date(+year, +month - 1, +day).toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
    });
}

type RowState = { kind: 'saving' | 'saved' | 'failed' | 'review'; message?: string };

function toggleClass(selected: boolean, tone: 'present' | 'absent') {
    const base =
        'inline-flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl border-2 px-3 text-base transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 sm:min-w-[7rem]';
    if (!selected)
        return `${base} border-secondary/40 bg-bg font-semibold text-secondary hover:border-secondary`;
    const color =
        tone === 'present' ? 'border-primary bg-primary text-white' : 'border-danger bg-danger text-accent';
    return `${base} font-bold ${color}`;
}

type AttendanceDaysProps = {
    name: string;
    lessonDates: string[];
    statusOf: (date: string) => AttendanceStatus;
    disabled?: boolean;
    /** The browser's local date in YYYY-MM-DD format. */
    today?: string;
    /** The page finishes each save even if the popup moves to another swimmer. */
    onSet: (date: string, status: AttendanceStatus) => Promise<AttendanceTapResult>;
    /** How many taps are still being saved. */
    onSaving?: (n: number) => void;
};

/** Show each tap immediately while the page saves the change. */
export function AttendanceDays({
    name,
    lessonDates,
    statusOf,
    disabled = false,
    today,
    onSet,
    onSaving,
}: AttendanceDaysProps) {
    const todayIso = today ?? localDate(new Date());
    const dates = useMemo(() => [...new Set(lessonDates)].sort(), [lessonDates]);
    // A pending tap temporarily overrides the saved value in the parent.
    const [optimistic, setOptimistic] = useState<Record<string, AttendanceStatus>>({});
    const [rows, setRows] = useState<Record<string, RowState>>({});
    const pendingByDate = useRef<Record<string, number>>({});
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const shown = (date: string) => optimistic[date] ?? statusOf(date);
    const count = (status: AttendanceStatus) => dates.filter(date => shown(date) === status).length;

    function reportPendingCount() {
        onSaving?.(Object.values(pendingByDate.current).reduce((sum, pending) => sum + pending, 0));
    }

    function settle(date: string, state: RowState) {
        pendingByDate.current[date]--;
        if (!mounted.current) return;
        reportPendingCount();

        // Only the last tap can release this day's override and set its message.
        if (pendingByDate.current[date] > 0) return;
        setOptimistic(previous => {
            const next = { ...previous };
            delete next[date];
            return next;
        });
        setRows(previous => ({ ...previous, [date]: state }));
    }

    function tap(date: string, choice: 'present' | 'absent') {
        const next = shown(date) === choice ? 'unmarked' : choice;
        pendingByDate.current[date] = (pendingByDate.current[date] ?? 0) + 1;
        setOptimistic(previous => ({ ...previous, [date]: next }));
        setRows(previous => ({ ...previous, [date]: { kind: 'saving' } }));
        reportPendingCount();

        onSet(date, next).then(
            result => {
                if (result === 'review') {
                    settle(date, {
                        kind: 'review',
                        message: 'Needs supervisor review. The saved value is unchanged.',
                    });
                } else {
                    settle(date, { kind: 'saved' });
                }
            },
            error => settle(date, { kind: 'failed', message: `Not saved: ${errorMessage(error)}` }),
        );
    }

    if (!dates.length) return <p className="mt-4">This class has no lesson dates yet.</p>;
    return (
        <>
            <p aria-live="polite" className="mt-4 text-sm font-semibold tabular-nums">
                Present {count('present')} · Absent {count('absent')} · Unmarked {count('unmarked')}
            </p>
            <ul aria-label={`Attendance for ${name}`} className="mt-2 flex flex-col gap-3">
                {dates.map((date, index) => {
                    const status = shown(date);
                    const row = rows[date];
                    const formatted = formatLessonDate(date);
                    const label = `Day ${index + 1}, ${formatted.replace(',', '')}`;
                    return (
                        <li
                            key={date}
                            data-component="attendance-day"
                            className="grid gap-2 rounded-2xl border-2 border-secondary/20 bg-bg p-3 sm:grid-cols-[1fr_auto] sm:items-center"
                        >
                            <div className="min-w-0">
                                <p className="text-base font-semibold">
                                    Day {index + 1}
                                    {date === todayIso && (
                                        <span className="ml-2 rounded-full bg-primary px-2 py-0.5 align-middle text-xs font-semibold text-white">
                                            Today
                                        </span>
                                    )}
                                </p>
                                <p className="text-sm text-secondary/80">{formatted}</p>
                                {row && (
                                    <p
                                        role={row.kind === 'failed' ? 'alert' : undefined}
                                        aria-live={row.kind === 'failed' ? undefined : 'polite'}
                                        className={`text-xs ${row.kind === 'failed' ? 'font-semibold text-danger' : 'text-secondary/80'}`}
                                    >
                                        {row.kind === 'saving'
                                            ? 'Saving…'
                                            : row.kind === 'saved'
                                              ? 'Saved'
                                              : row.message}
                                    </p>
                                )}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    className={toggleClass(status === 'present', 'present')}
                                    aria-pressed={status === 'present'}
                                    aria-label={`${label}: present`}
                                    disabled={disabled}
                                    onClick={() => tap(date, 'present')}
                                >
                                    {status === 'present' && (
                                        <CheckIcon aria-hidden="true" className="h-4 w-4" />
                                    )}
                                    Present
                                </button>
                                <button
                                    type="button"
                                    className={toggleClass(status === 'absent', 'absent')}
                                    aria-pressed={status === 'absent'}
                                    aria-label={`${label}: absent`}
                                    disabled={disabled}
                                    onClick={() => tap(date, 'absent')}
                                >
                                    {status === 'absent' && (
                                        <XMarkIcon aria-hidden="true" className="h-4 w-4" />
                                    )}
                                    Absent
                                </button>
                            </div>
                        </li>
                    );
                })}
            </ul>
        </>
    );
}

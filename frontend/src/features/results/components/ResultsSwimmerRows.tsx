import { ChartBarIcon, PencilSquareIcon, PrinterIcon } from '@heroicons/react/24/outline';
import type { ReactNode } from 'react';
import { selectClass } from '../../../shared/components/formStyles';
import { WEB_MARKING_ENABLED } from '../assessment/cardMarking';
import type { AttendanceStatus } from './AttendanceDays';

export type ClassCardSwimmer = {
    enrollmentId: string;
    name: string;
    active: boolean;
    present: number;
    absent: number;
    mastered: number;
    attendance: (date: string) => AttendanceStatus;
    /** At least one box is ticked on the swimmer's own level's report card. */
    hasMarks?: boolean;
    /** The Skills tab explains why this swimmer is excluded from the card count. */
    unmarkable?: boolean;
    /** Reason shown on the disabled Print button, empty when printing is available. */
    noCard?: string;
    unresolved?: boolean;
    /** The swimmer's completion override in words (empty when there is none). */
    outcome?: string;
};

type SwimmerRowProps = {
    swimmer: ClassCardSwimmer;
    busy: boolean;
    onMark?: (enrollmentId: string) => void;
    onPrintStudent?: (enrollmentId: string) => void;
};

type DesktopRowProps = SwimmerRowProps & {
    date: string;
    onAttendance: (enrollmentId: string, date: string, status: AttendanceStatus) => void;
    onOpen: (enrollmentId: string) => void;
};

const progressButtonClass =
    'inline-flex min-h-9 items-center gap-1 rounded-lg border-2 border-secondary px-3 py-1 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-lg:min-h-11';

export function ResultsPhoneSwimmerRow(props: SwimmerRowProps) {
    return (
        <SwimmerRow name={props.swimmer.name}>
            <SwimmerActions {...props} />
        </SwimmerRow>
    );
}

export function ResultsDesktopSwimmerRow({ date, onAttendance, onOpen, ...actions }: DesktopRowProps) {
    const { swimmer, busy } = actions;
    const summary = (
        <p className="text-xs text-secondary/80 max-md:hidden">
            Present {swimmer.present} · Absent {swimmer.absent} · {swimmer.mastered}{' '}
            {swimmer.mastered === 1 ? 'skill' : 'skills'} at 3 / 3{swimmer.outcome ? ` · ${swimmer.outcome}` : ''}
        </p>
    );

    return (
        <SwimmerRow name={swimmer.name} summary={summary}>
            {date && swimmer.active && (
                <select
                    aria-label={`Attendance for ${swimmer.name}`}
                    className={`${selectClass} w-auto max-lg:text-base max-md:hidden`}
                    disabled={busy || !!swimmer.unresolved}
                    value={swimmer.attendance(date)}
                    onChange={e => onAttendance(swimmer.enrollmentId, date, e.target.value as AttendanceStatus)}
                >
                    <option value="unmarked">Unmarked</option>
                    <option value="present">Present</option>
                    <option value="absent">Absent</option>
                </select>
            )}
            <SwimmerActions {...actions} />
            <button
                type="button"
                data-component="progress-button"
                className={`${progressButtonClass} max-md:hidden`}
                aria-label={`Open skill progress for ${swimmer.name}`}
                disabled={busy || !!swimmer.unresolved}
                onClick={() => onOpen(swimmer.enrollmentId)}
            >
                <ChartBarIcon aria-hidden="true" className="h-4 w-4" />
                Progress
            </button>
        </SwimmerRow>
    );
}

function SwimmerRow({ name, summary, children }: { name: string; summary?: ReactNode; children: ReactNode }) {
    return (
        <li
            data-component="results-student-row"
            className="grid grid-cols-[1fr_auto] items-center gap-2 py-2"
        >
            <div className="min-w-0">
                <strong className="text-base text-text">{name}</strong>
                {summary}
            </div>
            <div className="flex flex-wrap items-center gap-2">{children}</div>
        </li>
    );
}

function SwimmerActions({ swimmer, busy, onMark, onPrintStudent }: SwimmerRowProps) {
    if (!swimmer.active) return null;
    return (
        <>
            {WEB_MARKING_ENABLED && onMark && (
                <button
                    type="button"
                    className={progressButtonClass}
                    aria-label={`Mark ${swimmer.name}`}
                    disabled={busy || !!swimmer.unresolved}
                    onClick={() => onMark(swimmer.enrollmentId)}
                >
                    <PencilSquareIcon aria-hidden="true" className="h-4 w-4" />
                    Mark
                </button>
            )}
            {onPrintStudent && (
                <button
                    type="button"
                    className={progressButtonClass}
                    aria-label={`Print report card for ${swimmer.name}`}
                    title={swimmer.noCard || undefined}
                    disabled={busy || !!swimmer.noCard}
                    onClick={() => onPrintStudent(swimmer.enrollmentId)}
                >
                    <PrinterIcon aria-hidden="true" className="h-4 w-4" />
                    Print
                </button>
            )}
        </>
    );
}

import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { ActionButton } from '../../../general-components';
import { touchSelectClass } from '../../../shared/components/formStyles';
import { useMediaQuery } from '../../../shared/components/useMediaQuery';
import type { FixDirection, Oddity } from '../assessment/oddities';

export type ReviewClass = {
    classId: string;
    title: string;
    code: string;
    instructor: string;
    time: string;
    needsRefresh: boolean;
    swimmers: { enrollmentId: string; name: string; oddities: Oddity[] }[];
};
type Props = {
    classes: ReviewClass[];
    instructors: string[];
    ignored: Set<string>;
    busy: boolean;
    loaded?: boolean;
    onPreview: (oddity: Oddity, direction: FixDirection) => void;
    onIgnore: (id: string) => void;
    onRestore: (id: string) => void;
    onOpenProgress: (classId: string, enrollmentId: string) => void;
    onAttendance: () => void;
    onRefresh: () => void;
    onUndo?: () => void;
};

const panel = 'rounded-card border border-line bg-accent shadow-sm';
const issueCount = (n: number) => (n === 1 ? '1 issue' : n + ' issues');
const schedule = (group: ReviewClass) => [group.time, group.instructor].filter(Boolean).join(' · ');

function Comparison({ oddity }: { oddity: Oddity }) {
    return (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,210px),1fr))] gap-4">
            {oddity.skills.map((skill) => (
                <section key={skill.skillId} className="row-span-2 grid grid-rows-subgrid gap-2">
                    <h3 className="text-[17px] font-semibold">{skill.skillName}</h3>
                    <ul className="divide-y divide-line border-y border-line text-[15px]">
                        {skill.criteria
                            .filter((c) => c.matched)
                            .map((c) => (
                                <li
                                    key={c.criterionId}
                                    className="flex flex-wrap items-center justify-between gap-1.5 py-3.5"
                                >
                                    <span className="w-full font-semibold">{c.label}</span>
                                    <strong
                                        className={`flex items-center gap-1.5 font-semibold ${c.ticked ? 'text-success' : 'text-muted'}`}
                                    >
                                        <span aria-hidden="true" className="size-[17px] rounded-[3px] border">
                                            {c.ticked && <CheckIcon width={16} strokeWidth={2.5} />}
                                        </span>
                                        {c.ticked ? 'Ticked' : 'Blank'}
                                    </strong>
                                    <span className="text-sm text-muted">
                                        {c.successfulMarks}/{skill.attempts} marks
                                    </span>
                                </li>
                            ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}

function reviewGroups(
    classes: ReviewClass[],
    instructor: string,
    ignored: Set<string>,
    ignoredOnly: boolean,
) {
    let pending = 0,
        swimmers = 0,
        ignoredCount = 0;
    const groups = classes
        .filter((group) => !instructor || group.instructor === instructor)
        .map((group) => {
            let count = 0;
            const rows = group.swimmers
                .map((student) => {
                    const active = student.oddities.filter((o) => !ignored.has(o.id));
                    pending += active.length;
                    if (active.length) swimmers++;
                    ignoredCount += student.oddities.length - active.length;
                    const issues = ignoredOnly ? student.oddities.filter((o) => ignored.has(o.id)) : active;
                    count += issues.length;
                    return {
                        group,
                        student,
                        issues,
                        key: JSON.stringify([group.classId, student.enrollmentId]),
                    };
                })
                .filter((row) => row.issues.length);
            return { group, rows, count };
        })
        .filter((group) => group.count);
    return { groups, pending, swimmers, ignoredCount };
}

export function ReportCardReview({
    classes,
    instructors,
    ignored,
    busy,
    loaded = true,
    onPreview,
    onIgnore,
    onRestore,
    onOpenProgress,
    onAttendance,
    onRefresh,
    onUndo,
}: Props) {
    const small = useMediaQuery('(max-width: 900px)');
    const [instructor, setInstructor] = useState('');
    const [ignoredOnly, setIgnoredOnly] = useState(false);
    const [selection, select] = useState<string>();
    const [lastIndex, setLastIndex] = useState(0);
    const [opened, setOpened] = useState(false);
    const { groups, pending, swimmers, ignoredCount } = reviewGroups(
        classes,
        instructor,
        ignored,
        ignoredOnly,
    );
    const rows = groups.flatMap((group) => group.rows);
    // Stay on the same swimmer while any issues remain. When their row disappears,
    // the next swimmer occupies the same position, or the previous one at the end.
    const selectedIndex = rows.findIndex((row) => row.key === selection);
    const index = selectedIndex >= 0 ? selectedIndex : Math.min(lastIndex, Math.max(0, rows.length - 1));
    const current = rows[index];
    const key = current?.key;
    const detailOnly = small && opened && !!current;
    const selected = useRef<HTMLButtonElement>(null);
    const detail = useRef<HTMLElement>(null);
    const empty = useRef<HTMLHeadingElement>(null);
    const listPosition = useRef<{ container: Element; top: number } | null>(null);
    const focusedReview = useRef<HTMLElement | null>(null);

    useLayoutEffect(() => setLastIndex(index), [index]);

    useLayoutEffect(() => {
        // Remember the fallback swimmer so a refresh cannot silently switch the selection.
        select(key);
        if (detailOnly) {
            detail.current?.focus({ preventScroll: true });
            detail.current?.scrollIntoView?.({ block: 'start' });
        } else {
            setOpened(false);
            const position = listPosition.current;
            if (position) {
                position.container.scrollTop = position.top;
                selected.current?.focus({ preventScroll: true });
                listPosition.current = null;
            }
            if (selection && key !== selection) selected.current?.scrollIntoView?.({ block: 'nearest' });
        }
        if (detail.current) detail.current.scrollTop = 0;
    }, [key, detailOnly, selection]);

    useLayoutEffect(() => {
        if (focusedReview.current && !focusedReview.current.isConnected) {
            focusedReview.current = null;
            if (document.activeElement === document.body) (detail.current ?? empty.current)?.focus();
        }
    });

    function resetSelection() {
        setOpened(false);
        select(undefined);
        setLastIndex(0);
        listPosition.current = null;
    }
    return (
        <div className="grid min-w-0 grid-cols-1 content-start gap-4 text-text [overflow-wrap:anywhere]">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-semibold max-sm:text-xl">Report card inconsistencies</h1>
                    {loaded && (
                        <p className="mt-1 text-sm" aria-live="polite">
                            <b>{pending} to review</b> · {swimmers} {swimmers === 1 ? 'swimmer' : 'swimmers'}
                        </p>
                    )}
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2 max-sm:w-full max-sm:[&>button]:!px-2 max-sm:[&>button]:text-[13px] sm:flex sm:gap-3">
                    <ActionButton variant="outline" className="bg-accent" onClick={onAttendance}>
                        Attendance and skills
                    </ActionButton>
                    <ActionButton
                        variant="outline"
                        className="bg-accent"
                        disabled={busy || !onUndo}
                        onClick={onUndo}
                    >
                        Undo
                    </ActionButton>
                    <ActionButton
                        variant="outline"
                        className="bg-accent"
                        aria-label="Refresh submissions"
                        disabled={busy}
                        onClick={onRefresh}
                    >
                        Refresh
                    </ActionButton>
                </div>
            </header>
            <div className="flex flex-wrap gap-3">
                <select
                    aria-label="Instructor"
                    className={`${touchSelectClass} min-w-0 max-w-[280px] flex-[1_1_160px] !border !border-control !bg-accent`}
                    value={instructor}
                    onChange={(e) => {
                        setInstructor(e.target.value);
                        resetSelection();
                    }}
                >
                    <option value="">All instructors</option>
                    {instructors.map((name) => (
                        <option key={name} value={name}>
                            {name}
                        </option>
                    ))}
                </select>
                <ActionButton
                    variant="outline"
                    className="bg-accent"
                    aria-pressed={ignoredOnly}
                    onClick={() => {
                        setIgnoredOnly(!ignoredOnly);
                        resetSelection();
                    }}
                >
                    {ignoredOnly ? 'Back to review' : `Ignored (${ignoredCount})`}
                </ActionButton>
            </div>
            {!loaded ? (
                <p>{busy ? 'Loading submissions…' : 'Results unavailable. Refresh submissions to try again.'}</p>
            ) : !current ? (
                <section className={panel + ' p-5'}>
                    <h2 ref={empty} tabIndex={-1} className="text-lg font-semibold">
                        {ignoredOnly
                            ? 'No ignored items'
                            : instructor
                              ? 'No matching inconsistencies'
                              : 'Review complete'}
                    </h2>
                    {(ignoredOnly || instructor) && (
                        <ActionButton
                            variant="outline"
                            className="mt-3"
                            onClick={() => {
                                setIgnoredOnly(false);
                                setInstructor('');
                                resetSelection();
                            }}
                        >
                            Show all pending items
                        </ActionButton>
                    )}
                </section>
            ) : (
                <div className="grid grid-cols-1 items-start gap-4 min-[901px]:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]">
                    {!detailOnly && (
                        <div className="grid grid-cols-1 gap-4">
                            {groups.map(({ group, rows, count }) => (
                                <section className={panel} key={group.classId}>
                                    <h2 className="flex items-center justify-between gap-2 rounded-t-card bg-hover p-3 text-[13px] font-semibold">
                                        <span>
                                            <strong className="block text-base font-semibold">
                                                {group.title} #{group.code}
                                            </strong>
                                            <span className="text-muted">{schedule(group)}</span>
                                        </span>
                                        <span className="shrink-0">{issueCount(count)}</span>
                                    </h2>
                                    {rows.map((row) => (
                                        <button
                                            type="button"
                                            key={row.key}
                                            ref={row === current ? selected : null}
                                            aria-pressed={!small && row === current}
                                            className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-4 py-3.5 text-left text-[15px] last:rounded-b-card hover:bg-hover aria-pressed:bg-hover aria-pressed:shadow-[inset_4px_0_var(--accent)] [&+button]:border-t [&+button]:border-line"
                                            onClick={(e) => {
                                                if (small) {
                                                    const container =
                                                        e.currentTarget.closest('main') ??
                                                        document.documentElement;
                                                    listPosition.current = {
                                                        container,
                                                        top: container.scrollTop,
                                                    };
                                                    setOpened(true);
                                                }
                                                select(row.key);
                                            }}
                                        >
                                            <strong className="text-base">{row.student.name}</strong>{' '}
                                            <span className="text-muted">
                                                {issueCount(row.issues.length)}
                                            </span>
                                            <ChevronRightIcon
                                                aria-hidden="true"
                                                width={18}
                                                className="col-start-2 row-span-2 row-start-1 text-primary"
                                            />
                                        </button>
                                    ))}
                                </section>
                            ))}
                        </div>
                    )}
                    {(!small || opened) && (
                        <section
                            tabIndex={-1}
                            aria-label="Selected swimmer"
                            ref={detail}
                            onKeyDown={(e) => {
                                if (detailOnly && e.key === 'Escape') setOpened(false);
                            }}
                            className="grid grid-cols-1 gap-4 min-[901px]:sticky min-[901px]:top-3 min-[901px]:max-h-[calc(100dvh-130px)] min-[901px]:overflow-auto"
                        >
                            {small && (
                                <ActionButton
                                    variant="outline"
                                    className="flex items-center gap-2 justify-self-start bg-accent"
                                    onClick={() => setOpened(false)}
                                >
                                    <ArrowLeftIcon width={18} aria-hidden="true" />
                                    Back to list
                                </ActionButton>
                            )}
                            <header className={panel + ' p-3 md:p-5'} aria-live="polite">
                                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                                    <h2 className="text-[21px] font-bold">
                                        {current.student.name}
                                        {ignoredOnly && ' · Ignored'}
                                    </h2>
                                    <ActionButton
                                        variant="outline"
                                        aria-disabled={busy}
                                        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                                        onClick={() => {
                                            // Keep the opener focusable if progress closes during its history read.
                                            if (busy) return;
                                            onOpenProgress(current.group.classId, current.student.enrollmentId);
                                        }}
                                    >
                                        View progress
                                    </ActionButton>
                                </div>
                                <p className="text-sm text-muted">
                                    {current.group.title} #{current.group.code} · {schedule(current.group)}
                                </p>
                                {current.group.needsRefresh && (
                                    <p className="mt-2 font-semibold text-danger">
                                        Refresh this class before making corrections.
                                    </p>
                                )}
                            </header>
                            {current.issues.map((issue) => (
                                <article
                                    key={issue.id}
                                    aria-label={issue.label}
                                    className={panel + ' grid grid-cols-1 gap-4 p-3 md:p-5'}
                                    onFocus={(e) => {
                                        focusedReview.current = e.currentTarget;
                                    }}
                                >
                                    <Comparison oddity={issue} />
                                    {ignoredOnly ? (
                                        <ActionButton
                                            variant="outline"
                                            className="min-h-11 justify-self-start"
                                            disabled={busy}
                                            onClick={() => onRestore(issue.id)}
                                        >
                                            Restore
                                        </ActionButton>
                                    ) : (
                                        <div className="grid grid-cols-[repeat(2,minmax(0,1fr))_auto] gap-1.5">
                                            {(['tick', 'untick'] as const).map((direction) => (
                                                <ActionButton
                                                    variant="outline"
                                                    key={direction}
                                                    className="min-h-11 !px-1"
                                                    disabled={busy || current.group.needsRefresh}
                                                    onClick={() => onPreview(issue, direction)}
                                                >
                                                    {direction === 'tick'
                                                        ? 'Tick everywhere'
                                                        : 'Untick everywhere'}
                                                </ActionButton>
                                            ))}
                                            <ActionButton
                                                variant="danger"
                                                className="min-h-11 !px-2"
                                                disabled={busy}
                                                onClick={() => onIgnore(issue.id)}
                                            >
                                                Ignore
                                            </ActionButton>
                                        </div>
                                    )}
                                </article>
                            ))}
                        </section>
                    )}
                </div>
            )}
        </div>
    );
}

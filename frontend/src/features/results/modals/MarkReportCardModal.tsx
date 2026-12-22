import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { ActionButton, Notice } from '../../../general-components';
import type { ResultRecord } from '../../../lib/api/results/results';
import { reportCardMap } from '../../../workflows/swimming/report-cards/reportCards';
import {
    criterionNameFor,
    skillNameFor,
    successfulByCurrentSkill,
} from '../../../workflows/swimming/curriculum/results/translate';
import type { FixContext } from '../assessment/oddities';
import { currentCardTicks, levelCriteria, planCardMarks, type CardMarkPlan } from '../assessment/cardMarking';
import {
    AttendanceDays,
    type AttendanceStatus,
    type AttendanceTapResult,
} from '../components/AttendanceDays';
import {
    hasCurriculumSkills,
    levelName,
    outcomeLevels,
    outcomeOf,
    planOutcome,
    recommendedLevel,
    sameOutcome,
    type Outcome,
} from '../assessment/outcomes';
import { selectClass } from '../../../shared/components/formStyles';

const boxClass = 'h-5 w-5 shrink-0';
const rowClass = 'flex min-h-11 items-start gap-2 rounded-lg px-2 py-1 text-sm';

type MarkNavTarget = { enrollmentId: string; name: string };
/** Where this swimmer sits among the active swimmers of the class, in the order of the class card. */
export type MarkNav = { position: number; total: number; previous?: MarkNavTarget; next?: MarkNavTarget };
type MarkTab = 'attendance' | 'skills';
/** Saved and review allow navigation. A refused completion override leaves the skill marks saved. */
export type MarkSaveResult = 'saved' | 'review' | 'failed' | 'outcome_refused';
export type MarkReportCardModalProps = {
    name: string;
    details: string;
    /** Leave the level empty and supply `unavailable` if the curriculum lookup failed. */
    levelId?: string;
    unavailable?: string;
    classId: string;
    enrollmentId: string;
    records: ResultRecord[];
    context: FixContext;
    busy: boolean;
    error?: string;
    notice?: string;
    lessonDates: string[];
    attendanceOf: (date: string) => AttendanceStatus;
    /** Keep attendance visible and read-only when the swimmer has left the class. */
    attendanceLocked?: boolean;
    today?: string;
    nav: MarkNav;
    onClose: () => void;
    /** Keep the review notice for the submitted swimmer when switching tabs or swimmers. */
    onNavigate: (enrollmentId: string, reviewed?: boolean) => void;
    /** Saves the skill ticks of the swimmer on screen. */
    onSaveMarks: (plan: CardMarkPlan) => Promise<MarkSaveResult>;
    /** Save one day immediately and return any failure to the attendance row. */
    onAttendance: (date: string, status: AttendanceStatus) => Promise<AttendanceTapResult>;
};

type SkillState = 'all' | 'some' | 'none';

function SkillBox({
    label,
    state,
    disabled,
    onChange,
}: {
    label: string;
    state: SkillState;
    disabled: boolean;
    onChange: () => void;
}) {
    const ref = useRef<HTMLInputElement>(null);
    // A click clears the browser's mixed state, so restore it on every render.
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = state === 'some';
    });
    return (
        <label className="flex min-h-11 items-center gap-2 font-semibold">
            <input
                ref={ref}
                type="checkbox"
                className={boxClass}
                checked={state === 'all'}
                disabled={disabled}
                onChange={onChange}
            />
            {label}
        </label>
    );
}

type MarkFormProps = Pick<
    MarkReportCardModalProps,
    'classId' | 'enrollmentId' | 'records' | 'context' | 'busy'
> & {
    levelId: string;
    onPending: (count: number) => void;
    planRef: MutableRefObject<CardMarkPlan | null>;
    resetOutcomeRef: MutableRefObject<(() => void) | null>;
};

function outcomeKey(outcome: Outcome) {
    return `${!!outcome.pass}|${outcome.nextLevel ?? ''}|${!!outcome.hideResult}`;
}

function MarkForm({
    levelId,
    classId,
    enrollmentId,
    records,
    context,
    busy,
    onPending,
    planRef,
    resetOutcomeRef,
}: MarkFormProps) {
    const skills = useMemo(() => levelCriteria(levelId), [levelId]);
    const unmapped = useMemo(
        () => new Set((reportCardMap(levelId)?.unmapped ?? []).map(u => u.criterionId)),
        [levelId],
    );
    const swimmerRecords = useMemo(
        () => records.filter(record => record.classId === classId && record.enrollmentId === enrollmentId),
        [records, classId, enrollmentId],
    );
    const savedTicks = useMemo(
        () => currentCardTicks(swimmerRecords, levelId, context.curriculumVersion),
        [swimmerRecords, levelId, context.curriculumVersion],
    );
    const savedOutcome = useMemo(
        () => outcomeOf(swimmerRecords, enrollmentId),
        [swimmerRecords, enrollmentId],
    );
    const successes = useMemo(() => successfulByCurrentSkill(swimmerRecords), [swimmerRecords]);

    // A refresh can replace the records without changing the marks. Reset each
    // part of the draft only when its saved values change.
    const savedTicksKey = [...savedTicks].sort().join('|');
    const [draftTicks, setDraftTicks] = useState(() => new Set(savedTicks));
    const [keepBySkill, setKeepBySkill] = useState<Map<string, boolean>>(() => new Map());
    const firstTicksRender = useRef(true);
    useEffect(() => {
        if (firstTicksRender.current) {
            firstTicksRender.current = false;
            return;
        }
        setDraftTicks(new Set(savedTicks));
        setKeepBySkill(new Map());
    }, [savedTicksKey]);

    const savedOutcomeKey = outcomeKey(savedOutcome);
    const [outcome, setOutcome] = useState<Outcome>(savedOutcome);
    const firstOutcomeRender = useRef(true);
    useEffect(() => {
        if (firstOutcomeRender.current) {
            firstOutcomeRender.current = false;
            return;
        }
        setOutcome(savedOutcome);
    }, [savedOutcomeKey]);
    resetOutcomeRef.current = () => setOutcome(savedOutcome);

    const tickChanged = (id: string) => draftTicks.has(id) !== savedTicks.has(id);
    const skillRows = skills.map(({ skillId, criteria }) => {
        const tickCount = criteria.filter(id => draftTicks.has(id)).length;
        const state: SkillState = tickCount === 0 ? 'none' : tickCount === criteria.length ? 'all' : 'some';
        const incomplete = tickCount < criteria.length;
        const changed = criteria.some(tickChanged);
        // A partial skill can have successful attempts on the attendance sheet.
        // Keep those checks by default only while the saved ticks are unchanged.
        const keepChecks = keepBySkill.get(skillId) ?? !changed;
        const showCheckChoice = incomplete && (successes[skillId] ?? 0) > 0;
        return {
            skillId,
            criteria,
            state,
            changed,
            keepChecks,
            showCheckChoice,
            clearChecks: incomplete && !keepChecks,
        };
    });
    const skillsToClear = skillRows.filter(row => row.clearChecks);
    const skillsKeepingChecks = skillRows.filter(row => row.showCheckChoice && row.keepChecks);

    // Planning allocates operation IDs. Keep them stable across unrelated
    // renders and use the latest context when the records or choices change.
    const latestContext = useRef(context);
    latestContext.current = context;
    const draftTicksKey = [...draftTicks].sort().join('|');
    const clearKey = skillsToClear.map(row => row.skillId).join('|');
    const draftOutcomeKey = outcomeKey(outcome);
    const skillPlan = useMemo<CardMarkPlan>(
        () =>
            planCardMarks({
                records: swimmerRecords,
                classId,
                enrollmentId,
                levelId,
                desired: draftTicks,
                clearSkills: new Set(skillsToClear.map(row => row.skillId)),
                context: latestContext.current,
            }),
        [swimmerRecords, classId, enrollmentId, levelId, draftTicksKey, clearKey],
    );
    const outcomeOperation = useMemo(
        () =>
            planOutcome(swimmerRecords, {
                classId,
                enrollmentId,
                desired: outcome,
                context: latestContext.current,
            }),
        [swimmerRecords, classId, enrollmentId, draftOutcomeKey],
    );
    const plan = useMemo<CardMarkPlan>(() => {
        if (!outcomeOperation) return skillPlan;
        return {
            ...skillPlan,
            operations: [...skillPlan.operations, outcomeOperation],
            outcomeOperationId: outcomeOperation.operationId,
        };
    }, [skillPlan, outcomeOperation]);
    planRef.current = plan;

    const allCriteria = skills.flatMap(skill => skill.criteria);
    const changedTicks = allCriteria.filter(tickChanged).length;
    // Clearing existing attendance checks is a separate change only if the
    // same skill has no tick changes already counted above.
    const checksOnly = skillsToClear.filter(row => !row.changed && row.showCheckChoice).length;
    const pending = changedTicks + checksOnly + (sameOutcome(outcome, savedOutcome) ? 0 : 1);
    useEffect(() => {
        onPending(pending);
    }, [pending]);
    useEffect(
        () => () => {
            onPending(0);
            planRef.current = null;
        },
        [],
    );

    // The card reads complete when every box is ticked. The save plan also
    // checks the underlying attempts and warns if they fall short.
    const completeFromSkills = allCriteria.length > 0 && allCriteria.every(id => draftTicks.has(id));
    const automaticLevel = recommendedLevel(levelId, completeFromSkills, { pass: outcome.pass });
    const tickedSkills = skillRows.filter(row => row.state === 'all').length;

    function setTicks(ids: string[], checked: boolean) {
        const next = new Set(draftTicks);
        for (const id of ids) {
            if (checked) next.add(id);
            else next.delete(id);
        }
        setDraftTicks(next);
    }

    function clearPartialChecks() {
        const next = new Map(keepBySkill);
        for (const { skillId } of skillsKeepingChecks) next.set(skillId, false);
        setKeepBySkill(next);
    }

    return (
        <>
            <div className="mt-4 flex flex-wrap items-center gap-3">
                <ActionButton
                    className="min-h-11"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setTicks(allCriteria, true)}
                >
                    Mark all skills complete
                </ActionButton>
                <ActionButton
                    className="min-h-11"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setDraftTicks(new Set())}
                >
                    Clear
                </ActionButton>
                <ActionButton
                    className="min-h-11"
                    variant="outline"
                    size="sm"
                    disabled={busy || !skillsKeepingChecks.length}
                    onClick={clearPartialChecks}
                >
                    No checks for partly marked skills
                </ActionButton>
                <span role="status" className="text-sm text-secondary/80">
                    {tickedSkills} of {skills.length} skills fully ticked ·{' '}
                    {pending === 0
                        ? 'No pending changes'
                        : `${pending} pending ${pending === 1 ? 'change' : 'changes'}`}
                </span>
            </div>
            {(plan.warnings.length > 0 || !plan.possible) && (
                <Notice
                    className="mt-4"
                    tone={plan.possible ? 'warning' : 'danger'}
                    role={plan.possible ? 'status' : 'alert'}
                >
                    <p>{plan.possible ? 'Check before moving on:' : 'This cannot be saved yet:'}</p>
                    <ul className="list-disc pl-5">
                        {plan.warnings.map(w => (
                            <li key={w}>{w}</li>
                        ))}
                    </ul>
                </Notice>
            )}
            <ul className="mt-4 flex flex-col gap-3">
                {skillRows.map(({ skillId, criteria, state, showCheckChoice, keepChecks }) => {
                    const title = skillNameFor(undefined, skillId);
                    return (
                        <li key={skillId}>
                            <section
                                aria-label={title}
                                className="rounded-2xl border-2 border-secondary/20 bg-bg p-3"
                            >
                                <SkillBox
                                    label={title}
                                    state={state}
                                    disabled={busy}
                                    onChange={() => setTicks(criteria, state !== 'all')}
                                />
                                <ul className="ml-7 mt-1 flex flex-col">
                                    {criteria.map(id => {
                                        const label = criterionNameFor(undefined, id).trim();
                                        return (
                                            <li key={id}>
                                                <label className={rowClass}>
                                                    <input
                                                        type="checkbox"
                                                        className={boxClass}
                                                        checked={draftTicks.has(id)}
                                                        disabled={busy}
                                                        onChange={() => setTicks([id], !draftTicks.has(id))}
                                                    />
                                                    <span>
                                                        {label}
                                                        {unmapped.has(id) && (
                                                            <span className="block text-xs text-secondary/80">
                                                                not on the printed card
                                                            </span>
                                                        )}
                                                    </span>
                                                </label>
                                            </li>
                                        );
                                    })}
                                    {showCheckChoice && (
                                        <li>
                                            <label className={rowClass}>
                                                <input
                                                    type="checkbox"
                                                    className={boxClass}
                                                    checked={keepChecks}
                                                    disabled={busy}
                                                    onChange={() =>
                                                        setKeepBySkill(
                                                            new Map(keepBySkill).set(skillId, !keepChecks),
                                                        )
                                                    }
                                                />
                                                <span>
                                                    Keep this skill's successful attempts as checks on the
                                                    attendance sheet
                                                </span>
                                            </label>
                                        </li>
                                    )}
                                </ul>
                            </section>
                        </li>
                    );
                })}
            </ul>
            <section
                aria-labelledby="mark-completion"
                data-component="mark-completion"
                className="mt-4 rounded-2xl border-2 border-secondary/20 bg-bg p-3"
            >
                <h4 id="mark-completion" className="font-semibold">
                    Completion
                </h4>
                {completeFromSkills ? (
                    <p className="flex min-h-11 items-center px-2 text-sm">Level complete from the skills.</p>
                ) : (
                    <label className={rowClass}>
                        <input
                            type="checkbox"
                            className={boxClass}
                            checked={!!outcome.pass}
                            disabled={busy}
                            onChange={e => setOutcome({ ...outcome, pass: e.target.checked || undefined })}
                        />
                        <span>Pass this level even though some skills are not complete</span>
                    </label>
                )}
                <label className="mt-2 flex flex-col gap-1 px-2 text-sm font-semibold">
                    Recommended next level
                    <select
                        className={`${selectClass} min-h-11 max-lg:text-base`}
                        value={outcome.nextLevel ?? ''}
                        disabled={busy}
                        onChange={e => setOutcome({ ...outcome, nextLevel: e.target.value || undefined })}
                    >
                        <option value="">Automatic ({levelName(automaticLevel)})</option>
                        {outcomeLevels.map(id => (
                            <option key={id} value={id}>
                                {levelName(id)}
                            </option>
                        ))}
                    </select>
                </label>
                <label className={rowClass}>
                    <input
                        type="checkbox"
                        className={boxClass}
                        checked={!!outcome.hideResult}
                        disabled={busy}
                        onChange={e => setOutcome({ ...outcome, hideResult: e.target.checked || undefined })}
                    />
                    <span>
                        Leave completion, next level and highlights off the completed attendance sheet
                    </span>
                </label>
            </section>
        </>
    );
}

const tabLabel: Record<MarkTab, string> = { attendance: 'Attendance', skills: 'Skills' };
const tabs: MarkTab[] = ['attendance', 'skills'];
const navButtonClass =
    'inline-flex min-h-12 w-24 shrink-0 items-center justify-center gap-1 rounded-2xl border-2 border-secondary bg-bg px-2 text-base font-semibold text-secondary transition hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 sm:w-32';

type ContinueNavigation = (reviewed?: boolean) => void;
type BlockedNavigation = { plan: CardMarkPlan | null; proceed: ContinueNavigation };

/** Attendance saves on each tap. Skills save on changing tabs, changing swimmers or closing. */
export function MarkReportCardModal({
    name,
    details,
    levelId,
    unavailable,
    classId,
    enrollmentId,
    records,
    context,
    busy,
    error,
    notice,
    lessonDates,
    attendanceOf,
    attendanceLocked,
    today,
    nav,
    onClose,
    onNavigate,
    onSaveMarks,
    onAttendance,
}: MarkReportCardModalProps) {
    const [tab, setTab] = useState<MarkTab>('attendance');
    const [pending, setPending] = useState(0);
    const [savingMarks, setSavingMarks] = useState(false);
    const [attendanceSaves, setAttendanceSaves] = useState(0);
    const [blocked, setBlocked] = useState<BlockedNavigation | null>(null);
    const [draftVersion, setDraftVersion] = useState(0);

    const pendingRef = useRef(0);
    const planRef = useRef<CardMarkPlan | null>(null);
    const resetOutcomeRef = useRef<(() => void) | null>(null);
    const saveInProgress = useRef(false);
    const mounted = useRef(true);
    const scroller = useRef<HTMLDivElement>(null);
    const tabRefs = useRef<Record<MarkTab, HTMLButtonElement | null>>({ attendance: null, skills: null });

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    function onPending(count: number) {
        pendingRef.current = count;
        setPending(count);
    }

    function navigate(id: string, reviewed?: boolean) {
        if (reviewed) onNavigate(id, true);
        else onNavigate(id);
    }

    async function saveBeforeLeaving(proceed: ContinueNavigation) {
        // A second click or Escape can arrive before React disables the controls.
        if (saveInProgress.current || blocked) return;
        if (tab !== 'skills' || pendingRef.current === 0) return proceed();

        const plan = planRef.current;
        if (!plan || !plan.possible) {
            setBlocked({ plan, proceed });
            return;
        }
        if (!plan.operations.length) return proceed();

        saveInProgress.current = true;
        setSavingMarks(true);
        let result: MarkSaveResult;
        try {
            result = await onSaveMarks(plan);
        } finally {
            saveInProgress.current = false;
            if (mounted.current) setSavingMarks(false);
        }
        if (!mounted.current) return;
        if (result === 'outcome_refused') {
            // The skill marks were saved. Restore just the rejected override.
            resetOutcomeRef.current?.();
            return;
        }
        if (result !== 'saved' && result !== 'review') return;

        // A submission sent for review can leave the same saved ticks. Remount
        // the form so navigating back cannot submit that draft a second time.
        pendingRef.current = 0;
        planRef.current = null;
        setPending(0);
        setDraftVersion(version => version + 1);
        proceed(result === 'review');
    }

    const close = () => void saveBeforeLeaving(onClose);
    const closeRef = useRef(close);
    closeRef.current = close;
    const blockedRef = useRef(blocked);
    blockedRef.current = blocked;
    useEffect(() => {
        const onKey = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            if (blockedRef.current) setBlocked(null);
            else closeRef.current();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    function switchTab(nextTab: MarkTab) {
        if (nextTab === tab || busy) return;
        void saveBeforeLeaving(reviewed => {
            setTab(nextTab);
            navigate(enrollmentId, reviewed);
        });
    }

    function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
        const index = tabs.indexOf(tab);
        let nextTab: MarkTab;
        if (event.key === 'ArrowRight') nextTab = tabs[(index + 1) % tabs.length];
        else if (event.key === 'ArrowLeft') nextTab = tabs[(index + tabs.length - 1) % tabs.length];
        else if (event.key === 'Home') nextTab = tabs[0];
        else if (event.key === 'End') nextTab = tabs[tabs.length - 1];
        else return;
        event.preventDefault();
        tabRefs.current[nextTab]?.focus();
        switchTab(nextTab);
    }

    function moveToStudent(target?: MarkNavTarget) {
        if (!target || busy) return;
        void saveBeforeLeaving(reviewed => navigate(target.enrollmentId, reviewed));
    }

    const [announce, setAnnounce] = useState('');
    const firstSwimmer = useRef(true);
    useEffect(() => {
        if (firstSwimmer.current) {
            firstSwimmer.current = false;
            tabRefs.current[tab]?.focus();
            return;
        }
        if (scroller.current) scroller.current.scrollTop = 0;
        setAnnounce(`Now marking ${name}, student ${nav.position} of ${nav.total}`);
        // A pressed button that is now disabled (the first or last student) hands focus to its partner.
        if (!document.activeElement || document.activeElement === document.body)
            document.querySelector<HTMLButtonElement>('[data-mark-nav]:not(:disabled)')?.focus();
    }, [enrollmentId]);
    useEffect(() => {
        if (error && scroller.current) scroller.current.scrollTop = 0;
    }, [error]);
    const canMarkSkills = !unavailable && !!levelId && hasCurriculumSkills(levelId);
    function saveStatus() {
        if (savingMarks || attendanceSaves > 0) return 'Saving…';
        if (tab === 'skills' && pending > 0) return 'Unsaved ticks';
        return error ? 'Not saved' : 'All saved';
    }

    function navButton(direction: 'previous' | 'next') {
        const target = nav[direction];
        const previous = direction === 'previous';
        const Icon = previous ? ChevronLeftIcon : ChevronRightIcon;
        const label = previous ? 'Previous' : 'Next';
        return (
            <button
                type="button"
                data-mark-nav={direction}
                className={navButtonClass}
                disabled={busy || savingMarks || !target}
                aria-label={`${label} student: ${target ? target.name : 'none'}`}
                onClick={() => moveToStudent(target)}
            >
                {previous && <Icon aria-hidden="true" className="h-5 w-5" />}
                {previous ? 'Last' : 'Next'}
                {!previous && <Icon aria-hidden="true" className="h-5 w-5" />}
            </button>
        );
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 md:items-center md:p-6"
            role="presentation"
            onClick={close}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={`Mark student: ${name}`}
                className="relative flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden bg-accent text-secondary shadow-xl [overflow-wrap:anywhere] md:h-[min(90vh,54rem)] md:rounded-card md:border-2 md:border-secondary/20"
                onClick={e => e.stopPropagation()}
            >
                <div
                    role="tablist"
                    aria-label="What to mark"
                    className="grid shrink-0 grid-cols-2 border-b-2 border-secondary/20"
                >
                    {tabs.map(tabName => (
                        <button
                            key={tabName}
                            ref={el => {
                                tabRefs.current[tabName] = el;
                            }}
                            type="button"
                            role="tab"
                            id={`mark-tab-${tabName}`}
                            aria-selected={tab === tabName}
                            aria-controls="mark-panel"
                            tabIndex={tab === tabName ? 0 : -1}
                            disabled={busy && tab !== tabName}
                            className={`min-h-12 px-3 text-base transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${tab === tabName ? 'border-b-4 border-primary bg-accent font-bold' : 'bg-bg font-semibold text-secondary/80 hover:bg-accent'}`}
                            onClick={() => switchTab(tabName)}
                            onKeyDown={onTabKey}
                        >
                            {tabLabel[tabName]}
                        </button>
                    ))}
                </div>
                <header className="flex shrink-0 items-start justify-between gap-3 px-4 pt-3 md:px-6">
                    <div className="min-w-0">
                        <h3 className="text-xl font-semibold">{name}</h3>
                        <p className="text-sm text-secondary/80">{details}</p>
                    </div>
                    <button
                        type="button"
                        aria-label="Close marking"
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-2 border-danger text-danger transition hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger"
                        onClick={close}
                    >
                        <XMarkIcon aria-hidden="true" className="h-6 w-6" />
                    </button>
                </header>
                <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 md:px-6">
                    <div aria-live="polite" className="sr-only">
                        {announce}
                    </div>
                    {error && (
                        <p
                            role="alert"
                            className="mt-3 rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger"
                        >
                            {error}
                        </p>
                    )}
                    {notice && (
                        <p
                            role="status"
                            className="mt-3 rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm font-semibold"
                        >
                            {notice}
                        </p>
                    )}
                    <div role="tabpanel" id="mark-panel" aria-labelledby={`mark-tab-${tab}`}>
                        {tab === 'attendance' ? (
                            <AttendanceDays
                                key={enrollmentId}
                                name={name}
                                lessonDates={lessonDates}
                                statusOf={attendanceOf}
                                disabled={busy || attendanceLocked}
                                today={today}
                                onSet={onAttendance}
                                onSaving={setAttendanceSaves}
                            />
                        ) : canMarkSkills ? (
                            <MarkForm
                                key={`${classId}:${enrollmentId}:${draftVersion}`}
                                levelId={levelId}
                                classId={classId}
                                enrollmentId={enrollmentId}
                                records={records}
                                context={context}
                                busy={busy || savingMarks}
                                onPending={onPending}
                                planRef={planRef}
                                resetOutcomeRef={resetOutcomeRef}
                            />
                        ) : (
                            <p className="mt-4">
                                {unavailable ??
                                    (levelId
                                        ? `There are no skills to mark for ${levelId}.`
                                        : 'Marking is not available for this swimmer.')}
                            </p>
                        )}
                    </div>
                </div>
                <div
                    role="group"
                    aria-label="Move between students"
                    data-component="mark-student-nav"
                    className="flex shrink-0 items-center justify-between gap-2 border-t-2 border-secondary/20 bg-accent px-3 py-2 md:px-6"
                >
                    {navButton('previous')}
                    <div className="min-w-0 text-center leading-tight">
                        <p className="whitespace-nowrap text-sm font-semibold tabular-nums">
                            Student {nav.position} of {nav.total}
                        </p>
                        <p
                            role="status"
                            data-component="mark-save-status"
                            className="text-xs text-secondary/80"
                        >
                            {saveStatus()}
                        </p>
                    </div>
                    {navButton('next')}
                </div>
            </div>
            {blocked && (
                <div
                    className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6"
                    role="presentation"
                    onClick={e => {
                        e.stopPropagation();
                        setBlocked(null);
                    }}
                >
                    <div
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="mark-blocked-title"
                        className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-xl"
                        onClick={e => e.stopPropagation()}
                    >
                        <p id="mark-blocked-title" className="text-lg font-semibold">
                            These ticks for {name} cannot be saved yet
                        </p>
                        <ul className="mt-2 list-disc pl-5 text-sm">
                            {(blocked.plan?.warnings ?? []).map(w => (
                                <li key={w}>{w}</li>
                            ))}
                        </ul>
                        <div className="mt-4 flex flex-wrap gap-3">
                            <ActionButton
                                className="min-h-11"
                                autoFocus
                                variant="primary"
                                onClick={() => setBlocked(null)}
                            >
                                Keep editing
                            </ActionButton>
                            <ActionButton
                                className="min-h-11"
                                variant="outline"
                                onClick={() => {
                                    const { proceed } = blocked;
                                    setBlocked(null);
                                    proceed();
                                }}
                            >
                                Discard changes and continue
                            </ActionButton>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

import { useEffect, useState } from 'react';
import { ActionButton, ModalShell } from '../../../general-components';
import type { FixDirection, FixPlan, Oddity, OdditySkill } from '../assessment/oddities';

type OdditySwimmerGroup = { enrollmentId: string; name: string; oddities: Oddity[] };
type OdditiesClassGroup = {
    needsRefresh?: boolean;
    classId: string;
    code: string;
    title: string;
    swimmers: OdditySwimmerGroup[];
};
export type OdditiesInstructorGroup = { instructor: string; classes: OdditiesClassGroup[] };
type ReportCardOdditiesModalProps = {
    groups: OdditiesInstructorGroup[];
    ignored: Set<string>;
    busy: boolean;
    error?: string;
    notice?: string;
    planFix: (oddity: Oddity, direction: FixDirection) => FixPlan;
    onApply: (plan: FixPlan) => void;
    onIgnore: (id: string) => void;
    onRestore: (id: string) => void;
    onOpenProgress: (classId: string, enrollmentId: string) => void;
    onClose: () => void;
};
const marksText = (n: number) => (n < 3 ? `${n} of 3 marks` : `${n} marks`);
const names = (o: Oddity, ticked: boolean) =>
    [...new Set(o.criteria.filter(c => c.ticked === ticked).map(c => c.skillName))].join(' and ');
/** One skill as it reads on the report card: every subskill with its tick, the oddity's matching subskill highlighted. */
function OdditySkillColumn({ skill }: { skill: OdditySkill }) {
    return (
        <section
            aria-label={skill.skillName}
            className="rounded-2xl border-2 border-secondary/20 bg-accent p-3"
        >
            <h6 className="font-semibold">{skill.skillName}</h6>
            <p className="text-xs text-secondary/80">
                {Math.min(skill.successes, 3)} of 3 successful attempts ·{' '}
                {skill.complete ? 'skill complete' : 'skill not complete'}
            </p>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
                {skill.criteria.map(c => (
                    <li
                        key={c.criterionId}
                        data-matched={c.matched || undefined}
                        className={`flex flex-wrap items-start gap-x-2 gap-y-0.5 rounded-lg px-2 py-1 [overflow-wrap:break-word] ${c.matched ? 'bg-header/10 text-header font-semibold ring-2 ring-header' : 'text-secondary/80'}`}
                    >
                        <span
                            className={`shrink-0 rounded-full px-2 text-xs font-bold ${c.ticked ? 'bg-success text-onAction' : c.matched ? 'bg-danger text-onAction' : 'border border-secondary/40'}`}
                        >
                            {c.ticked ? '✓ Ticked' : '✗ Not ticked'}
                        </span>
                        <span className="min-w-0 basis-36 grow [overflow-wrap:anywhere]">{c.label}</span>
                        <span className="ml-auto shrink-0 text-xs font-normal">
                            {marksText(c.successfulMarks)}
                        </span>
                    </li>
                ))}
            </ul>
        </section>
    );
}
/** Supervisor review of report card oddities: same-wording must-sees that are ticked for one skill but not another. */
export function ReportCardOdditiesModal({
    groups,
    ignored,
    busy,
    error,
    notice,
    planFix,
    onApply,
    onIgnore,
    onRestore,
    onOpenProgress,
    onClose,
}: ReportCardOdditiesModalProps) {
    const [showIgnored, setShowIgnored] = useState(false);
    const [preview, setPreview] = useState<{ id: string; plan: FixPlan } | null>(null);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    const ignoredCount = groups
        .flatMap(g => g.classes.flatMap(c => c.swimmers.flatMap(s => s.oddities)))
        .filter(o => ignored.has(o.id)).length;
    // Filter from swimmers outwards so hiding the last issue also hides empty classes and instructors.
    const shown = (items: Oddity[]) => items.filter(o => showIgnored || !ignored.has(o.id));
    const visibleGroups = groups
        .map(g => ({
            ...g,
            classes: g.classes
                .map(c => ({
                    ...c,
                    swimmers: c.swimmers
                        .map(s => ({ ...s, oddities: shown(s.oddities) }))
                        .filter(s => s.oddities.length),
                }))
                .filter(c => c.swimmers.length),
        }))
        .filter(g => g.classes.length);
    const btn = 'max-sm:w-full max-lg:min-h-11';
    return (
        <ModalShell
            title="Report card oddities"
            description="Matching must-sees should agree on each report card. Tick or untick them everywhere, ignore the ones that are correct, or open the swimmer's progress. Ignored items return when you reload the page."
            onClose={onClose}
            closeLabel="Close report card oddities"
            panelClassName="max-h-[90vh] overflow-y-auto max-sm:p-4 [overflow-wrap:anywhere] max-lg:max-h-[min(90vh,calc(100dvh-3rem))]"
            notice={
                <>
                    {error && (
                        <p
                            role="alert"
                            className="rounded-card border-2 border-danger/30 bg-danger/10 p-3 text-sm font-semibold text-danger"
                        >
                            {error}
                        </p>
                    )}
                    {notice && (
                        <p
                            role="status"
                            className="rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm font-semibold"
                        >
                            {notice}
                        </p>
                    )}
                </>
            }
        >
            <div className="mt-4 flex flex-wrap items-center gap-3">
                <ActionButton
                    className="max-lg:min-h-11"
                    variant="outline"
                    size="sm"
                    aria-pressed={showIgnored}
                    onClick={() => setShowIgnored(v => !v)}
                >
                    {showIgnored ? 'Hide' : 'Show'} ignored ({ignoredCount})
                </ActionButton>
            </div>
            {visibleGroups.length === 0 && (
                <p className="mt-4">No oddities found. Every matching must-see agrees on each report card.</p>
            )}
            {visibleGroups.map(g => (
                <section key={g.instructor} className="mt-6" aria-label={`Instructor ${g.instructor}`}>
                    <h4 className="text-xl font-semibold">{g.instructor}</h4>
                    {g.classes.map(c => (
                        <div key={c.classId} className="mt-3">
                            <h5 className="text-lg font-semibold">
                                {c.code} {c.title}
                            </h5>
                            {c.needsRefresh && !busy && (
                                <p>Close this window and refresh submissions before fixing this class again.</p>
                            )}
                            {c.swimmers.map(s => (
                                <div key={s.enrollmentId} className="mt-2">
                                    <h6 className="font-semibold">{s.name}</h6>
                                    <ul className="mt-1 flex flex-col gap-3">
                                        {s.oddities.map(o => {
                                            const isIgnored = ignored.has(o.id),
                                                active = preview?.id === o.id ? preview.plan : null;
                                            return (
                                                <li
                                                    key={o.id}
                                                    className={`rounded-2xl border-2 p-3 ${isIgnored ? 'border-secondary/10 bg-bg/50 opacity-80' : 'border-secondary/20'}`}
                                                >
                                                    <p className="font-semibold">
                                                        <span className="rounded bg-header/15 text-header px-1">
                                                            “{o.label}”
                                                        </span>{' '}
                                                        is ticked in {names(o, true)} but not in{' '}
                                                        {names(o, false)}
                                                        {isIgnored && (
                                                            <span className="ml-2 text-sm font-normal">
                                                                (ignored)
                                                            </span>
                                                        )}
                                                    </p>
                                                    <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                                                        {o.skills.map(k => (
                                                            <OdditySkillColumn key={k.skillId} skill={k} />
                                                        ))}
                                                    </div>
                                                    <div className="mt-2 flex flex-wrap gap-2">
                                                        {isIgnored ? (
                                                            <ActionButton
                                                                className={btn}
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={busy}
                                                                aria-label={`Restore ${o.label} for ${s.name}`}
                                                                onClick={() => onRestore(o.id)}
                                                            >
                                                                Restore
                                                            </ActionButton>
                                                        ) : (
                                                            <>
                                                                <ActionButton
                                                                    className={btn}
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={busy || c.needsRefresh}
                                                                    aria-label={`Tick ${o.label} everywhere for ${s.name}`}
                                                                    onClick={() =>
                                                                        setPreview({
                                                                            id: o.id,
                                                                            plan: planFix(o, 'tick'),
                                                                        })
                                                                    }
                                                                >
                                                                    Tick everywhere
                                                                </ActionButton>
                                                                <ActionButton
                                                                    className={btn}
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={busy || c.needsRefresh}
                                                                    aria-label={`Untick ${o.label} everywhere for ${s.name}`}
                                                                    onClick={() =>
                                                                        setPreview({
                                                                            id: o.id,
                                                                            plan: planFix(o, 'untick'),
                                                                        })
                                                                    }
                                                                >
                                                                    Untick everywhere
                                                                </ActionButton>
                                                                <ActionButton
                                                                    className={btn}
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={busy}
                                                                    aria-label={`Ignore ${o.label} for ${s.name}`}
                                                                    onClick={() => onIgnore(o.id)}
                                                                >
                                                                    Ignore
                                                                </ActionButton>
                                                            </>
                                                        )}
                                                        <ActionButton
                                                            className={btn}
                                                            variant="outline"
                                                            size="sm"
                                                            disabled={busy}
                                                            aria-label={`Open skill progress for ${s.name}`}
                                                            onClick={() =>
                                                                onOpenProgress(c.classId, s.enrollmentId)
                                                            }
                                                        >
                                                            Open progress
                                                        </ActionButton>
                                                    </div>
                                                    {active && !isIgnored && (
                                                        <div
                                                            role="group"
                                                            aria-label={`${active.direction === 'tick' ? 'Tick' : 'Untick'} preview for ${o.label}, ${s.name}`}
                                                            className="mt-3 rounded-card border-2 border-secondary/20 bg-bg p-3 text-sm"
                                                        >
                                                            <p className="font-semibold">
                                                                {active.direction === 'tick'
                                                                    ? 'Tick'
                                                                    : 'Untick'}{' '}
                                                                {o.label} everywhere
                                                            </p>
                                                            {active.changes.length > 0 && (
                                                                <ul className="mt-1 list-disc pl-5">
                                                                    {active.changes.map((x, i) => (
                                                                        <li key={i}>{x}</li>
                                                                    ))}
                                                                </ul>
                                                            )}
                                                            {active.warnings.length > 0 && (
                                                                <ul className="mt-2 flex flex-col gap-1">
                                                                    {active.warnings.map((x, i) => (
                                                                        <li
                                                                            key={i}
                                                                            role="note"
                                                                            className="rounded-card border-2 border-danger/30 bg-danger/10 p-2 font-semibold text-danger"
                                                                        >
                                                                            {x}
                                                                        </li>
                                                                    ))}
                                                                </ul>
                                                            )}
                                                            <div className="mt-3 flex flex-wrap gap-2">
                                                                <ActionButton
                                                                    className={btn}
                                                                    variant="primary"
                                                                    size="sm"
                                                                    disabled={
                                                                        busy ||
                                                                        c.needsRefresh ||
                                                                        !active.possible
                                                                    }
                                                                    onClick={() => {
                                                                        onApply(active);
                                                                        setPreview(null);
                                                                    }}
                                                                >
                                                                    Apply fix
                                                                </ActionButton>
                                                                <ActionButton
                                                                    className={btn}
                                                                    variant="outline"
                                                                    size="sm"
                                                                    onClick={() => setPreview(null)}
                                                                >
                                                                    Cancel
                                                                </ActionButton>
                                                            </div>
                                                        </div>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </div>
                            ))}
                        </div>
                    ))}
                </section>
            ))}
        </ModalShell>
    );
}

import { getParticipantItem, setParticipantItem } from '../../../lib/storage/participantStorage';
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {
    CRITERION_TICK_THRESHOLD,
    reportCardMarks,
    skillCriteria,
} from '../../../workflows/swimming/report-cards/reportCards';
import type { ResultOperation, ResultPayload, ResultRecord } from '../../../lib/api/results/results';
import previous from '../../../workflows/swimming/curriculum/results/curriculum-previous.json';
import {
    PREVIOUS_CURRICULUM_VERSION,
    TIMED_SKILLS,
    curriculumMigration,
    isTranslated,
    skillNameFor,
    toCurrentRecords,
    type CurrentRecord,
} from '../../../workflows/swimming/curriculum/results/translate';
export { TIMED_SKILLS };

/**
 * Within one level, matching descriptions such as "Rhythmic kick" should agree
 * across skills. Generic outcomes such as distance or time vary by skill, even
 * when they use the same words.
 */
type EquivalentGroup = { key: string; label: string; criterionIds: string[] };
type OddityCriterion = {
    criterionId: string;
    skillId: string;
    skillName: string;
    ticked: boolean;
    successfulMarks: number;
    skillSuccesses: number;
    skillComplete: boolean;
    attempts: number;
};
/** Include every criterion of the skill. Only the group being compared has `matched` set. */
export type OdditySkill = {
    skillId: string;
    skillName: string;
    successes: number;
    complete: boolean;
    attempts: number;
    criteria: {
        criterionId: string;
        label: string;
        ticked: boolean;
        successfulMarks: number;
        matched: boolean;
    }[];
};
export type Oddity = {
    id: string;
    classId: string;
    enrollmentId: string;
    level: string;
    key: string;
    label: string;
    criteria: OddityCriterion[];
    skills: OdditySkill[];
};
export type FixDirection = 'tick' | 'untick';
export type FixContext = {
    sessionId: string;
    datasetId: string;
    lessonDates: string[];
    curriculumVersion: string;
    now: () => string;
    newId: () => string;
};
export type FixPlan = {
    direction: FixDirection;
    possible: boolean;
    operations: ResultOperation[];
    changes: string[];
    warnings: string[];
};

const criteriaText = curriculum.criteria as Record<string, string>;
const skillNames = curriculum.skills as Record<string, string>;
const previousText = previous.criteria as Record<string, string>;
const criterionLabel = (text: string) => text.trim().replace(/:$/, '').trim();
const criterionList = Object.entries(criteriaText);
/** Generic outcome criteria (normalized text) that differ per skill and must never be compared. */
const EXCLUDED_CRITERIA = [
    /^participation in a water activity/,
    /minimum distance/,
    /^distance (completed|requirement)/,
    /minimum time met/,
    /^time (requirement met|met or bettered)/,
    /^repetitions completed/,
    /^completion of skills in a continuous sequence/,
    /^continuous propulsion$/,
    /^\d+ m\b/,
    /^\d+ metres? distance/,
    /^\d+ seconds? time/,
    /must sees/,
    /as fast as possible/,
];
export const normalizeCriterion = (text: string) =>
    text
        .toLowerCase()
        .trim()
        .replace(/[;,:.]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
const skillOf = (criterionId: string) => criterionId.split(':').slice(0, 2).join(':');
const levelOf = (id: string) => id.split(':')[0];

const groupCache = new Map<string, EquivalentGroup[]>();
/** Groups of same-worded criteria spread over at least two skills of the level, in curriculum order. */
export function equivalentCriteriaGroups(level: string): EquivalentGroup[] {
    const cached = groupCache.get(level);
    if (cached) return cached;
    const byKey = new Map<string, EquivalentGroup>();
    for (const [id, text] of criterionList) {
        if (levelOf(id) !== level) continue;
        const key = normalizeCriterion(text);
        if (!key || EXCLUDED_CRITERIA.some(re => re.test(key))) continue;
        const group = byKey.get(key);
        if (group) group.criterionIds.push(id);
        else byKey.set(key, { key, label: criterionLabel(text), criterionIds: [id] });
    }
    const groups = [...byKey.values()].filter(g => new Set(g.criterionIds.map(skillOf)).size >= 2);
    groupCache.set(level, groups);
    return groups;
}

type Scope = { classId: string; enrollmentId: string; curriculumVersion: string };

function hasMark(attempt: ResultRecord, criterionId: string) {
    return attempt.payload.results?.some(
        result => result.subskillId === criterionId && result.status === 'successful',
    );
}

function countMarks(attempts: ResultRecord[], criterionId: string) {
    // An attempt contributes at most one mark for a given criterion.
    return attempts.reduce((total, attempt) => total + (hasMark(attempt, criterionId) ? 1 : 0), 0);
}

/** Compare one swimmer's report card after translating earlier attempts to the current curriculum. */
export function findOddities(records: ResultRecord[], scope: Scope): Oddity[] {
    const attempts = toCurrentRecords(records).filter(
        record =>
            !record.deleted &&
            record.kind === 'attempt' &&
            record.curriculumVersion === scope.curriculumVersion &&
            record.classId === scope.classId &&
            record.enrollmentId === scope.enrollmentId &&
            !!record.payload.skillId,
    );
    const bySkill = new Map<string, ResultRecord[]>();
    for (const attempt of attempts) {
        const skillId = attempt.payload.skillId!;
        const existing = bySkill.get(skillId);
        if (existing) existing.push(attempt);
        else bySkill.set(skillId, [attempt]);
    }

    const oddities: Oddity[] = [];
    const levels = [...new Set([...bySkill.keys()].map(levelOf))].sort();
    for (const level of levels) {
        const marks = reportCardMarks(attempts, level, scope.curriculumVersion);
        for (const group of equivalentCriteriaGroups(level)) {
            // A completed skill can tick a box even when its own mark count is low.
            // Compare visible ticks first, then collect the counts for the preview.
            const hasTick = group.criterionIds.some(id => marks.ticked.has(id));
            const hasGap = group.criterionIds.some(id => !marks.ticked.has(id));
            if (!hasTick || !hasGap) continue;

            const criteria = group.criterionIds.map(criterionId => {
                const skillId = skillOf(criterionId);
                const inSkill = bySkill.get(skillId) ?? [];
                return {
                    criterionId,
                    skillId,
                    skillName: skillNames[skillId] ?? skillId,
                    ticked: marks.ticked.has(criterionId),
                    successfulMarks: countMarks(inSkill, criterionId),
                    skillSuccesses: inSkill.filter(attempt => attempt.success).length,
                    skillComplete: marks.completeSkills.has(skillId),
                    attempts: inSkill.length,
                };
            });
            const skillIds = [...new Set(criteria.map(criterion => criterion.skillId))];
            const skills = skillIds.map(skillId => {
                const inSkill = bySkill.get(skillId) ?? [];
                const first = criteria.find(criterion => criterion.skillId === skillId)!;
                return {
                    skillId,
                    skillName: first.skillName,
                    successes: first.skillSuccesses,
                    complete: first.skillComplete,
                    attempts: first.attempts,
                    criteria: skillCriteria(skillId).map(criterionId => ({
                        criterionId,
                        label: criterionLabel(criteriaText[criterionId]),
                        ticked: marks.ticked.has(criterionId),
                        successfulMarks: countMarks(inSkill, criterionId),
                        matched: group.criterionIds.includes(criterionId),
                    })),
                };
            });
            oddities.push({
                id: `${scope.classId}:${scope.enrollmentId}:${level}:${group.key}`,
                classId: scope.classId,
                enrollmentId: scope.enrollmentId,
                level,
                key: group.key,
                label: group.label,
                criteria,
                skills,
            });
        }
    }
    return oddities;
}

/** Match the server's result_validate rule, including laps and elapsed time for benchmarks. */
export function attemptSucceeds(payload: ResultPayload): boolean {
    if (!(payload.results ?? []).every(result => result.status === 'successful')) return false;
    const limit = payload.skillId ? TIMED_SKILLS.get(payload.skillId) : undefined;
    if (limit === undefined) return true;
    const timing = payload.timed;
    return !!timing && timing.lapsCompleted === timing.lapsRequired && timing.elapsedMs <= limit;
}

export const distanceCriterion = (skillId: string) => `${skillId}:2`;
export const timeMetCriterion = (skillId: string) => `${skillId}:3`;

/** Each benchmark box uses only its own measurement on the original attempt. */
function timingAllows(payload: ResultPayload, criterionId: string, skillId: string, limit: number) {
    const timing = payload.timed;
    if (criterionId === timeMetCriterion(skillId)) return timing !== undefined && timing.elapsedMs <= limit;
    if (criterionId === distanceCriterion(skillId))
        return timing !== undefined && timing.lapsCompleted === timing.lapsRequired;
    return true;
}

const newer = (a: ResultRecord, b: ResultRecord) =>
    b.lessonDate.localeCompare(a.lessonDate) ||
    (b.payload.submittedAt ?? '').localeCompare(a.payload.submittedAt ?? '') ||
    b.recordId.localeCompare(a.recordId);
const dateList = (attempts: ResultRecord[]) =>
    [...new Set(attempts.map(attempt => attempt.lessonDate))].sort().join(', ');
const quoted = (text: string) => `"${criterionLabel(text)}"`;
const previousLabels = (ids: string[]) => ids.map(id => quoted(previousText[id] ?? id)).join(', ');

type PlanNames = {
    criterion: (criterionId: string) => { skill: string; label: string };
    skill: (skillId: string) => string;
};
type CriteriaChange = { classId: string; enrollmentId: string; toTick: string[]; toUntick: string[] };
type CriteriaPlanOptions = {
    names?: PlanNames;
    /** Skills whose completion changes should appear in the preview. */
    skills?: string[];
    /** Omit criteria already covered by the caller from collateral change warnings. */
    related?: string[];
    /** Without a timing provider, timed skills can only use existing attempts. */
    timed?: (skillId: string, marked: ReadonlySet<string>) => NonNullable<ResultPayload['timed']>;
    /** Require enough fully successful attempts for these changed skills. */
    completeSkills?: string[];
    /** Additional boxes to tick on each new attempt, including existing wanted ticks. */
    alsoMark?: (skillId: string) => string[];
    /** Require the original measurements to support any newly achieved benchmark boxes. */
    respectTimes?: boolean;
    /** Remove every successful mark for these criteria, even if already below the tick threshold. */
    clear?: string[];
};
type CriteriaPlan = {
    possible: boolean;
    operations: ResultOperation[];
    changes: string[];
    warnings: string[];
};
const defaultNames: PlanNames = {
    criterion: id => ({
        skill: skillNames[skillOf(id)] ?? skillOf(id),
        label: criterionLabel(criteriaText[id] ?? id),
    }),
    skill: id => skillNames[id] ?? id,
};

/**
 * One earlier criterion can supply several current ticks. List the others in
 * curriculum order so a supervisor can see what else an untick will change.
 */
function previousEditWarning(source: ResultRecord, edited: Set<string>, requested: Set<string>) {
    const oldSkill = source.payload.skillId!;
    const oldName = skillNameFor(PREVIOUS_CURRICULUM_VERSION, oldSkill);
    const ids = [...edited];
    const verb = ids.length === 1 ? 'is' : 'are';
    const warning = `This also changes the original ${oldName} record dated ${source.lessonDate}, which was saved in the previous curriculum: ${previousLabels(ids)} ${verb} set to not yet there.`;

    const others: string[] = [];
    for (const [skillId, sources] of Object.entries(curriculumMigration.skills)) {
        if (!sources.includes(oldSkill)) continue;
        for (const [id, text] of criterionList) {
            if (skillOf(id) !== skillId || requested.has(id)) continue;
            const rule = curriculumMigration.subskills[id];
            if (rule?.from.some(sourceId => edited.has(sourceId))) {
                others.push(`${skillNames[skillId] ?? skillId}: ${quoted(text)}`);
            }
        }
    }
    if (!others.length) return warning;
    const pronoun = ids.length === 1 ? 'it' : 'them';
    return `${warning} Other subskills fed by ${pronoun} lose their mark from that attempt too: ${others.join('; ')}.`;
}

/**
 * Keep edits on the stored records. Each count uses a fresh translation of
 * those edits because changing one old attempt can affect several skills.
 */
function editableAttempts(records: ResultRecord[], change: CriteriaChange, context: FixContext) {
    const originals = records
        .filter(
            record =>
                !record.deleted &&
                record.kind === 'attempt' &&
                record.classId === change.classId &&
                record.enrollmentId === change.enrollmentId &&
                !!record.payload.skillId &&
                (record.curriculumVersion === context.curriculumVersion ||
                    record.curriculumVersion === PREVIOUS_CURRICULUM_VERSION),
        )
        .sort(newer);
    const resultsByRecord = new Map(originals.map(record => [record.recordId, record.payload.results ?? []]));
    const touched = new Set<string>();
    const editedPrevious = new Map<string, Set<string>>();

    function current(): CurrentRecord[] {
        const edited = originals.map(record => {
            if (!touched.has(record.recordId)) return record;
            const payload = { ...record.payload, results: resultsByRecord.get(record.recordId) };
            return { ...record, payload, success: attemptSucceeds(payload) };
        });
        return toCurrentRecords(edited).filter(
            record => record.curriculumVersion === context.curriculumVersion,
        );
    }

    function successes(skillId: string) {
        return current().filter(record => record.payload.skillId === skillId && record.success).length;
    }

    function setStatus(recordId: string, ids: string[], status: 'successful' | 'not_yet') {
        const results = resultsByRecord.get(recordId)!;
        resultsByRecord.set(
            recordId,
            results.map(result => (ids.includes(result.subskillId) ? { ...result, status } : result)),
        );
        touched.add(recordId);
    }

    function removeTranslatedMark(attempt: CurrentRecord, criterionId: string) {
        const source = originals.find(record => record.recordId === attempt.translatedFrom)!;
        const rule = curriculumMigration.subskills[criterionId];
        const marked = resultsByRecord
            .get(source.recordId)!
            .filter(result => result.status === 'successful')
            .map(result => result.subskillId);
        // A box without a direct source inherits the old skill's success.
        // Removing one successful criterion is enough to break that success.
        const ids = rule?.from.length ? rule.from.filter(id => marked.includes(id)) : marked.slice(0, 1);
        if (!ids.length) return;
        setStatus(source.recordId, ids, 'not_yet');
        const edited = editedPrevious.get(source.recordId) ?? new Set<string>();
        ids.forEach(id => edited.add(id));
        editedPrevious.set(source.recordId, edited);

        const skill = skillNameFor(PREVIOUS_CURRICULUM_VERSION, source.payload.skillId!);
        return `edits the earlier-curriculum record of ${skill} dated ${source.lessonDate}, setting ${previousLabels(ids)} to not yet`;
    }

    function previousWarnings(requested: Set<string>) {
        return [...editedPrevious].map(([recordId, ids]) => {
            const source = originals.find(record => record.recordId === recordId)!;
            return previousEditWarning(source, ids, requested);
        });
    }

    // Combine all edits to a source record into one revision against its original base.
    function operations(): ResultOperation[] {
        return originals
            .filter(record => touched.has(record.recordId))
            .map(record => {
                const {
                    revision,
                    deleted: _deleted,
                    success: _success,
                    updatedAt: _updatedAt,
                    ...original
                } = record;
                return {
                    ...original,
                    operationId: context.newId(),
                    baseRevision: revision,
                    action: 'upsert' as const,
                    payload: { ...record.payload, results: resultsByRecord.get(record.recordId) },
                };
            });
    }

    return { current, successes, setStatus, removeTranslatedMark, previousWarnings, operations };
}

/** Both card marking and oddity fixes produce a preview. Only the caller submits it. */
export function planCriteriaChanges(
    change: CriteriaChange,
    records: ResultRecord[],
    context: FixContext,
    options: CriteriaPlanOptions = {},
): CriteriaPlan {
    const { classId, enrollmentId, toTick, toUntick } = change;
    const { timed: timedFor, alsoMark } = options;
    const names = options.names ?? defaultNames;
    const attempts = editableAttempts(records, change, context);
    const clear = new Set(options.clear ?? []);
    const skills = options.skills ?? [...new Set([...toTick, ...toUntick, ...clear].map(skillOf))];
    const before = new Map(skills.map(skillId => [skillId, attempts.successes(skillId)]));
    const addedBySkill = new Map<string, string[][]>();
    const changes: string[] = [];
    const warnings: string[] = [];
    let impossible = false;

    function tick(criterionId: string) {
        const skillId = skillOf(criterionId);
        const inSkill = attempts.current().filter(attempt => attempt.payload.skillId === skillId);
        const { skill, label } = names.criterion(criterionId);
        const needed = CRITERION_TICK_THRESHOLD - countMarks(inSkill, criterionId);
        if (needed <= 0) return;

        // The newest eligible stored attempts fill the gap first. Translated
        // attempts count towards the threshold but cannot gain new marks.
        const limit = TIMED_SKILLS.get(skillId);
        const eligible = inSkill.filter(attempt => {
            if (isTranslated(attempt) || hasMark(attempt, criterionId)) return false;
            if (!options.respectTimes || limit === undefined) return true;
            return timingAllows(attempt.payload, criterionId, skillId, limit);
        });
        const edits = eligible.slice(0, needed);
        for (const attempt of edits) attempts.setStatus(attempt.recordId, [criterionId], 'successful');
        if (edits.length) {
            changes.push(
                `${skill}: "${label}": mark achieved on ${edits.length} existing attempt${edits.length === 1 ? '' : 's'} dated ${dateList(edits)}`,
            );
        }

        const missing = needed - edits.length;
        if (!missing) return;
        if (TIMED_SKILLS.has(skillId) && !timedFor) {
            impossible = true;
            const warning = `${skill} is a timed benchmark. New attempts cannot be added for it, and its existing attempts cannot reach ${CRITERION_TICK_THRESHOLD} achieved marks for "${label}".`;
            if (!warnings.includes(warning)) warnings.push(warning);
            return;
        }

        // Each list position represents one new attempt. Criteria needing
        // three and two marks share the first two attempts and use three in total.
        const additions = addedBySkill.get(skillId) ?? [];
        for (let index = 0; index < missing; index++) {
            additions[index] ??= [];
            additions[index].push(criterionId);
        }
        addedBySkill.set(skillId, additions);
    }

    function untick(criterionId: string) {
        const skillId = skillOf(criterionId);
        const marked = attempts
            .current()
            .filter(attempt => attempt.payload.skillId === skillId && hasMark(attempt, criterionId));
        const { skill, label } = names.criterion(criterionId);
        const name = `${skill}: "${label}"`;
        // Unticking keeps up to two marks. Clearing removes every mark.
        const keep = clear.has(criterionId) ? 0 : CRITERION_TICK_THRESHOLD - 1;
        const remove = marked.length - keep;
        if (remove <= 0) return;

        // Prefer successful attempts so the completed skill cannot keep
        // the box ticked. Within each group, edit the newest attempts first.
        marked.sort((a, b) => Number(b.success) - Number(a.success) || newer(a, b));
        const selected = marked.slice(0, remove);
        const direct = selected.filter(attempt => !isTranslated(attempt));
        for (const attempt of direct) attempts.setStatus(attempt.recordId, [criterionId], 'not_yet');
        if (direct.length) {
            changes.push(
                `${name}: mark not yet on ${direct.length} attempt${direct.length === 1 ? '' : 's'} dated ${dateList(direct)}`,
            );
        }
        for (const attempt of selected.filter(isTranslated)) {
            const edit = attempts.removeTranslatedMark(attempt, criterionId);
            if (edit) changes.push(`${name}: ${edit}`);
        }
    }

    function ensureComplete(skillId: string) {
        if (!skills.includes(skillId) || (TIMED_SKILLS.has(skillId) && !timedFor)) return;
        // A tick on every criterion can still leave too few successful attempts,
        // for example when a lap was missed. Extra attempts get all the wanted boxes
        // through alsoMark, just like the additions already scheduled for this skill.
        const additions = addedBySkill.get(skillId) ?? [];
        const missing = CRITERION_TICK_THRESHOLD - attempts.successes(skillId) - additions.length;
        if (missing <= 0) return;
        for (let index = 0; index < missing; index++) additions.push([]);
        addedBySkill.set(skillId, additions);
    }

    function newAttempts(lessonDate: string) {
        const additions: ResultOperation[] = [];
        for (const [skillId, planned] of addedBySkill) {
            const extra = alsoMark?.(skillId) ?? [];
            for (const criteria of planned) {
                const stamp = context.now();
                const recordId = context.newId();
                const marked = new Set([...criteria, ...extra]);
                const results = skillCriteria(skillId).map(subskillId => ({
                    subskillId,
                    status: marked.has(subskillId) ? ('successful' as const) : ('not_yet' as const),
                }));
                const timed =
                    TIMED_SKILLS.has(skillId) && timedFor ? { timed: timedFor(skillId, marked) } : {};
                additions.push({
                    operationId: context.newId(),
                    sessionId: context.sessionId,
                    datasetId: context.datasetId,
                    classId,
                    enrollmentId,
                    recordId,
                    kind: 'attempt',
                    action: 'upsert',
                    baseRevision: 0,
                    lessonDate,
                    curriculumVersion: context.curriculumVersion,
                    payload: { skillId, createdAt: stamp, submittedAt: stamp, results, ...timed },
                });
            }
            changes.push(
                `${names.skill(skillId)}: adds ${planned.length} supervisor attempt${planned.length === 1 ? '' : 's'} dated ${lessonDate}`,
            );
        }
        return additions;
    }

    // A clear supersedes an ordinary untick. Process each removal only once.
    for (const id of toTick) tick(id);
    for (const id of new Set([...toUntick, ...clear])) untick(id);
    const requested = new Set([...toTick, ...toUntick, ...clear, ...(options.related ?? [])]);
    warnings.push(...attempts.previousWarnings(requested));

    if (!impossible) {
        for (const skillId of options.completeSkills ?? []) ensureComplete(skillId);
    }
    const latest = [...context.lessonDates].sort().pop();
    if (addedBySkill.size && !latest) {
        impossible = true;
        warnings.push('The class has no lesson dates, so supervisor attempts cannot be added.');
    }
    if (impossible) return { possible: false, operations: [], changes: [], warnings };

    const additions = latest ? newAttempts(latest) : [];
    for (const skillId of skills) {
        const previousCount = before.get(skillId)!;
        const addedSuccesses = additions.filter(
            operation => operation.payload.skillId === skillId && attemptSucceeds(operation.payload),
        ).length;
        const now = attempts.successes(skillId) + addedSuccesses;
        if (previousCount < CRITERION_TICK_THRESHOLD && now >= CRITERION_TICK_THRESHOLD) {
            changes.push(
                `${names.skill(skillId)}: reaches ${CRITERION_TICK_THRESHOLD} of ${CRITERION_TICK_THRESHOLD} successful attempts, so the whole skill counts as complete.`,
            );
        }
        if (previousCount >= CRITERION_TICK_THRESHOLD && now < CRITERION_TICK_THRESHOLD) {
            warnings.push(
                `${names.skill(skillId)} will drop to ${now} of ${CRITERION_TICK_THRESHOLD} successful attempts, so the other criteria of that skill lose their tick too and the level result may become I.`,
            );
        }
    }

    const operations = [...attempts.operations(), ...additions];
    if (!operations.length) {
        return {
            possible: false,
            operations: [],
            changes: [],
            warnings: [...warnings, 'Nothing needs to change.'],
        };
    }
    return { possible: true, operations, changes, warnings };
}

/** Oddity fixes use the group's wording. Only card marking supplies timing for new benchmark attempts. */
export function planOddityFix(
    oddity: Oddity,
    records: ResultRecord[],
    direction: FixDirection,
    context: FixContext,
): FixPlan {
    const ids = oddity.criteria
        .filter(c => (direction === 'tick' ? !c.ticked : c.ticked))
        .map(c => c.criterionId);
    const names: PlanNames = {
        criterion: id => {
            const c = oddity.criteria.find(x => x.criterionId === id)!;
            return { skill: c.skillName, label: oddity.label };
        },
        skill: id => skillNameOf(oddity, id),
    };
    const plan = planCriteriaChanges(
        {
            classId: oddity.classId,
            enrollmentId: oddity.enrollmentId,
            toTick: direction === 'tick' ? ids : [],
            toUntick: direction === 'untick' ? ids : [],
        },
        records,
        context,
        {
            names,
            skills: [...new Set(oddity.criteria.map(c => c.skillId))],
            related: oddity.criteria.map(c => c.criterionId),
        },
    );
    return { direction, ...plan };
}
const skillNameOf = (o: Oddity, skillId: string) =>
    o.criteria.find(c => c.skillId === skillId)?.skillName ?? skillNames[skillId] ?? skillId;

/** Ignored IDs live in this workspace's memory. Invalid data leaves every finding visible. */
export function loadIgnoredOddities(storageKey: string): Set<string> {
    try {
        const saved = JSON.parse(getParticipantItem(storageKey) ?? '[]');
        return new Set(
            Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [],
        );
    } catch {
        return new Set();
    }
}
export function saveIgnoredOddities(storageKey: string, ids: Set<string>): void {
    setParticipantItem(storageKey, JSON.stringify([...ids]));
}

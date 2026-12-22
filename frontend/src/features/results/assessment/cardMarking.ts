import type { ResultOperation, ResultPayload, ResultRecord } from '../../../lib/api/results/results';
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import {
    levelSkills,
    reportCardMarks,
    skillCriteria as skillCriterionIds,
} from '../../../workflows/swimming/report-cards/reportCards';
import {
    TIMED_SKILLS,
    attemptSucceeds,
    distanceCriterion,
    planCriteriaChanges,
    timeMetCriterion,
    type FixContext,
} from './oddities';

/** The temporary web marking UI writes ordinary attempts, just like the tablet. */
export const WEB_MARKING_ENABLED = true;

const criteriaText = curriculum.criteria as Record<string, string>;
const skillNames = curriculum.skills as Record<string, string>;
const skillOf = (criterionId: string) => criterionId.split(':').slice(0, 2).join(':');

/** Keep both skills and their criteria in printed card order. */
export const levelCriteria = (levelId: string): { skillId: string; criteria: string[] }[] =>
    levelSkills(levelId).map(skillId => ({ skillId, criteria: skillCriterionIds(skillId) }));

type Swimmer = { classId: string; enrollmentId: string };

function swimmerRecords(records: ResultRecord[], { classId, enrollmentId }: Swimmer) {
    return records.filter(record => record.classId === classId && record.enrollmentId === enrollmentId);
}

export function currentCardTicks(
    records: ResultRecord[],
    levelId: string,
    version: string,
    scope?: Swimmer,
): Set<string> {
    const attempts = scope ? swimmerRecords(records, scope) : records;
    return reportCardMarks(attempts, levelId, version).ticked;
}

export type CardMarkPlan = {
    possible: boolean;
    operations: ResultOperation[];
    changes: string[];
    warnings: string[];
    /** Identifies the completion override in this batch when the override changed. */
    outcomeOperationId?: string;
};

type CardMarkInput = Swimmer & {
    records: ResultRecord[];
    levelId: string;
    /** Criterion IDs the swimmer's card should show after saving. */
    desired: Set<string>;
    context: FixContext;
    /** Clear every unwanted mark in these skills so a partial skill leaves
     * no successful attempt on the attendance sheet. Fully selected skills are untouched. */
    clearSkills?: ReadonlySet<string>;
};

/** Preview the card using the same record IDs and revisions as the planned upserts. */
function applyOperations(
    records: ResultRecord[],
    operations: ResultOperation[],
    version: string,
): ResultRecord[] {
    const byId = new Map(records.map(record => [record.recordId, record]));
    for (const operation of operations) {
        const previous = byId.get(operation.recordId);
        const allSuccessful = (operation.payload.results ?? []).every(
            result => result.status === 'successful',
        );
        // Earlier-curriculum edits can only remove marks. Preserve the old
        // success decision unless an edited criterion now fails.
        const success =
            operation.curriculumVersion === version
                ? attemptSucceeds(operation.payload)
                : (previous?.success ?? false) && allSuccessful;
        byId.set(operation.recordId, {
            ...operation,
            revision: (previous?.revision ?? 0) + 1,
            deleted: false,
            success,
            updatedAt: operation.payload.submittedAt ?? '',
        });
    }
    return [...byId.values()];
}

/**
 * The server needs timing on every new benchmark attempt. The card has only
 * two boxes, so encode distance as one lap and time as the benchmark itself
 * when met, one second over otherwise. Existing attempts keep their timing.
 */
export const derivedTiming = (
    skillId: string,
    marked: ReadonlySet<string>,
): NonNullable<ResultPayload['timed']> => ({
    lapsRequired: 1,
    lapsCompleted: marked.has(distanceCriterion(skillId)) ? 1 : 0,
    elapsedMs: (TIMED_SKILLS.get(skillId) ?? 0) + (marked.has(timeMetCriterion(skillId)) ? 0 : 1000),
});

function describeCriterion(id: string) {
    const skillId = skillOf(id);
    const label = criteriaText[id].trim().replace(/:$/, '');
    return `${skillNames[skillId] ?? skillId}: ${label}`;
}

function incompleteSkillWarning(skillId: string) {
    const name = skillNames[skillId] ?? skillId;
    const why = TIMED_SKILLS.has(skillId)
        ? 'fewer than 3 of its attempts have every box, every lap completed and the time within the benchmark'
        : 'fewer than 3 of its attempts are fully successful';
    return `${name}: every box was asked for but the skill will not read complete (${why}), which can affect the level result.`;
}

function emptyPlan(possible: boolean, warnings: string[] = []): CardMarkPlan {
    return { possible, operations: [], changes: [], warnings };
}

/** Plan one swimmer's edits, then verify the resulting ticks against the whole level. */
export function planCardMarks({
    records,
    classId,
    enrollmentId,
    levelId,
    desired,
    context,
    clearSkills,
}: CardMarkInput): CardMarkPlan {
    const version = context.curriculumVersion;
    const mine = swimmerRecords(records, { classId, enrollmentId });
    const order = levelCriteria(levelId).flatMap(skill => skill.criteria);
    const wanted = new Set(order.filter(id => desired.has(id)));
    const current = currentCardTicks(mine, levelId, version);
    const toTick = order.filter(id => wanted.has(id) && !current.has(id));
    const toUntick = order.filter(id => !wanted.has(id) && current.has(id));

    // An unticked box can still have one or two successful marks to clear.
    const clear = order.filter(id => !wanted.has(id) && clearSkills?.has(skillOf(id)));
    const ticksUnchanged = !toTick.length && !toUntick.length;
    if (ticksUnchanged && !clear.length) return emptyPlan(true);

    const touched = [...new Set([...toTick, ...toUntick, ...clear].map(skillOf))];
    const completeSkills = touched.filter(
        skillId => TIMED_SKILLS.has(skillId) && skillCriterionIds(skillId).every(id => wanted.has(id)),
    );

    function alsoMark(skillId: string) {
        // Carry forward existing ticks on new attempts. For timed skills every
        // wanted box must be present together for an attempt to count.
        const timed = TIMED_SKILLS.has(skillId);
        return skillCriterionIds(skillId).filter(id => wanted.has(id) && (timed || !toTick.includes(id)));
    }

    const plan = planCriteriaChanges({ classId, enrollmentId, toTick, toUntick }, mine, context, {
        clear,
        timed: derivedTiming,
        skills: touched,
        respectTimes: true,
        completeSkills,
        alsoMark,
    });

    // A clear-only request succeeds if the swimmer already has no marks to clear.
    if (
        ticksUnchanged &&
        !plan.operations.length &&
        plan.warnings.length === 1 &&
        plan.warnings[0] === 'Nothing needs to change.'
    )
        return emptyPlan(true);

    const warnings = [...plan.warnings];
    if (!plan.possible) return emptyPlan(false, warnings);

    // An earlier-curriculum correction can affect more than one current box.
    // Reject the entire preview if even one resulting tick differs.
    const preview = applyOperations(mine, plan.operations, version);
    const after = reportCardMarks(preview, levelId, version);
    const mismatches = order.filter(id => after.ticked.has(id) !== wanted.has(id));
    if (mismatches.length) {
        const labels = mismatches.map(describeCriterion).join('; ');
        warnings.push(
            `The card cannot be changed to the requested marks (${labels}), so nothing was planned.`,
        );
        return emptyPlan(false, warnings);
    }

    // Criteria can reach their thresholds on different attempts. A whole skill
    // still requires three fully successful attempts.
    for (const skillId of touched) {
        const fullySelected = skillCriterionIds(skillId).every(id => desired.has(id));
        if (fullySelected && !after.completeSkills.has(skillId))
            warnings.push(incompleteSkillWarning(skillId));
    }
    return { possible: true, operations: plan.operations, changes: plan.changes, warnings };
}

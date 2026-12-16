import { fetchFreshLessonPlan } from '../../../../lib/serverApi';
import type { ResultRegistry } from '../../../../lib/api/results/results';
import { findCurriculumLevel, findPlanningSkill } from '../../../../workflows/swimming/curriculum/planning/lessonSkills';
import type { PrivateExportClass } from './buildPrivatePackage';

/** Read only the selected instructor's current classes and registered lesson dates. */
export async function loadPrivatePlans(sessionId: string, instructorId: string, classes: PrivateExportClass[], registry: ResultRegistry) {
    const selected = classes.filter(c => c.instructorId === instructorId);
    const plans = await Promise.all(selected.map(async cls => {
        const matching = registry.courses.filter(c => c.classId === cls.id && c.instructorId === instructorId);
        if (matching.length !== 1) throw new Error(`Class ${cls.code} is not registered for this instructor.`);
        const entries = await Promise.all(matching[0].lessonDates.map(async date => {
            const response = await fetchFreshLessonPlan(sessionId, cls.id, date);
            if (!response.plan) return null;
            const level = findCurriculumLevel(cls.level) || findCurriculumLevel(response.plan.curriculum_level || '');
            return { date, curriculumLevel: level?.id || '', rows: response.plan.rows.map(row => {
                const skill = findPlanningSkill(level, row.skill);
                return { skill: row.skill, activity: row.activity, location: row.location, duration: row.duration,
                    ...(row.equipment ? { equipment: row.equipment } : {}),
                    ...(row.activities ? { activities: row.activities.map(a => ({ kind: a.kind, text: a.text })) } : {}),
                    ...(row.workout ? { workout: { version: row.workout.version, title: row.workout.title, sections: Object.fromEntries((['warmUp', 'mainSet', 'coolDown'] as const).map(section => [section, row.workout!.sections[section].map(set => ({ repetitions: set.repetitions, distance: set.distance, activity: set.activity, notes: set.notes, ...(set.timing ? { timing: { kind: set.timing.kind, seconds: set.timing.seconds } } : {}) }))])) } } : {}),
                    ...(skill ? { skillId: skill.id } : {}) };
            }) };
        }));
        return { sourceId: matching[0].sourceId, plans: entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null) };
    }));
    return new Map(plans.map(item => [item.sourceId, item.plans]));
}

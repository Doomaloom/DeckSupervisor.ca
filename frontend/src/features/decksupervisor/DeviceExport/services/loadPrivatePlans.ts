import { fetchFreshLessonPlans } from '../../../../lib/api/staffing/lessonPlanBatch';
import type { ResultRegistry } from '../../../../lib/api/results/results';
import { findCurriculumLevel, findPlanningSkill } from '../../../../workflows/swimming/curriculum/planning/lessonSkills';
import type { PrivateExportClass } from './buildPrivatePackage';

/** Read only the selected instructor's current classes and registered lesson dates. */
export async function loadPrivatePlans(sessionId: string, instructorId: string, classes: PrivateExportClass[], registry: ResultRegistry) {
    if (registry.sessionId !== sessionId || !instructorId) throw new Error('Check the selected session and instructor.');
    const selected = classes.filter(c => c.instructorId === instructorId).map(cls => {
        const matching = registry.courses.filter(c => c.classId === cls.id && c.instructorId === instructorId);
        if (matching.length !== 1) throw new Error(`Class ${cls.code} is not registered for this instructor.`);
        return { cls, course: matching[0] };
    });
    const { plans } = await fetchFreshLessonPlans(sessionId,
        selected.map(({ cls, course }) => ({ class_id: cls.id, weeks: course.lessonDates })), { instructorId });
    const byDate = new Map(plans.map(plan => [`${plan.class_id}:${plan.week}`, plan]));
    return new Map(selected.map(({ cls, course }) => {
        const entries = course.lessonDates.map(date => {
            const plan = byDate.get(`${cls.id}:${date}`);
            if (!plan) return null;
            const level = findCurriculumLevel(cls.level) || findCurriculumLevel(plan.curriculum_level || '');
            return { date, curriculumLevel: level?.id || '', rows: plan.rows.map(row => {
                const skill = findPlanningSkill(level, row.skill);
                return { skill: row.skill, activity: row.activity, location: row.location, duration: row.duration,
                    ...(row.equipment ? { equipment: row.equipment } : {}),
                    ...(row.activities ? { activities: row.activities.map(a => ({ kind: a.kind, text: a.text })) } : {}),
                    ...(row.workout ? { workout: { version: row.workout.version, title: row.workout.title, sections: Object.fromEntries((['warmUp', 'mainSet', 'coolDown'] as const).map(section => [section, row.workout!.sections[section].map(set => ({ repetitions: set.repetitions, distance: set.distance, activity: set.activity, notes: set.notes, ...(set.timing ? { timing: { kind: set.timing.kind, seconds: set.timing.seconds } } : {}) }))])) } } : {}),
                    ...(skill ? { skillId: skill.id } : {}) };
            }) };
        });
        return [course.sourceId, entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null)];
    }));
}

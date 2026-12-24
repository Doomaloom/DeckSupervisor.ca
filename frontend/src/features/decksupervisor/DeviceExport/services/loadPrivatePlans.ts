import { fetchFreshLessonPlans } from '../../../../lib/api/staffing/lessonPlanBatch';
import type { LessonPlan } from '../../../../lib/serverApi';
import type { ResultRegistry } from '../../../../lib/api/results/results';
import type { Workout, WorkoutSet } from '../../../../shared/workouts/workout';
import {
    findCurriculumLevel,
    findPlanningSkill,
} from '../../../../workflows/swimming/curriculum/planning/lessonSkills';
import type { PrivateExportClass } from './buildPrivatePackage';

// Copy only fields the tablet uses. Spreading a server object, even inside
// a workout or activity, would silently include any new fields in the package.
function tabletSet({ repetitions, distance, activity, notes, timing }: WorkoutSet): WorkoutSet {
    return {
        repetitions,
        distance,
        activity,
        notes,
        ...(timing ? { timing: { kind: timing.kind, seconds: timing.seconds } } : {}),
    };
}

function tabletWorkout({ version, title, sections }: Workout): Workout {
    return {
        version,
        title,
        sections: {
            warmUp: sections.warmUp.map(tabletSet),
            mainSet: sections.mainSet.map(tabletSet),
            coolDown: sections.coolDown.map(tabletSet),
        },
    };
}

function tabletPlan(plan: LessonPlan, classLevel: string) {
    const level = findCurriculumLevel(classLevel) || findCurriculumLevel(plan.curriculum_level || '');
    const rows = plan.rows.map(row => {
        const skill = findPlanningSkill(level, row.skill);
        return {
            skill: row.skill,
            activity: row.activity,
            location: row.location,
            duration: row.duration,
            ...(row.equipment ? { equipment: row.equipment } : {}),
            ...(row.activities ? { activities: row.activities.map(({ kind, text }) => ({ kind, text })) } : {}),
            ...(row.workout ? { workout: tabletWorkout(row.workout) } : {}),
            ...(skill ? { skillId: skill.id } : {}),
        };
    });
    return { date: plan.week, curriculumLevel: level?.id || '', rows };
}

/** Read only the selected instructor's current classes and registered lesson dates. */
export async function loadPrivatePlans(
    sessionId: string,
    instructorId: string,
    classes: PrivateExportClass[],
    registry: ResultRegistry,
    signal?: AbortSignal,
) {
    if (registry.sessionId !== sessionId || !instructorId) {
        throw new Error('Check the selected session and instructor.');
    }
    const selected = classes
        .filter(cls => cls.instructorId === instructorId)
        .map(cls => {
            const matching = registry.courses.filter(
                c => c.classId === cls.id && c.instructorId === instructorId,
            );
            if (matching.length !== 1) {
                throw new Error(`Class ${cls.code} is not registered for this instructor.`);
            }
            return { cls, course: matching[0] };
        });

    const requests = selected.map(({ cls, course }) => ({ class_id: cls.id, weeks: course.lessonDates }));
    const { plans } = await fetchFreshLessonPlans(sessionId, requests, { instructorId, signal });
    const byDate = new Map(plans.map(plan => [`${plan.class_id}:${plan.week}`, plan]));

    // Responses may arrive out of order and some weeks have no saved plan.
    // Keep the tablet's lesson order and key each group by its tablet course ID.
    const byCourse = new Map<string, ReturnType<typeof tabletPlan>[]>();
    for (const { cls, course } of selected) {
        const lessons = [];
        for (const date of course.lessonDates) {
            const plan = byDate.get(`${cls.id}:${date}`);
            if (plan) lessons.push(tabletPlan(plan, cls.level));
        }
        byCourse.set(course.sourceId, lessons);
    }
    return byCourse;
}

import { curriculumLevels, planningSkillIds } from "../../../workflows/swimming/curriculum/planning/lessonSkills";
import catalog from "../../../workflows/swimming/curriculum/activities.json";

export const activityCategories = [
    "Songs",
    "Games",
    "Drills",
    "Workouts",
] as const;
export type ActivityCategory = typeof activityCategories[number];
export const drillSkills = [
    "Front crawl",
    "Back crawl",
    "Breaststroke",
    "Dry land",
] as const;
export type DrillSkill = typeof drillSkills[number];
export const workoutGroups = [
    "11 years & under",
    "11-14 years",
    "13-18 years",
    "Warm-ups",
    "Cool-downs",
] as const;
export type WorkoutGroup = typeof workoutGroups[number];
export function workoutPrefix(group: WorkoutGroup) {
    if (group === "Warm-ups") return "Warm-up ";
    if (group === "Cool-downs") return "Cool-down ";
    return `${group}: `;
}
export type LibraryActivity = {
    id: string;
    category: ActivityCategory;
    title: string;
    instructions: string;
    equipment?: string;
    suitability?: string;
    sourcePages: number[];
    skillIds: string[];
};

// Expand historical grouped links to the current individual assessment skills.
export const activities: LibraryActivity[] = catalog.map(activity => ({
    ...activity,
    skillIds: [...new Set(activity.skillIds.flatMap(planningSkillIds))],
})) as LibraryActivity[];
export const librarySkills = curriculumLevels.flatMap((level) =>
    level.skills.map((skill) => ({ ...skill, level: level.name }))
);

export function activityText(activity: LibraryActivity) {
    return [
        activity.title,
        activity.suitability && `Suitable for: ${activity.suitability}`,
        activity.equipment && `Equipment: ${activity.equipment}`,
        activity.instructions,
    ].filter(Boolean).join("\n\n");
}

export function filterActivities(
    query: string,
    category: ActivityCategory | "All",
    skillId?: string,
    drillSkill?: DrillSkill,
    workoutGroup?: WorkoutGroup,
) {
    const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return activities.filter((activity) => {
        const text = `${activity.title} ${activity.instructions} ${activity.equipment || ""
            } ${activity.suitability || ""}`.toLocaleLowerCase();
        return (category === "All" || activity.category === category) &&
            (!skillId || planningSkillIds(skillId).some(id => activity.skillIds.includes(id))) &&
            (!drillSkill || (activity.category === "Drills" &&
                activity.title.startsWith(`${drillSkill}:`))) &&
            (!workoutGroup || (activity.category === "Workouts" &&
                activity.title.startsWith(workoutPrefix(workoutGroup)))) &&
            terms.every((term) => text.includes(term));
    }).sort((a, b) => a.title.localeCompare(b.title));
}

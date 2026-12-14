import { type LessonRow } from "../../../../lib/serverApi";
import { defaultWorkoutText } from "../../../../workflows/swimming/curriculum/planning/lessonSkills";

export function rowsForSave(rows: LessonRow[]) {
    return rows.map((row) => {
        if (!row.activities) return row;
        const activities = row.activities.filter((activity) => activity.text.trim());
        return {
            ...row,
            activities: activities.length ? activities : undefined,
            activity: activities.map((activity) => activity.text).join("\n\n"),
        };
    }).filter((row) =>
        row.skill.trim() || row.activity.trim() || row.workout ||
        row.location !== "Lane" || row.duration !== 5 || (row.equipment?.length ?? 0) > 0
    );
}

export function planContent(rows: LessonRow[], curriculumLevel: string | null) {
    return JSON.stringify({ rows, curriculum_level: curriculumLevel }, (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
            : value
    );
}

export function withDefaultWorkout(row: LessonRow): LessonRow {
    if (row.workout || row.activity.trim() || row.activities?.some((entry) =>
        entry.text.trim()
    )) return row;
    const activity = defaultWorkoutText(row.skill);
    return activity ? { ...row, activity, activities: undefined } : row;
}

export function rowActivities(row: LessonRow) {
    return row.activities || (row.activity && !row.workout
        ? [{ kind: "custom" as const, text: row.activity }]
        : []);
}

import type { Student } from "../../../types/app";
import { sanitizeLevel } from "../Rosters/utils";

export type LevelCount = {
    level: string;
    count: number;
};

type InstructorSummary = {
    name: string;
    total: number;
    levels: LevelCount[];
};

type ReportCardSummary = {
    instructorSummaries: InstructorSummary[];
    lessonBlockTotals: LevelCount[];
    totalStudents: number;
};

function formatCanonicalLevel(level: string) {
    const sanitized = sanitizeLevel(level);

    if (/^LittleSplash\d+$/i.test(sanitized)) {
        return sanitized.replace(/^LittleSplash(\d+)$/i, "Little Splash $1");
    }
    if (/^ParentandTot\d+$/i.test(sanitized)) {
        return sanitized.replace(/^ParentandTot(\d+)$/i, "Parent and Tot $1");
    }
    if (/^TeenAdult\d+$/i.test(sanitized)) {
        return sanitized.replace(/^TeenAdult(\d+)$/i, "Teen/Adult $1");
    }
    if (/^Splash\d+[A-Z]?$/i.test(sanitized)) {
        return sanitized.replace(
            /^Splash(\d+)([A-Z]?)$/i,
            (_match: string, num: string, suffix: string) =>
                `Splash ${num}${suffix ? suffix.toUpperCase() : ""}`,
        );
    }
    if (/^SplashPrivate$/i.test(sanitized)) {
        return "Private Lesson";
    }
    if (/^SplashFitness$/i.test(sanitized)) {
        return "Splash Fitness";
    }

    return level.trim().replace(/\s+/g, " ") || "Unknown";
}

export function normalizeLevel(student: Partial<Pick<Student, "level" | "service_name">>) {
    const value = (student.level || student.service_name || "").trim();
    return value ? formatCanonicalLevel(value) : "Unknown";
}

export function normalizeInstructorName(value: string | null | undefined) {
    const normalized = (value ?? "").trim();
    return normalized || "Unassigned";
}

export function buildStudentReportCardSummary<T extends Pick<Student, "waitlist"> & Partial<Student>>(
    students: T[],
    instructorKey: (student: T) => string = student => normalizeInstructorName(student.instructor),
): ReportCardSummary {
    const instructorMap = new Map<string, Map<string, LevelCount>>();
    const totalMap = new Map<string, LevelCount>();
    let totalStudents = 0;

    // Waitlisted swimmers are not in a class and get no report card.
    students.filter((student) => !student.waitlist).forEach((student) => {
        const instructor = instructorKey(student);
        const level = normalizeLevel(student);

        const instructorLevels = instructorMap.get(instructor) ??
            new Map<string, LevelCount>();
        const instructorLevelCount = instructorLevels.get(level) ??
            { level, count: 0 };
        instructorLevelCount.count += 1;
        instructorLevels.set(level, instructorLevelCount);
        instructorMap.set(instructor, instructorLevels);

        const totalLevelCount = totalMap.get(level) ?? { level, count: 0 };
        totalLevelCount.count += 1;
        totalMap.set(level, totalLevelCount);

        totalStudents += 1;
    });

    const collator = new Intl.Collator("en", { sensitivity: "base" });
    const instructorSummaries: InstructorSummary[] = Array.from(
        instructorMap.entries(),
    )
        .map(([name, levels]) => {
            const levelCounts = Array.from(levels.values()).sort((a, b) =>
                collator.compare(a.level, b.level)
            );
            return {
                name,
                total: levelCounts.reduce((sum, level) => sum + level.count, 0),
                levels: levelCounts,
            };
        })
        .sort((a, b) => collator.compare(a.name, b.name));

    const lessonBlockTotals = Array.from(totalMap.values()).sort((a, b) =>
        collator.compare(a.level, b.level)
    );

    return {
        instructorSummaries,
        lessonBlockTotals,
        totalStudents,
    };
}

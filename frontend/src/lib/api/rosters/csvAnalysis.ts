import type { ClassRoster, CsvSessionCandidate, ExtractedClass, ExtractedSession, RosterStudent } from "../../../types/app";
import type { PlannerDataset } from "../../../types/planner";

type AnalyzeCsvApiRosterStudent = {
    name: string;
    phone: string;
    age?: string;
    instructor: string;
    level: string;
    waitlist?: boolean;
};
type AnalyzeCsvApiRoster = {
    sessionKey?: string;
    code?: string;
    courseCode?: string;
    serviceName: string;
    location: string;
    time: string;
    instructor: string;
    studentCount?: number;
    waitlistCount?: number;
    students?: AnalyzeCsvApiRosterStudent[];
    Students?: AnalyzeCsvApiRosterStudent[];
};
type AnalyzeCsvApiCandidate = {
    candidateKey: string;
    extractedSessionKeys: string[];
    rawLocations: string[];
    dayOfWeek: string;
    sessionSeason: string;
    sessionYear: number;
    startDate: string;
    endDate: string;
    location: string;
    sessionStartTime24: string;
    sessionEndTime24: string;
    classCount: number;
    studentCount: number;
    waitlistCount: number;
    courseCodes: string[];
    matchedSession: CsvSessionCandidate["matchedSession"];
};
type AnalyzeCsvApiResponse = {
    success: boolean;
    meta?: {
        warnings?: string[];
    };
    rosters: AnalyzeCsvApiRoster[];
    totalStudents: number;
    extracted: {
        totalSessions: number;
        totalClasses: number;
        sessions: ExtractedSession[];
        classesBySession: Record<string, ExtractedClass[]>;
    };
    candidates: AnalyzeCsvApiCandidate[];
    rostersByCandidateKey: Record<string, AnalyzeCsvApiRoster[]>;
};
function hydrateAnalyzeRosterStudent(
    student: AnalyzeCsvApiRosterStudent,
): RosterStudent {
    return {
        name: student.name,
        phone: student.phone,
        age: student.age,
        instructor: student.instructor ?? "",
        level: student.level ?? "",
        waitlist: Boolean(student.waitlist),
    };
}
function hydrateAnalyzeRoster(
    roster: AnalyzeCsvApiRoster,
    sessionsByKey: Map<string, ExtractedSession>,
): ClassRoster {
    const session = roster.sessionKey
        ? sessionsByKey.get(roster.sessionKey)
        : undefined;
    const day = session?.dayOfWeek ?? "";
    const students = roster.students ?? roster.Students ?? [];
    return {
        sessionKey: roster.sessionKey,
        code: roster.code ?? roster.courseCode ?? "",
        serviceName: roster.serviceName,
        day,
        time: roster.time,
        location: roster.location,
        schedule: day,
        instructor: roster.instructor ?? "",
        studentCount: roster.studentCount ?? students.length,
        waitlistCount: roster.waitlistCount ??
            students.filter((student) => Boolean(student.waitlist)).length,
        students: students.map(hydrateAnalyzeRosterStudent),
    };
}
function mapAnalyzeCandidate(
    candidate: AnalyzeCsvApiCandidate,
): CsvSessionCandidate {
    return {
        sessionKey: candidate.candidateKey,
        sourceSessionKeys: candidate.extractedSessionKeys ?? [],
        rawLocations: candidate.rawLocations ?? [],
        dayOfWeek: candidate.dayOfWeek,
        sessionSeason: candidate.sessionSeason,
        sessionYear: candidate.sessionYear,
        startDate: candidate.startDate,
        endDate: candidate.endDate,
        location: candidate.location,
        sessionStartTime24: candidate.sessionStartTime24,
        sessionEndTime24: candidate.sessionEndTime24,
        classCount: candidate.classCount,
        studentCount: candidate.studentCount,
        waitlistCount: candidate.waitlistCount,
        courseCodes: candidate.courseCodes ?? [],
        matchedSession: candidate.matchedSession,
    };
}
export async function fetchCsvAnalyze(
    file: File,
    scope?: {
        teamId?: string;
        termSeason?: string;
        termYear?: number;
        day?: string;
    },
    signal?: AbortSignal,
) {
    const formData = new FormData();
    formData.append("csv_file", file);
    if (scope?.teamId) {
        formData.append("teamId", scope.teamId);
    }
    if (scope?.termSeason) {
        formData.append("termSeason", scope.termSeason);
    }
    if (scope?.termYear) {
        formData.append("termYear", String(scope.termYear));
    }
    if (scope?.day) {
        formData.append("day", scope.day);
    }

    const response = await fetch("/api/analyzeCSV", {
        method: "POST",
        credentials: "include",
        body: formData,
        ...(signal ? { signal } : {}),
    });

    if (!response.ok) {
        const message = await response.text();
        throw new Error(message || "Failed to analyze CSV");
    }

    const payload = (await response.json()) as AnalyzeCsvApiResponse;
    const extracted = payload.extracted ?? {
        totalSessions: 0,
        totalClasses: 0,
        sessions: [],
        classesBySession: {},
    };
    const sessionsByKey = new Map(
        (extracted.sessions ?? []).map((
            session,
        ) => [session.sessionKey, session]),
    );

    return {
        success: Boolean(payload.success),
        warnings: payload.meta?.warnings ?? [],
        rosters: (payload.rosters ?? []).map((roster) =>
            hydrateAnalyzeRoster(roster, sessionsByKey)
        ),
        totalStudents: payload.totalStudents ?? 0,
        extracted,
        candidates: (payload.candidates ?? []).map(mapAnalyzeCandidate),
        rostersByCandidateKey: Object.fromEntries(
            Object.entries(payload.rostersByCandidateKey ?? {}).map((
                [candidateKey, rosters],
            ) => [
                candidateKey,
                (rosters ?? []).map((roster) =>
                    hydrateAnalyzeRoster(roster, sessionsByKey)
                ),
            ]),
        ) as Record<string, ClassRoster[]>,
    };
}
export type SessionPlannerAnalyzeResponse = {
    success: boolean;
    dataset: PlannerDataset;
    meta: {
        activitySummaryRows: number;
        rosterRows: number;
        matchedClassCount: number;
        activityOnlyClassCount: number;
        rosterOnlyClassCount: number;
        classCount: number;
        participantCount: number;
        warnings: string[];
    };
};
export async function fetchSessionPlannerAnalyze(
    activitySummaryFile: File,
    rosterFile: File,
    signal?: AbortSignal,
) {
    const formData = new FormData();
    formData.append("activity_summary_file", activitySummaryFile);
    formData.append("roster_file", rosterFile);

    const response = await fetch("/api/session-planner/analyze", {
        method: "POST",
        credentials: "include",
        body: formData,
        ...(signal ? { signal } : {}),
    });

    if (!response.ok) {
        const message = await response.text();
        throw new Error(message || "Failed to analyze session planner CSVs");
    }

    return (await response.json()) as SessionPlannerAnalyzeResponse;
}

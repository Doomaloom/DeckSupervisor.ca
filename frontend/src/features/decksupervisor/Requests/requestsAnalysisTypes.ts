import type { ClassRoster } from "../../../types/app";

export type RequestCsvRow = {
    rowNumber: number;
    firstName: string;
    lastName: string;
    fullName: string;
    normalizedName: string;
    requestedInstructor: string;
    requestedDays: string[];
    originalDayValue: string;
};

export type RequestMatch = {
    request: RequestCsvRow;
    requestedDay: string;
    classRoster: ClassRoster;
};

export type UnmatchedRequest = {
    request: RequestCsvRow;
    requestedDay: string;
    reason: string;
};

type InstructorRequestCount = {
    instructor: string;
    count: number;
};

type ClassRequestSummary = {
    eventId: string;
    serviceName: string;
    time: string;
    location: string;
    schedule: string;
    matchedRequestCount: number;
    uniqueStudentCount: number;
    instructorCounts: InstructorRequestCount[];
};

type DayRequestSummary = {
    day: string;
    classes: ClassRequestSummary[];
};

export type RequestsAnalysisResult = {
    matches: RequestMatch[];
    totalRequests: number;
    totalDayEntries: number;
    matchedDayEntries: number;
    unmatchedDayEntries: number;
    matchedStudentCount: number;
    days: DayRequestSummary[];
    unmatched: UnmatchedRequest[];
};

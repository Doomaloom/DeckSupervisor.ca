import type { ClassRoster } from "../../../types/app";
import type { parseRequestsCsv } from "./requestsAnalysis";

export type LoadedRequestsFile = {
    file: File;
    rows: ReturnType<typeof parseRequestsCsv>;
};

export type LoadedRosterFile = {
    file: File;
    classes: ClassRoster[];
    defaultTerm: string;
    classTerms: Record<string, string>;
};

export type AssignmentDraft = {
    id: string;
    updatedAt: string;
    eventId: string;
    term: string;
    location: string;
    instructor: string;
};

export const emptyAssignmentDraft: AssignmentDraft = {
    id: "",
    updatedAt: "",
    eventId: "",
    term: "",
    location: "",
    instructor: "",
};

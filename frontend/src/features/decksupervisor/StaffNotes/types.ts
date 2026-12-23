export type NoteTabKey = "general" | "recognition" | "feedback" | "coaching";
type ReportTabKey = "report";
export type TabKey = NoteTabKey | "todo" | ReportTabKey;

export type NoteItem = {
    id: string;
    createdAt: string;
    text: string;
    employeeName?: string;
};

export type TodoItem = {
    id: string;
    createdAt: string;
    text: string;
    done: boolean;
};

export type InstructorTextEntry = {
    instructor: string;
    text: string;
};

type InstructorCoverEntry = {
    instructor: string;
    coveredBy: string;
    details: string;
};

type ChallengingTimeEntry = {
    time: string;
    lessons: string;
    description: string;
};

type NewClassLayoutEntry = {
    level: string;
    description: string;
};

export type SafetyConcernType =
    | "supervision"
    | "guarding"
    | "location"
    | "equipment"
    | "process";

type SafetyConcernEntry = {
    concernType: SafetyConcernType;
    description: string;
};

type DeckSetupEntry = {
    item: string;
    description: string;
};

export type ParentFeedbackType =
    | "complaint"
    | "question"
    | "comment"
    | "praise";

type ParentFeedbackEntry = {
    feedbackType: ParentFeedbackType;
    description: string;
};

type AdminWorkEntry = {
    work: string;
    description: string;
};

type InitiativeEntry = {
    title: string;
    brief: string;
};

export type SessionReportData = {
    staff: {
        performance: InstructorTextEntry[];
        strengthWeakness: InstructorTextEntry[];
        successionPlans: InstructorTextEntry[];
        instructorCovers: InstructorCoverEntry[];
    };
    lessonStructure: {
        challengingTimes: ChallengingTimeEntry[];
        newClassLayouts: NewClassLayoutEntry[];
    };
    safetyFacility: {
        safetyConcerns: SafetyConcernEntry[];
        maintenanceIssues: DeckSetupEntry[];
        poolDeckWorksWell: DeckSetupEntry[];
        poolDeckImprovements: DeckSetupEntry[];
    };
    parentCustomerFeedback: ParentFeedbackEntry[];
    projectsInitiatives: {
        adminWork: AdminWorkEntry[];
        initiatives: InitiativeEntry[];
    };
};

export type ReportItem = {
    id: string;
    createdAt: string;
    updatedAt: string;
    title: string;
    reportData: SessionReportData;
    authorName?: string;
    sessionContext?: string;
};

export type TabConfig = {
    key: TabKey;
    label: string;
    showEmployee?: boolean;
};

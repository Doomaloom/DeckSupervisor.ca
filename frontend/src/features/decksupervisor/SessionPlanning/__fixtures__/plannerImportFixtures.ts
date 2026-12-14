// Synthetic fixtures shaped like the Go import endpoint's JSON (backend/internal/services/plannerimport,
// TestAnalyzeReconcilesExactSchemas). All names, phones and emails are fake.
import type { PlannerDataset } from "../../../../types/planner";

export const CLASS_SPLASH_1 = "00450001|Mo|04:00 pm - 04:30 pm|test pool|spring|2026";
export const CLASS_SPLASH_2 = "00450002|Mo|04:30 pm - 05:00 pm|test pool|spring|2026";
export const CLASS_PRIVATE = "00450003|Tu|05:00 pm - 05:30 pm|test pool|spring|2026";
export const PARTICIPANT_ONE = `${CLASS_SPLASH_1}::one student::555-0101`;
export const PARTICIPANT_TWO = `${CLASS_PRIVATE}::student two::555-0102`;

const blankRecord = {
    notes: "",
    offeredAlternativeClassKey: "",
    acceptedAlternativeClassKey: "",
    completedAt: "",
    emailSentAt: "",
    withdrawRefundAt: "",
    refundReceiptSentAt: "",
    reRegisteredAt: "",
    registrationConfirmationSentAt: "",
};

const blankClassState = {
    laneIndex: 0,
    planningStatus: "active",
    plannedMoveType: "",
    plannedMoveTime: "",
    plannedMoveTargetClassKey: "",
    barcodeCancelledAt: "",
};

export const importedDataset = {
    sourceFileName: "activity.csv, roster.csv",
    importedAt: "2026-12-14T03:21:44Z",
    sessions: [
        {
            sessionKey: "Mo|spring|2026|test pool",
            dayOfWeek: "Mo",
            sessionSeason: "Spring",
            sessionYear: 2026,
            facility: "Test Pool",
            classKeys: [CLASS_SPLASH_1, CLASS_SPLASH_2],
        },
        {
            sessionKey: "Tu|spring|2026|test pool",
            dayOfWeek: "Tu",
            sessionSeason: "Spring",
            sessionYear: 2026,
            facility: "Test Pool",
            classKeys: [CLASS_PRIVATE],
        },
    ],
    classes: [
        {
            classKey: CLASS_SPLASH_1, eventId: "00450001", sessionKey: "Mo|spring|2026|test pool",
            serviceName: "Splash 1", dayOfWeek: "Mo", eventTime: "04:00 PM - 04:30 PM", facility: "Test Pool",
            sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 3, maximumCapacity: 6,
            bookedCount: 1, waitlistCount: 0, participantIds: [PARTICIPANT_ONE], waitingParticipantIds: [],
            ...blankClassState,
        },
        {
            classKey: CLASS_SPLASH_2, eventId: "00450002", sessionKey: "Mo|spring|2026|test pool",
            serviceName: "Splash 2", dayOfWeek: "Mo", eventTime: "04:30 PM - 05:00 PM", facility: "Test Pool",
            sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 3, maximumCapacity: 6,
            bookedCount: 0, waitlistCount: 0, participantIds: [], waitingParticipantIds: [],
            ...blankClassState,
        },
        {
            classKey: CLASS_PRIVATE, eventId: "00450003", sessionKey: "Tu|spring|2026|test pool",
            serviceName: "Private Lesson", dayOfWeek: "Tu", eventTime: "05:00 PM - 05:30 PM", facility: "Test Pool",
            sessionSeason: "Spring", sessionYear: 2026, minimumCapacity: 1, maximumCapacity: 1,
            bookedCount: 1, waitlistCount: 0, participantIds: [PARTICIPANT_TWO], waitingParticipantIds: [],
            ...blankClassState,
        },
    ],
    participants: [
        {
            id: PARTICIPANT_ONE, classKey: CLASS_SPLASH_1, eventId: "00450001", serviceName: "Splash 1",
            name: "One Student", phone: "555-0101", email: "student@example.test", age: "7", attendeeStatus: "booked",
        },
        {
            id: PARTICIPANT_TWO, classKey: CLASS_PRIVATE, eventId: "00450003", serviceName: "Private Lesson",
            name: "Student Two", phone: "555-0102", email: "student2@example.test", age: "8", attendeeStatus: "booked",
        },
    ],
    callRecords: {
        [PARTICIPANT_ONE]: { participantId: PARTICIPANT_ONE, classKey: CLASS_SPLASH_1, status: "not_started", ...blankRecord },
        [PARTICIPANT_TWO]: { participantId: PARTICIPANT_TWO, classKey: CLASS_PRIVATE, status: "not_started", ...blankRecord },
    },
} as PlannerDataset;

// Backend response for: 2 activity rows (Splash 1 with a roster row, Splash 2 empty) + 2 roster rows
// (Splash 1, and Private Lesson which is not in the activity summary).
export const importResponse = {
    success: true,
    dataset: importedDataset,
    meta: {
        activitySummaryRows: 2,
        rosterRows: 2,
        matchedClassCount: 1,
        activityOnlyClassCount: 1,
        rosterOnlyClassCount: 1,
        classCount: 3,
        participantCount: 2,
        warnings: [
            "1 activity-summary classes have no roster participants.",
            "1 roster classes were not present in the activity summary and were included from the roster.",
        ],
    },
};

// Shape of a response whose classes are all empty (no participants): the activity-only warning and zero participant count.
export const emptyClassesResponse = {
    success: true,
    dataset: {
        ...importedDataset,
        sourceFileName: "activity.csv, roster.csv",
        sessions: [importedDataset.sessions[0]],
        classes: [importedDataset.classes[1]],
        participants: [],
        callRecords: {},
    },
    meta: {
        activitySummaryRows: 1,
        rosterRows: 0,
        matchedClassCount: 0,
        activityOnlyClassCount: 1,
        rosterOnlyClassCount: 0,
        classCount: 1,
        participantCount: 0,
        warnings: ["1 activity-summary classes have no roster participants."],
    },
};

// Verbatim error bodies from backend handlers/session_planner_csv.go and plannerimport/service.go.
export const BACKEND_BAD_HEADER_BODY =
    'Failed to analyze session planner CSVs: the activity summary CSV column 1 is "Group Name"; expected exactly "GroupName"\n';
export const BACKEND_MISSING_ROSTER_BODY = "No roster file uploaded\n";
export const BACKEND_MISSING_ACTIVITY_BODY = "No activity summary file uploaded\n";

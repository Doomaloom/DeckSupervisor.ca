export type PlannerParticipantStatus = "booked" | "waiting";

export type PlannerClassStatus =
    | "active"
    | "pending_cancellation"
    | "cancelled"
    | "planned_move";

export type PlannerClassMoveType = "" | "new_time" | "target_class";

export type PlannerCallStatus =
    | "not_started"
    | "called"
    | "voicemail"
    | "reached"
    | "declined_alternatives"
    | "accepted_alternative";

export type PlannerParticipant = {
    id: string;
    classKey: string;
    eventId: string;
    serviceName: string;
    name: string;
    phone: string;
    email: string;
    age: string;
    attendeeStatus: PlannerParticipantStatus;
};

export type PlannerSession = {
    sessionKey: string;
    dayOfWeek: string;
    sessionSeason: string;
    sessionYear: number;
    facility: string;
    classKeys: string[];
};

export type PlannerClass = {
    classKey: string;
    eventId: string;
    sessionKey: string;
    serviceName: string;
    dayOfWeek: string;
    eventTime: string;
    facility: string;
    sessionSeason: string;
    sessionYear: number;
    minimumCapacity: number;
    maximumCapacity: number;
    bookedCount: number;
    waitlistCount: number;
    participantIds: string[];
    waitingParticipantIds: string[];
    laneIndex: number;
    planningStatus: PlannerClassStatus;
    plannedMoveType: PlannerClassMoveType;
    plannedMoveTime: string;
    plannedMoveTargetClassKey: string;
    barcodeCancelledAt: string;
};

export type PlannerParticipantCallRecord = {
    participantId: string;
    classKey: string;
    status: PlannerCallStatus;
    notes: string;
    offeredAlternativeClassKey: string;
    acceptedAlternativeClassKey: string;
    completedAt: string;
    emailSentAt: string;
    withdrawRefundAt: string;
    refundReceiptSentAt: string;
    reRegisteredAt: string;
    registrationConfirmationSentAt: string;
};

export type PlannerDataset = {
    sourceFileName: string;
    importedAt: string;
    sessions: PlannerSession[];
    classes: PlannerClass[];
    participants: PlannerParticipant[];
    callRecords: Record<string, PlannerParticipantCallRecord>;
};

export type PlannerShareParticipant = {
    id: string;
    displayName: string;
    isHost: boolean;
    isGuest?: boolean;
    joinedAt?: string;
    lastSeenAt?: string;
};

export type PlannerShareSession = {
    code: string;
    shareUrl: string;
    hostParticipantId: string;
    locationOverrides: Record<string, string>;
    callbackPhoneNumber: string;
    ccEmail: string;
    expiresAt: string;
    participants: PlannerShareParticipant[];
    dataset: PlannerDataset;
    version: number;
};

export type PlannerShareJoinResponse = {
    participantId: string;
    session: PlannerShareSession;
};

export type PlannerCallRecordUpdate = {
    status?: PlannerCallStatus;
    notes?: string;
    offeredAlternativeClassKey?: string;
    acceptedAlternativeClassKey?: string;
    completedAt?: string;
    emailSentAt?: string;
    withdrawRefundAt?: string;
    refundReceiptSentAt?: string;
    reRegisteredAt?: string;
    registrationConfirmationSentAt?: string;
};

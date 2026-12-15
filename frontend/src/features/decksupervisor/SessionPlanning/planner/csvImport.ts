import { parseCsvText } from "../../../../shared/csv/csvUtils";
import type {
    PlannerClass,
    PlannerDataset,
    PlannerParticipant,
    PlannerParticipantCallRecord,
    PlannerSession,
} from "../../../../types/planner";

const ACTIVITY_SUMMARY_HEADERS = [
    "GroupName",
    "SessionsGroupFooter",
    "TotalHoursGroupFooter",
    "MinGroupFooter",
    "MaxGroupFooter",
    "RegResidentGroupFooter",
    "RegNonResidentGroupFooter",
    "RegOnlineGroupFooter",
    "RegAdminGroupFooter",
    "RegGroupFooter",
    "AttGroupFooter",
    "PcTotalGroupFooter",
    "WaitGroupFooter",
    "WDOnlineGroupFooter",
    "WDAdminGroupFooter",
    "WDGroupFooter",
    "ResidentFeeGroupFooter",
    "NonResidentFeeGroupFooter",
    "FeeGroupFooter",
    "ResidentExtraGroupFooter",
    "NonResidentExtraGroupFooter",
    "ExtraGroupFooter",
    "ResidentTotalGroupFooter",
    "NonResidentTotalGroupFooter",
    "TotalGroupFooter",
    "ActivityName",
    "ID",
    "Status",
    "MainFacility",
    "Starts",
    "Ends",
    "Instructor",
    "MinimumAge",
    "MaximumAge",
    "Day",
    "Sessions",
    "TotalHours",
    "Min",
    "Max",
    "Resident",
    "NonResident",
    "RegOnline",
    "RegAdmin",
    "RegTotal",
    "PercentageFilled",
    "Attended",
    "PendingConfirmationTotal",
    "Waitlist",
    "WithdrawOnline",
    "WithdrawAdmin",
    "WithdrawTotal",
    "ResidentFee",
    "NonResidentFee",
    "Fee",
    "ResidentExtra",
    "NonResidentExtra",
    "Extra",
    "ResidentTotal",
    "NonResidentTotal",
    "Total",
] as const;

const ROSTER_HEADERS = [
    "ServiceName",
    "MinimumCapacity",
    "MaximumCapacity",
    "Booked",
    "DayOfTheWeek",
    "EventName",
    "EventTime",
    "EventID",
    "EventSchedule",
    "Facility",
    "Staff",
    "CalendarName",
    "Supervisor",
    "EventStatus",
    "textBox4",
    "textBox12",
    "Alert",
    "ServiceRowNumber",
    "AttendeeName",
    "AttendeeStatus",
    "AttendeePhone",
    "Age",
    "E-mail",
    "MedicalCondition",
    "ExtraFee",
] as const;

export type LocalPlannerAnalyzeResult = {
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

type ParsedDateParts = {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
};

type ImportClass = {
    plannerClass: PlannerClass;
    startDate: string;
    endDate: string;
    source: "activity_summary" | "roster";
};

function generateOpaqueParticipantId(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `sw_${crypto.randomUUID().replace(/-/g, "")}`;
    }
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        return (
            "sw_" +
            Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
        );
    }
    const rand = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
    const ts = Date.now().toString(16);
    return `sw_${ts}${rand}`;
}

function isBlankRow(row: string[]): boolean {
    return row.every((cell) => cell.trim() === "");
}

function readExactCsvRows(
    text: string,
    label: string,
    expectedHeaders: readonly string[],
): string[][] {
    const parsed = parseCsvText(text);
    if (parsed.length === 0) {
        throw new Error(`the ${label} CSV is empty`);
    }
    const header = [...parsed[0]];
    if (header.length > 0) {
        header[0] = header[0].replace(/^\uFEFF/, "");
    }
    if (header.length !== expectedHeaders.length) {
        throw new Error(
            `the ${label} CSV header has ${header.length} columns; expected exactly ${expectedHeaders.length}`,
        );
    }
    for (let index = 0; index < expectedHeaders.length; index += 1) {
        if (header[index] !== expectedHeaders[index]) {
            throw new Error(
                `the ${label} CSV column ${index + 1} is "${header[index]}"; expected exactly "${expectedHeaders[index]}"`,
            );
        }
    }

    const dataRows: string[][] = [];
    for (let index = 1; index < parsed.length; index += 1) {
        const row = parsed[index];
        if (isBlankRow(row)) continue;
        if (row.length !== expectedHeaders.length) {
            throw new Error(
                `the ${label} CSV row ${index + 1} has ${row.length} columns; expected exactly ${expectedHeaders.length}`,
            );
        }
        dataRows.push(row);
    }
    if (dataRows.length === 0) {
        throw new Error(`the ${label} CSV does not contain any data rows`);
    }
    return dataRows;
}

function indexRow(headers: readonly string[], row: string[]): Record<string, string> {
    const values: Record<string, string> = {};
    for (let index = 0; index < headers.length; index += 1) {
        values[headers[index]] = row[index] ?? "";
    }
    return values;
}

function parseNonNegativeInt(value: string, field: string): number {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
        throw new Error(`${field} must be a non-negative integer; got "${value}"`);
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`${field} must be a non-negative integer; got "${value}"`);
    }
    return parsed;
}

function parseActivityDateTime(value: string): ParsedDateParts | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(
        value.trim(),
    );
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    let hour = Number(match[4]);
    const minute = Number(match[5]);
    const ampm = match[6].toUpperCase();
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 1 || hour > 12 || minute > 59) {
        return null;
    }
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    return { year, month, day, hour, minute };
}

function parseClock(value: string): { hour: number; minute: number } | null {
    const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(value.trim());
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const ampm = match[3].toUpperCase();
    if (hour < 1 || hour > 12 || minute > 59) return null;
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    return { hour, minute };
}

function formatClock(hour: number, minute: number): string {
    const ampm = hour >= 12 ? "PM" : "AM";
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${String(h12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${ampm}`;
}

function parseEventTime(
    value: string,
): { start: { hour: number; minute: number }; end: { hour: number; minute: number } } {
    const parts = value.trim().split(" - ");
    if (parts.length !== 2) {
        throw new Error(`invalid EventTime value "${value}"`);
    }
    const start = parseClock(parts[0]);
    const end = parseClock(parts[1]);
    if (!start || !end) {
        throw new Error(`invalid EventTime value "${value}"`);
    }
    return { start, end };
}

function parseDateOnly(value: string): { year: number; month: number; day: number; iso: string } | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return { year, month, day, iso: `${match[1]}-${match[2]}-${match[3]}` };
}

function parseEventSchedule(value: string): {
    start: { year: number; month: number; day: number; iso: string };
    end: { year: number; month: number; day: number; iso: string };
} {
    const parts = value.trim().split(" to ");
    if (parts.length !== 2 || !parts[0].startsWith("From ")) {
        throw new Error(`invalid EventSchedule value "${value}"`);
    }
    const start = parseDateOnly(parts[0].slice("From ".length));
    const end = parseDateOnly(parts[1]);
    if (!start || !end) {
        throw new Error(`invalid EventSchedule value "${value}"`);
    }
    return { start, end };
}

function seasonAndYear(month: number, year: number): { season: string; year: number } {
    if (month === 1 || month === 2) return { season: "Winter", year };
    if (month >= 3 && month <= 5) return { season: "Spring", year };
    if (month >= 6 && month <= 8) return { season: "Summer", year };
    return { season: "Fall", year };
}

function canonicalSummaryFacility(value: string): string {
    const trimmed = value.trim();
    const sep = trimmed.indexOf(" - ");
    return (sep >= 0 ? trimmed.slice(0, sep) : trimmed).trim();
}

export function normalizePlannerFacilityKey(value: string): string {
    return canonicalSummaryFacility(value)
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/\(.*?\)/g, " ")
        .replace(/\b(recreation|centre|center)\b/g, " ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");
}

function buildSessionKey(day: string, season: string, year: number, facility: string): string {
    return [
        day.trim(),
        season.trim().toLowerCase(),
        String(year),
        normalizePlannerFacilityKey(facility),
    ].join("|");
}

function buildClassKey(
    eventId: string,
    day: string,
    eventTime: string,
    facility: string,
    season: string,
    year: number,
): string {
    return [
        eventId.trim(),
        day.trim(),
        eventTime.trim().toLowerCase(),
        normalizePlannerFacilityKey(facility),
        season.trim().toLowerCase(),
        String(year),
    ].join("|");
}

function normalizeParticipantName(value: string): string {
    const collapsed = value.trim().replace(/\s+/g, " ");
    const commaIdx = collapsed.indexOf(",");
    if (commaIdx < 0) return collapsed;
    const last = collapsed.slice(0, commaIdx).trim();
    const first = collapsed.slice(commaIdx + 1).trim();
    return `${first} ${last}`.trim();
}

function formatDateIso(parts: { year: number; month: number; day: number }): string {
    return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function newPlannerClass(
    eventId: string,
    serviceName: string,
    day: string,
    eventTime: string,
    facility: string,
    season: string,
    year: number,
    minimumCapacity: number,
    maximumCapacity: number,
    bookedCount: number,
    waitlistCount: number,
): PlannerClass {
    return {
        classKey: buildClassKey(eventId, day, eventTime, facility, season, year),
        eventId,
        sessionKey: buildSessionKey(day, season, year, facility),
        serviceName,
        dayOfWeek: day,
        eventTime,
        facility,
        sessionSeason: season,
        sessionYear: year,
        minimumCapacity,
        maximumCapacity,
        bookedCount,
        waitlistCount,
        participantIds: [],
        waitingParticipantIds: [],
        laneIndex: 0,
        planningStatus: "active",
        plannedMoveType: "",
        plannedMoveTime: "",
        plannedMoveTargetClassKey: "",
        barcodeCancelledAt: "",
    };
}

function parseActivityClass(row: string[]): ImportClass {
    const values = indexRow(ACTIVITY_SUMMARY_HEADERS, row);
    const eventId = values.ID.trim();
    const serviceName = values.GroupName.trim();
    const day = values.Day.trim();
    const facility = canonicalSummaryFacility(values.MainFacility);
    if (!eventId || !serviceName || !day || !facility) {
        throw new Error("ID, GroupName, Day, and MainFacility are required");
    }
    const start = parseActivityDateTime(values.Starts);
    if (!start) {
        throw new Error(`invalid Starts value "${values.Starts}"`);
    }
    const end = parseActivityDateTime(values.Ends);
    if (!end) {
        throw new Error(`invalid Ends value "${values.Ends}"`);
    }
    const minimum = parseNonNegativeInt(values.Min, "Min");
    const maximum = parseNonNegativeInt(values.Max, "Max");
    const booked = parseNonNegativeInt(values.RegTotal, "RegTotal");
    const waitlist = parseNonNegativeInt(values.Waitlist, "Waitlist");

    const { season, year } = seasonAndYear(start.month, start.year);
    const eventTime = `${formatClock(start.hour, start.minute)} - ${formatClock(end.hour, end.minute)}`;
    return {
        plannerClass: newPlannerClass(
            eventId,
            serviceName,
            day,
            eventTime,
            facility,
            season,
            year,
            minimum,
            maximum,
            booked,
            waitlist,
        ),
        startDate: formatDateIso(start),
        endDate: formatDateIso(end),
        source: "activity_summary",
    };
}

function parseRosterRow(row: string[]): {
    importedClass: ImportClass;
    participant: Omit<PlannerParticipant, "id" | "classKey" | "serviceName">;
} {
    const values = indexRow(ROSTER_HEADERS, row);
    const eventId = values.EventID.trim();
    const serviceName = values.ServiceName.trim();
    const day = values.DayOfTheWeek.trim();
    const eventTime = values.EventTime.trim();
    const facility = values.Facility.trim();
    if (!eventId || !serviceName || !day || !eventTime || !facility) {
        throw new Error(
            "EventID, ServiceName, DayOfTheWeek, EventTime, and Facility are required",
        );
    }
    const { start, end } = parseEventTime(eventTime);
    const schedule = parseEventSchedule(values.EventSchedule);
    const minimum = parseNonNegativeInt(values.MinimumCapacity, "MinimumCapacity");
    const maximum = parseNonNegativeInt(values.MaximumCapacity, "MaximumCapacity");
    const booked = parseNonNegativeInt(values.Booked, "Booked");
    const { season, year } = seasonAndYear(schedule.start.month, schedule.start.year);
    const canonicalTime = `${formatClock(start.hour, start.minute)} - ${formatClock(end.hour, end.minute)}`;

    const name = normalizeParticipantName(values.AttendeeName);
    if (!name) {
        throw new Error("AttendeeName is required");
    }
    const statusRaw = values.AttendeeStatus.trim();
    let attendeeStatus: "booked" | "waiting";
    if (statusRaw === "Booked") {
        attendeeStatus = "booked";
    } else if (statusRaw === "Waiting") {
        attendeeStatus = "waiting";
    } else {
        throw new Error(`unsupported AttendeeStatus "${statusRaw}"`);
    }

    return {
        importedClass: {
            plannerClass: newPlannerClass(
                eventId,
                serviceName,
                day,
                canonicalTime,
                facility,
                season,
                year,
                minimum,
                maximum,
                booked,
                0,
            ),
            startDate: schedule.start.iso,
            endDate: schedule.end.iso,
            source: "roster",
        },
        participant: {
            eventId,
            name,
            phone: values.AttendeePhone.trim(),
            email: values["E-mail"].trim(),
            age: values.Age.trim(),
            attendeeStatus,
        },
    };
}

function validateMatchingClass(activity: ImportClass, roster: ImportClass) {
    const checks: Array<[string, string, string]> = [
        ["service name", activity.plannerClass.serviceName, roster.plannerClass.serviceName],
        ["day", activity.plannerClass.dayOfWeek, roster.plannerClass.dayOfWeek],
        ["event time", activity.plannerClass.eventTime, roster.plannerClass.eventTime],
        [
            "facility",
            normalizePlannerFacilityKey(activity.plannerClass.facility),
            normalizePlannerFacilityKey(roster.plannerClass.facility),
        ],
        [
            "minimum capacity",
            String(activity.plannerClass.minimumCapacity),
            String(roster.plannerClass.minimumCapacity),
        ],
        [
            "maximum capacity",
            String(activity.plannerClass.maximumCapacity),
            String(roster.plannerClass.maximumCapacity),
        ],
        [
            "booked count",
            String(activity.plannerClass.bookedCount),
            String(roster.plannerClass.bookedCount),
        ],
        ["start date", activity.startDate, roster.startDate],
        ["end date", activity.endDate, roster.endDate],
    ];
    for (const [name, activityVal, rosterVal] of checks) {
        if (activityVal !== rosterVal) {
            throw new Error(
                `${name} conflicts: activity summary has "${activityVal}", roster has "${rosterVal}"`,
            );
        }
    }
}

function eventBounds(value: string): [number, number] {
    try {
        const { start, end } = parseEventTime(value);
        const startMinutes = start.hour * 60 + start.minute;
        let endMinutes = end.hour * 60 + end.minute;
        if (endMinutes < startMinutes) {
            endMinutes += 24 * 60;
        }
        return [startMinutes, endMinutes];
    } catch {
        return [0, 0];
    }
}

function assignLanes(classes: PlannerClass[]) {
    const groups = new Map<string, PlannerClass[]>();
    for (const cls of classes) {
        const key = `${cls.dayOfWeek}|${cls.facility}`;
        const list = groups.get(key) ?? [];
        list.push(cls);
        groups.set(key, list);
    }
    for (const group of groups.values()) {
        group.sort((left, right) => {
            const [ls, le] = eventBounds(left.eventTime);
            const [rs, re] = eventBounds(right.eventTime);
            if (ls !== rs) return ls - rs;
            return le - re;
        });
        const laneEnds: number[] = [];
        for (const cls of group) {
            const [start, end] = eventBounds(cls.eventTime);
            let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
            if (lane === -1) {
                lane = laneEnds.length;
                laneEnds.push(end);
            } else {
                laneEnds[lane] = end;
            }
            cls.laneIndex = lane;
        }
    }
}

function buildSessions(classes: PlannerClass[]): PlannerSession[] {
    const sessionsByKey = new Map<string, PlannerSession>();
    for (const cls of classes) {
        let session = sessionsByKey.get(cls.sessionKey);
        if (!session) {
            session = {
                sessionKey: cls.sessionKey,
                dayOfWeek: cls.dayOfWeek,
                sessionSeason: cls.sessionSeason,
                sessionYear: cls.sessionYear,
                facility: cls.facility,
                classKeys: [],
            };
            sessionsByKey.set(cls.sessionKey, session);
        }
        session.classKeys.push(cls.classKey);
    }
    const sessions = Array.from(sessionsByKey.values()).map((session) => ({
        ...session,
        classKeys: [...session.classKeys].sort(),
    }));
    sessions.sort((left, right) => {
        if (left.dayOfWeek !== right.dayOfWeek) {
            return left.dayOfWeek.localeCompare(right.dayOfWeek);
        }
        return left.facility.localeCompare(right.facility);
    });
    return sessions;
}

export function analyzeSessionPlannerCsvText(
    activitySummaryText: string,
    activitySummaryName: string,
    rosterText: string,
    rosterName: string,
): LocalPlannerAnalyzeResult {
    const activityRows = readExactCsvRows(
        activitySummaryText,
        "activity summary",
        ACTIVITY_SUMMARY_HEADERS,
    );
    const rosterRows = readExactCsvRows(rosterText, "roster", ROSTER_HEADERS);

    const classesByEventId = new Map<string, ImportClass>();
    const activityIds = new Set<string>();
    for (let rowIndex = 0; rowIndex < activityRows.length; rowIndex += 1) {
        let parsed: ImportClass;
        try {
            parsed = parseActivityClass(activityRows[rowIndex]);
        } catch (err) {
            throw new Error(
                `Failed to analyze session planner CSVs: activity summary row ${rowIndex + 2}: ${err instanceof Error ? err.message : String(err)}`,
            );
        }
        if (classesByEventId.has(parsed.plannerClass.eventId)) {
            throw new Error(
                `Failed to analyze session planner CSVs: activity summary row ${rowIndex + 2}: duplicate ID "${parsed.plannerClass.eventId}"`,
            );
        }
        classesByEventId.set(parsed.plannerClass.eventId, parsed);
        activityIds.add(parsed.plannerClass.eventId);
    }

    const dedupKeys = new Set<string>();
    const participants: PlannerParticipant[] = [];
    const rosterIds = new Set<string>();

    for (let rowIndex = 0; rowIndex < rosterRows.length; rowIndex += 1) {
        let parsed: ReturnType<typeof parseRosterRow>;
        try {
            parsed = parseRosterRow(rosterRows[rowIndex]);
        } catch (err) {
            throw new Error(
                `Failed to analyze session planner CSVs: roster row ${rowIndex + 2}: ${err instanceof Error ? err.message : String(err)}`,
            );
        }
        const eventId = parsed.importedClass.plannerClass.eventId;
        rosterIds.add(eventId);

        let existing = classesByEventId.get(eventId);
        if (!existing) {
            classesByEventId.set(eventId, parsed.importedClass);
            existing = parsed.importedClass;
        } else {
            try {
                validateMatchingClass(existing, parsed.importedClass);
            } catch (err) {
                throw new Error(
                    `Failed to analyze session planner CSVs: roster row ${rowIndex + 2}, EventID "${eventId}": ${err instanceof Error ? err.message : String(err)}`,
                );
            }
        }

        const dedupKey = `${existing.plannerClass.classKey}::${parsed.participant.name.toLowerCase()}::${parsed.participant.phone}`;
        if (dedupKeys.has(dedupKey)) {
            throw new Error(
                `Failed to analyze session planner CSVs: roster row ${rowIndex + 2}: duplicate participant for EventID "${eventId}"`,
            );
        }
        dedupKeys.add(dedupKey);

        const participant: PlannerParticipant = {
            ...parsed.participant,
            id: generateOpaqueParticipantId(),
            classKey: existing.plannerClass.classKey,
            serviceName: existing.plannerClass.serviceName,
        };
        participants.push(participant);
        if (participant.attendeeStatus === "waiting") {
            existing.plannerClass.waitingParticipantIds.push(participant.id);
            if (existing.source === "roster") {
                existing.plannerClass.waitlistCount += 1;
            }
        } else {
            existing.plannerClass.participantIds.push(participant.id);
        }
    }

    const classes = Array.from(classesByEventId.values()).map(
        (entry) => entry.plannerClass,
    );
    assignLanes(classes);
    classes.sort((left, right) => {
        if (left.dayOfWeek !== right.dayOfWeek) {
            return left.dayOfWeek.localeCompare(right.dayOfWeek);
        }
        if (left.facility !== right.facility) {
            return left.facility.localeCompare(right.facility);
        }
        if (left.laneIndex !== right.laneIndex) {
            return left.laneIndex - right.laneIndex;
        }
        return left.eventTime.localeCompare(right.eventTime);
    });

    participants.sort((left, right) => left.name.localeCompare(right.name));
    const callRecords: Record<string, PlannerParticipantCallRecord> = {};
    for (const participant of participants) {
        callRecords[participant.id] = {
            participantId: participant.id,
            classKey: participant.classKey,
            status: "not_started",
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
    }

    const sessions = buildSessions(classes);
    let matched = 0;
    let activityOnly = 0;
    let rosterOnly = 0;
    for (const id of activityIds) {
        if (rosterIds.has(id)) matched += 1;
        else activityOnly += 1;
    }
    for (const id of rosterIds) {
        if (!activityIds.has(id)) rosterOnly += 1;
    }
    const warnings: string[] = [];
    if (activityOnly > 0) {
        warnings.push(
            `${activityOnly} activity-summary classes have no roster participants.`,
        );
    }
    if (rosterOnly > 0) {
        warnings.push(
            `${rosterOnly} roster classes were not present in the activity summary and were included from the roster.`,
        );
    }

    return {
        success: true,
        dataset: {
            sourceFileName: `${activitySummaryName.trim()}, ${rosterName.trim()}`,
            importedAt: new Date().toISOString(),
            sessions,
            classes,
            participants,
            callRecords,
        },
        meta: {
            activitySummaryRows: activityRows.length,
            rosterRows: rosterRows.length,
            matchedClassCount: matched,
            activityOnlyClassCount: activityOnly,
            rosterOnlyClassCount: rosterOnly,
            classCount: classes.length,
            participantCount: participants.length,
            warnings,
        },
    };
}

export async function analyzeSessionPlannerCsvFiles(
    activitySummaryFile: File,
    rosterFile: File,
): Promise<LocalPlannerAnalyzeResult> {
    if (!activitySummaryFile) {
        throw new Error("No activity summary file uploaded");
    }
    if (!rosterFile) {
        throw new Error("No roster file uploaded");
    }
    const [activityText, rosterText] = await Promise.all([
        activitySummaryFile.text(),
        rosterFile.text(),
    ]);
    return analyzeSessionPlannerCsvText(
        activityText,
        activitySummaryFile.name,
        rosterText,
        rosterFile.name,
    );
}

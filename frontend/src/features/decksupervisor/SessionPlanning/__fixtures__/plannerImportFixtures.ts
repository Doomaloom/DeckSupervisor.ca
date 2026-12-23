export const ACTIVITY_HEADER = [
    "GroupName", "SessionsGroupFooter", "TotalHoursGroupFooter", "MinGroupFooter", "MaxGroupFooter",
    "RegResidentGroupFooter", "RegNonResidentGroupFooter", "RegOnlineGroupFooter", "RegAdminGroupFooter",
    "RegGroupFooter", "AttGroupFooter", "PcTotalGroupFooter", "WaitGroupFooter", "WDOnlineGroupFooter",
    "WDAdminGroupFooter", "WDGroupFooter", "ResidentFeeGroupFooter", "NonResidentFeeGroupFooter",
    "FeeGroupFooter", "ResidentExtraGroupFooter", "NonResidentExtraGroupFooter", "ExtraGroupFooter",
    "ResidentTotalGroupFooter", "NonResidentTotalGroupFooter", "TotalGroupFooter", "ActivityName", "ID",
    "Status", "MainFacility", "Starts", "Ends", "Instructor", "MinimumAge", "MaximumAge", "Day",
    "Sessions", "TotalHours", "Min", "Max", "Resident", "NonResident", "RegOnline", "RegAdmin",
    "RegTotal", "PercentageFilled", "Attended", "PendingConfirmationTotal", "Waitlist", "WithdrawOnline",
    "WithdrawAdmin", "WithdrawTotal", "ResidentFee", "NonResidentFee", "Fee", "ResidentExtra",
    "NonResidentExtra", "Extra", "ResidentTotal", "NonResidentTotal", "Total",
].join(",");

export const ROSTER_HEADER = [
    "ServiceName", "MinimumCapacity", "MaximumCapacity", "Booked", "DayOfTheWeek", "EventName",
    "EventTime", "EventID", "EventSchedule", "Facility", "Staff", "CalendarName", "Supervisor",
    "EventStatus", "textBox4", "textBox12", "Alert", "ServiceRowNumber", "AttendeeName",
    "AttendeeStatus", "AttendeePhone", "Age", "E-mail", "MedicalCondition", "ExtraFee",
].join(",");

export function buildActivityRow(id: string, name: string, booked: number, waitlist = 0) {
    const cols = new Array(60).fill("");
    cols[0] = name;
    cols[26] = id;
    cols[28] = "QA Pool A - Lane 1";
    cols[29] = "2026-09-14 04:00 PM";
    cols[30] = "2026-12-07 04:30 PM";
    cols[34] = "Mo";
    cols[37] = "1";
    cols[38] = "6";
    cols[43] = String(booked);
    cols[47] = String(waitlist);
    return cols.join(",");
}

export function buildRosterRow(
    eventId: string,
    serviceName: string,
    booked: number,
    attendeeName: string,
    status: "Booked" | "Waiting",
    phone: string,
    email: string,
) {
    const cols = new Array(25).fill("");
    cols[0] = serviceName;
    cols[1] = "1";
    cols[2] = "6";
    cols[3] = String(booked);
    cols[4] = "Mo";
    cols[6] = "04:00 PM - 04:30 PM";
    cols[7] = eventId;
    cols[8] = "From 2026-09-14 to 2026-12-07";
    cols[9] = "QA Pool A";
    cols[18] = attendeeName.includes(",") ? `"${attendeeName}"` : attendeeName;
    cols[19] = status;
    cols[20] = phone;
    cols[21] = "8";
    cols[22] = email;
    return cols.join(",");
}

export function summaryFile(eventId = "91001") {
    const csv = [
        ACTIVITY_HEADER,
        buildActivityRow(eventId, "Splash 1", 2),
        buildActivityRow("91002", "Private Lessons", 0),
    ].join("\n");
    return new File([csv], "activity.csv", { type: "text/csv" });
}

export function rosterFile(eventId = "91001") {
    const csv = [
        ROSTER_HEADER,
        buildRosterRow(eventId, "Splash 1", 2, "Doe, Jane", "Booked", "905-555-0111", "jane@example.test"),
        buildRosterRow(eventId, "Splash 1", 2, "Doe, John", "Booked", "905-555-0222", "john@example.test"),
    ].join("\n");
    return new File([csv], "roster.csv", { type: "text/csv" });
}

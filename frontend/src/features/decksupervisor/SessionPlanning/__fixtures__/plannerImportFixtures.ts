import headers from "./plannerHeaders.json";

export const ACTIVITY_HEADER = headers.activity.join(",");
export const ROSTER_HEADER = headers.roster.join(",");

export function buildActivityRow(id: string, name: string, booked: number, waitlist = 0) {
    const cols = new Array(headers.activity.length).fill("");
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
    const cols = new Array(headers.roster.length).fill("");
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

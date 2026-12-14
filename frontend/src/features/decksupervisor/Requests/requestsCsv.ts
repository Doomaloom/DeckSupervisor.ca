import { buildCsvHeaderIndex, getCsvHeaderValue, hasAnyCsvHeader, parseCsvText, } from "../../../shared/csv/csvUtils";

import type { RequestCsvRow } from "./requestsAnalysisTypes";

const dayMap: Record<string, string> = {
    monday: "Mo",
    mon: "Mo",
    mo: "Mo",
    tuesday: "Tu",
    tue: "Tu",
    tues: "Tu",
    tu: "Tu",
    we: "We",
    wed: "We",
    wednesday: "We",
    th: "Th",
    thu: "Th",
    thur: "Th",
    thurs: "Th",
    thursday: "Th",
    friday: "Fr",
    fri: "Fr",
    fr: "Fr",
    saturday: "Sa",
    sat: "Sa",
    sa: "Sa",
    sunday: "Su",
    sun: "Su",
    su: "Su",
};

export const dayOrder = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const csvHeaderOptions = { stripNonAlphanumeric: true } as const;

export function normalizePersonName(value: string) {
    return value
        .trim()
        .toLowerCase()
        .replace(/\([^)]*\)/g, " ")
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function normalizeDayToken(value: string) {
    const trimmed = value.trim();
    if (!trimmed) {
        return "";
    }
    if (trimmed === "Mo Tu We Th Fr" || trimmed === "Mo,Tu,We,Th,Fr") {
        return "Mo,Tu,We,Th,Fr";
    }
    return dayMap[trimmed.toLowerCase()] ?? trimmed;
}

function parseRequestedDays(value: string) {
    const trimmed = value.trim();
    if (!trimmed) {
        return [];
    }

    const direct = normalizeDayToken(trimmed);
    if (direct === "Mo,Tu,We,Th,Fr") {
        return ["Mo", "Tu", "We", "Th", "Fr"];
    }
    if (dayOrder.includes(direct as (typeof dayOrder)[number])) {
        return [direct];
    }

    const normalized = trimmed
        .toLowerCase()
        .replace(/\bthrur\b/g, "thur")
        .replace(/\bthrus\b/g, "thurs")
        .replace(/\btues\b/g, "tuesday")
        .replace(/\bthur\b/g, "thursday")
        .replace(/\bthurs\b/g, "thursday")
        .replace(/\bfri\b/g, "friday")
        .replace(/\bsat\b/g, "saturday")
        .replace(/\bsun\b/g, "sunday")
        .replace(/\bwed\b/g, "wednesday")
        .replace(/\bmon\b/g, "monday");

    const extracted = new Set<string>();
    const patterns: Array<[RegExp, string]> = [
        [/\bmonday\b/g, "Mo"],
        [/\btuesday\b/g, "Tu"],
        [/\bwednesday\b/g, "We"],
        [/\bthursday\b/g, "Th"],
        [/\bfriday\b/g, "Fr"],
        [/\bsaturday\b/g, "Sa"],
        [/\bsunday\b/g, "Su"],
    ];

    patterns.forEach(([pattern, day]) => {
        if (pattern.test(normalized)) {
            extracted.add(day);
        }
    });

    if (extracted.size > 0) {
        return Array.from(extracted);
    }

    const splitParts = trimmed
        .split(/[\/,|]+/)
        .map((part) => normalizeDayToken(part))
        .filter((part) => dayOrder.includes(part as (typeof dayOrder)[number]));

    return Array.from(new Set(splitParts));
}

export function parseRequestsCsv(text: string): RequestCsvRow[] {
    const rows = parseCsvText(text);
    if (rows.length < 2) {
        throw new Error("The requests CSV does not contain any request rows.");
    }

    const requiredHeaderGroups = [
        {
            label: "First Name",
            headers: ["First Name", "FirstName", "Student First Name"],
        },
        {
            label: "Last Name",
            headers: ["Last Name", "LastName", "Student Last Name"],
        },
        {
            label: "Instructor Requested",
            headers: [
                "Instructor Requested",
                "Requested Instructor",
                "Instructor",
                "Requested Staff",
            ],
        },
        {
            label: "Day Of Week",
            headers: ["Day Of Week", "DayOfTheWeek", "Day", "Requested Day"],
        },
    ];

    let headerRowIndex = -1;
    let headerIndex = new Map<string, number>();

    for (
        let rowIndex = 0;
        rowIndex < Math.min(rows.length, 10);
        rowIndex += 1
    ) {
        const candidateIndex = buildCsvHeaderIndex(
            rows[rowIndex],
            csvHeaderOptions,
        );
        const matchedGroupCount = requiredHeaderGroups.filter((group) =>
            hasAnyCsvHeader(candidateIndex, group.headers, csvHeaderOptions)
        ).length;
        if (matchedGroupCount >= 3) {
            headerRowIndex = rowIndex;
            headerIndex = candidateIndex;
            break;
        }
    }

    if (headerRowIndex === -1) {
        headerRowIndex = 0;
        headerIndex = buildCsvHeaderIndex(rows[0], csvHeaderOptions);
    }

    const missing = requiredHeaderGroups
        .filter((group) =>
            !hasAnyCsvHeader(headerIndex, group.headers, csvHeaderOptions)
        )
        .map((group) => group.label);

    if (missing.length > 0) {
        throw new Error(
            `The requests CSV is missing required columns: ${missing.join(", ")
            }`,
        );
    }

    const parsedRows: RequestCsvRow[] = [];

    for (
        let rowIndex = headerRowIndex + 1;
        rowIndex < rows.length;
        rowIndex += 1
    ) {
        const row = rows[rowIndex];
        if (!row.length) {
            continue;
        }

        const firstName = getCsvHeaderValue(
            row,
            headerIndex,
            ["First Name", "FirstName", "Student First Name"],
            csvHeaderOptions,
        );
        const lastName = getCsvHeaderValue(
            row,
            headerIndex,
            ["Last Name", "LastName", "Student Last Name"],
            csvHeaderOptions,
        );
        const requestedInstructor = getCsvHeaderValue(row, headerIndex, [
            "Instructor Requested",
            "Requested Instructor",
            "Instructor",
            "Requested Staff",
        ], csvHeaderOptions);
        const originalDayValue = getCsvHeaderValue(
            row,
            headerIndex,
            ["Day Of Week", "DayOfTheWeek", "Day", "Requested Day"],
            csvHeaderOptions,
        );

        const fullName = [firstName, lastName].filter(Boolean).join(" ")
            .replace(
                /\s+/g,
                " ",
            ).trim();
        if (!fullName && !requestedInstructor && !originalDayValue) {
            continue;
        }

        parsedRows.push({
            rowNumber: rowIndex + 1,
            firstName,
            lastName,
            fullName,
            normalizedName: normalizePersonName(fullName),
            requestedInstructor: requestedInstructor.trim(),
            requestedDays: parseRequestedDays(originalDayValue),
            originalDayValue,
        });
    }

    return parsedRows;
}

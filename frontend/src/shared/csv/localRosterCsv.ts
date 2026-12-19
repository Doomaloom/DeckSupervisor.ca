import type { MatchedSessionSummary } from "../../lib/serverApi";
import type {
    ClassRoster,
    CsvSessionCandidate,
    ExtractedClass,
    ExtractedSession,
    RosterStudent,
} from "../../types/app";
import {
    buildCsvHeaderIndex,
    getCsvHeaderValue,
    hasAnyCsvHeader,
    parseCsvText,
} from "./csvUtils";

const ATTENDEE_HEADERS = ["AttendeeName", "Attendee Name", "Name"];
const CSV_HEADER_OPTIONS = { stripNonAlphanumeric: true } as const;

const WEEKDAY_FROM_ISO: Record<number, string> = {
    1: "Mo",
    2: "Tu",
    3: "We",
    4: "Th",
    5: "Fr",
    6: "Sa",
    7: "Su",
};

const DAY_SORT_ORDER: Record<string, number> = {
    Mo: 1,
    Tu: 2,
    We: 3,
    Th: 4,
    Fr: 5,
    Sa: 6,
    Su: 7,
    "Mo,Tu,We,Th,Fr": 8,
    "Mini Session 1": 9,
    "Mini Session 2": 10,
    "Mini Session 3": 11,
    "Mini Session 4": 12,
};

export function normalizeEventId(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (/^\d+$/.test(trimmed)) {
        return trimmed.replace(/^0+/, "") || "0";
    }
    return trimmed;
}

export function normalizeStudentNameForRoster(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) return "";
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx !== -1) {
        const last = trimmed.slice(0, commaIdx).trim();
        const first = trimmed.slice(commaIdx + 1).trim();
        return `${first} ${last}`.replace(/\s+/g, " ").trim();
    }
    return trimmed.replace(/\s+/g, " ").trim();
}

export function normalizeMatchKeyInput(name: string, phone = ""): string {
    const normalizedName = normalizeStudentNameForRoster(name)
        .normalize("NFC")
        .toLowerCase()
        .normalize("NFC")
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
        .trim();
    if (!/[\p{L}\p{N}]/u.test(normalizedName)) {
        throw new Error("Each attendee name must include a letter or number.");
    }
    const digits = phone.replace(/\D+/g, "");
    return `${normalizedName}|${digits}`;
}

// Pure JS SHA-256 fallback so deterministic 64-hex keys work even if WebCrypto subtle is absent.
export function sha256HexFallback(bytes: Uint8Array): string {
    const K = new Uint32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]);
    const H = new Uint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    const w = new Uint32Array(64);
    const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < paddedLen; offset += 64) {
        for (let i = 0; i < 16; i += 1) {
            w[i] = view.getUint32(offset + i * 4, false);
        }
        for (let i = 16; i < 64; i += 1) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, h] = H;
        for (let i = 0; i < 64; i += 1) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0;
        H[1] = (H[1] + b) >>> 0;
        H[2] = (H[2] + c) >>> 0;
        H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0;
        H[5] = (H[5] + f) >>> 0;
        H[6] = (H[6] + g) >>> 0;
        H[7] = (H[7] + h) >>> 0;
    }
    return Array.from(H, (word) => word.toString(16).padStart(8, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
    const data = new TextEncoder().encode(text);
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
        try {
            const digest = await subtle.digest("SHA-256", data);
            return Array.from(new Uint8Array(digest), (b) =>
                b.toString(16).padStart(2, "0")
            ).join("");
        } catch {
            // Fall through to pure JS SHA-256
        }
    }
    return sha256HexFallback(data);
}

/** Deterministic 64-hex client match key derived purely in the browser. */
export async function deriveStudentMatchKey(input: {
    name: string;
    phone?: string;
}): Promise<string> {
    return sha256Hex(normalizeMatchKeyInput(input.name, input.phone ?? ""));
}

export async function computeClassRosterHash(
    students: Array<{
        name: string;
        phone?: string;
        age?: string;
        level?: string;
        waitlist?: boolean;
    }>,
): Promise<string> {
    const normalize = (value: string) =>
        value.trim().toLowerCase().replace(/\s+/g, " ");
    const rows = students
        .map((s) =>
            JSON.stringify([
                normalize(s.name),
                normalize(s.phone ?? ""),
                normalize(s.age ?? ""),
                normalize(s.level ?? ""),
                s.waitlist ? "true" : "false",
            ])
        )
        .sort();
    return sha256Hex(JSON.stringify(rows));
}

export function computeEmptyRosterHash(): Promise<string> {
    return computeClassRosterHash([]);
}

function parseTimePart(raw: string): { time24: string; dateIso: string } {
    const trimmed = raw.trim();
    if (!trimmed) return { time24: "", dateIso: "" };

    let dateIso = "";
    const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
    if (isoMatch) {
        dateIso = isoMatch[1];
    } else {
        const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(trimmed);
        if (slashMatch) {
            const m = slashMatch[1].padStart(2, "0");
            const d = slashMatch[2].padStart(2, "0");
            dateIso = `${slashMatch[3]}-${m}-${d}`;
        }
    }

    const ampmMatch = /(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(AM|PM)\b/i.exec(trimmed);
    if (ampmMatch) {
        let hour = Number.parseInt(ampmMatch[1], 10);
        const minute = Number.parseInt(ampmMatch[2] ?? "0", 10);
        const meridiem = ampmMatch[3].toUpperCase();
        if (hour >= 1 && hour <= 12 && minute >= 0 && minute <= 59) {
            if (meridiem === "AM" && hour === 12) hour = 0;
            if (meridiem === "PM" && hour < 12) hour += 12;
            return {
                time24: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
                dateIso,
            };
        }
    }

    const h24Match = /(?:^|[T\s])(\d{1,2}):(\d{2})(?::\d{2})?(?:\b|$)/.exec(trimmed);
    if (h24Match) {
        const hour = Number.parseInt(h24Match[1], 10);
        const minute = Number.parseInt(h24Match[2], 10);
        if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
            return {
                time24: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
                dateIso,
            };
        }
    }

    return { time24: "", dateIso };
}

function splitTimeRange(value: string): [string, string] {
    const trimmed = value.trim();
    if (!trimmed) return ["", ""];
    for (const delimiter of [" - ", " to ", "–", "—"]) {
        const idx = trimmed.indexOf(delimiter);
        if (idx !== -1) {
            return [
                trimmed.slice(0, idx).trim(),
                trimmed.slice(idx + delimiter.length).trim(),
            ];
        }
    }
    const dashCount = (trimmed.match(/-/g) ?? []).length;
    if (dashCount === 1) {
        const idx = trimmed.indexOf("-");
        return [trimmed.slice(0, idx).trim(), trimmed.slice(idx + 1).trim()];
    }
    return [trimmed, ""];
}

function time24ToMinutes(time24: string): number {
    const [h, m] = time24.split(":").map((part) => Number.parseInt(part, 10));
    if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
    return h * 60 + m;
}

function getDurationMinutes(start24: string, end24: string): number {
    if (!start24 || !end24) return 0;
    const diff = time24ToMinutes(end24) - time24ToMinutes(start24);
    return diff > 0 ? diff : diff + 24 * 60;
}

function parseScheduleDateRange(value: string): { startIso: string; endIso: string } {
    const trimmed = value.trim();
    if (!trimmed) return { startIso: "", endIso: "" };
    const normalized = trimmed.replace(/^From\s+/i, "").trim();
    const parts = normalized.split(/\s+to\s+/i);
    const parseDateOnly = (raw: string): string => {
        const t = raw.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
        const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
        if (slash) {
            return `${slash[3]}-${slash[1].padStart(2, "0")}-${slash[2].padStart(2, "0")}`;
        }
        return "";
    };
    return {
        startIso: parseDateOnly(parts[0] ?? ""),
        endIso: parseDateOnly(parts[1] ?? ""),
    };
}

function seasonAndYearFromIso(dateIso: string): { season: string; year: number } {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
    if (!m) return { season: "", year: 0 };
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    if (month >= 1 && month < 3) return { season: "Winter", year };
    if (month >= 3 && month < 6) return { season: "Spring", year };
    if (month >= 6 && month < 9) return { season: "Summer", year };
    return { season: "Fall", year };
}

function summerMiniSessionLabel(dateIso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
    if (!m) return "";
    const date = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const julyFirst = new Date(Date.UTC(Number(m[1]), 6, 1));
    const offset = (julyFirst.getUTCDay() + 6) % 7;
    const anchor = Date.UTC(Number(m[1]), 6, 1 - offset);
    const days = Math.floor((date - anchor) / 86_400_000);
    if (days < 0 || days >= 56) return "";
    const idx = Math.floor(days / 14) + 1;
    return idx >= 1 && idx <= 4 ? `Mini Session ${idx}` : "";
}

function normalizeExtractedDayAlias(value: string): string {
    const trimmed = value.trim();
    const normalized = trimmed.toLowerCase().replace(/\s+/g, " ");
    switch (normalized) {
        case "monday":
        case "mon":
        case "mo":
            return "Mo";
        case "tuesday":
        case "tue":
        case "tues":
        case "tu":
            return "Tu";
        case "wednesday":
        case "wed":
        case "we":
            return "We";
        case "thursday":
        case "thu":
        case "thur":
        case "thurs":
        case "th":
            return "Th";
        case "friday":
        case "fri":
        case "fr":
            return "Fr";
        case "saturday":
        case "sat":
        case "sa":
            return "Sa";
        case "sunday":
        case "sun":
        case "su":
            return "Su";
        case "mo tu we th fr":
        case "mo, tu, we, th, fr":
        case "mo,tu,we,th,fr":
            return "Mo,Tu,We,Th,Fr";
        default:
            return trimmed;
    }
}

function normalizeExtractedSessionDay(
    dayValue: string,
    season: string,
    year: number,
    scheduleStartIso: string,
    startIso: string,
): string {
    const normalizedDay = normalizeExtractedDayAlias(dayValue);
    if (normalizedDay !== "Mo,Tu,We,Th,Fr") return normalizedDay;
    if (season.trim().toLowerCase() !== "summer" || year <= 0) return normalizedDay;
    const src = scheduleStartIso || startIso;
    if (!src) return normalizedDay;
    return summerMiniSessionLabel(src) || normalizedDay;
}

export type LocalParsedRosterCsv = {
    rosters: ClassRoster[];
    sessions: ExtractedSession[];
    classesBySession: Record<string, ExtractedClass[]>;
    candidates: CsvSessionCandidate[];
    rostersByCandidateKey: Record<string, ClassRoster[]>;
    classTerms: Record<string, string>;
    defaultTerm: string;
    totalStudents: number;
};

export function validateRosterCsvText(text: string): string[][] {
    const clean = text.replace(/^\uFEFF/, "");
    if (!clean.trim()) {
        throw new Error(
            "This file is empty. Export the roster again and upload that file.",
        );
    }
    if (clean.slice(0, 1024).includes("\u0000")) {
        throw new Error(
            "This file is not a CSV roster. Upload the roster CSV exported from the booking system.",
        );
    }
    const rows = parseCsvText(clean);
    if (rows.length < 2) {
        throw new Error(
            "This file has a header row but no roster rows. Export the roster again and upload that file.",
        );
    }

    const headerIndex = buildCsvHeaderIndex(rows[0], CSV_HEADER_OPTIONS);
    const missing: string[] = [];
    if (!hasAnyCsvHeader(headerIndex, ["EventID", "Event ID", "Code"], CSV_HEADER_OPTIONS)) {
        missing.push("EventID");
    }
    if (
        !hasAnyCsvHeader(
            headerIndex,
            ["EventTime", "Time", "Starts", "Start"],
            CSV_HEADER_OPTIONS,
        )
    ) {
        missing.push("EventTime");
    }
    if (missing.length > 0) {
        throw new Error(
            `This does not look like a roster export: the ${missing.join(" and ")} column is missing. Upload the roster CSV exported from the booking system.`,
        );
    }
    return rows;
}

// Schedule-only exports can be parsed for planning, but cannot replace a roster.
export function validateRosterReplacement(rosters: ClassRoster[]): void {
    const seen = new Set<string>();
    for (const roster of rosters) {
        const code = normalizeEventId(roster.code);
        if (seen.has(code)) {
            throw new Error(`Multiple schedules for class ${code} would replace the same roster. Upload a single block.`);
        }
        seen.add(code);
        const booking = roster.csvBooking;
        if (booking && !booking.hasAttendeeColumn) {
            throw new Error("The attendee name column is missing. Export the complete roster and try again.");
        }
        const booked = roster.students.filter(student => !student.waitlist).length;
        if (booking?.missingName) {
            throw new Error(`Class ${code} is missing an attendee name. Export the complete roster and try again.`);
        }
        if (booking?.invalidTotal || (booking?.booked !== undefined && booking.booked !== booked)) {
            throw new Error(`The booked total for class ${code} does not match its named attendees. Export the complete roster and try again.`);
        }
        for (const student of roster.students) normalizeMatchKeyInput(student.name);
    }
}

export function parseRosterCsvLocal(
    text: string,
    options?: {
        fallbackDay?: string;
        instructorMap?: Record<string, string>;
    },
): LocalParsedRosterCsv {
    const rows = validateRosterCsvText(text);
    const headerIndex = buildCsvHeaderIndex(rows[0], CSV_HEADER_OPTIONS);
    const fallbackDay = options?.fallbackDay?.trim() ?? "";
    const instructorMap = options?.instructorMap ?? {};

    const hasAttendeeColumn = hasAnyCsvHeader(headerIndex, ATTENDEE_HEADERS, CSV_HEADER_OPTIONS);
    type ClassAcc = {
        cls: ExtractedClass;
        roster: RosterStudent[];
        csvBooking: NonNullable<ClassRoster["csvBooking"]>;
        startIso: string;
        endIso: string;
        waitlistCount: number;
        timeRange: string;
    };

    const classMap = new Map<string, ClassAcc>();

    for (let i = 1; i < rows.length; i += 1) {
        const row = rows[i];
        const courseCode = normalizeEventId(
            getCsvHeaderValue(row, headerIndex, ["EventID", "Event ID", "Code"], CSV_HEADER_OPTIONS),
        );
        if (!courseCode) continue;

        const serviceName = getCsvHeaderValue(
            row,
            headerIndex,
            ["ServiceName", "Service Name", "Service"],
            CSV_HEADER_OPTIONS,
        );
        const location = getCsvHeaderValue(
            row,
            headerIndex,
            ["Facility", "Location"],
            CSV_HEADER_OPTIONS,
        );
        const rawDay =
            getCsvHeaderValue(
                row,
                headerIndex,
                ["DayOfTheWeek", "Day Of The Week", "DayOfWeek", "Day"],
                CSV_HEADER_OPTIONS,
            ) || fallbackDay;
        if (!rawDay) continue;

        const eventSchedule = getCsvHeaderValue(
            row,
            headerIndex,
            ["EventSchedule", "Schedule"],
            CSV_HEADER_OPTIONS,
        );
        let timeRange = getCsvHeaderValue(
            row,
            headerIndex,
            ["EventTime", "Time"],
            CSV_HEADER_OPTIONS,
        );
        if (!timeRange) {
            const start = getCsvHeaderValue(
                row,
                headerIndex,
                ["Starts", "Start"],
                CSV_HEADER_OPTIONS,
            );
            const end = getCsvHeaderValue(
                row,
                headerIndex,
                ["Ends", "End"],
                CSV_HEADER_OPTIONS,
            );
            if (start || end) {
                timeRange = `${start} - ${end}`.trim();
            }
        }

        const [rawStart, rawEnd] = splitTimeRange(timeRange);
        const startParsed = parseTimePart(rawStart);
        const endParsed = parseTimePart(rawEnd);
        if (!startParsed.time24 || !endParsed.time24) continue;

        const scheduleDates = parseScheduleDateRange(eventSchedule);
        const startIso = scheduleDates.startIso || startParsed.dateIso;
        const endIso = scheduleDates.endIso || endParsed.dateIso;
        const { season, year } = seasonAndYearFromIso(
            scheduleDates.startIso || startIso || endIso,
        );
        const dayOfWeek = normalizeExtractedSessionDay(
            rawDay,
            season,
            year,
            scheduleDates.startIso,
            startIso,
        );
        const bucketKey = [
            dayOfWeek.trim(),
            season.trim().toLowerCase(),
            String(year),
            location.trim().toLowerCase(),
            startIso,
            endIso,
        ].join("|");

        const key = `${bucketKey}|${courseCode}|${startParsed.time24}|${endParsed.time24}`;
        const instructor = (instructorMap[courseCode] ?? "").trim();

        let acc = classMap.get(key);
        if (!acc) {
            acc = {
                cls: {
                    sessionKey: bucketKey,
                    dayOfWeek,
                    sessionSeason: season,
                    sessionYear: year,
                    courseCode,
                    serviceName,
                    location,
                    startTime24: startParsed.time24,
                    endTime24: endParsed.time24,
                    durationMinutes: getDurationMinutes(
                        startParsed.time24,
                        endParsed.time24,
                    ),
                    studentCount: 0,
                    waitlistCount: 0,
                },
                roster: [],
                csvBooking: { hasAttendeeColumn },
                startIso,
                endIso,
                waitlistCount: 0,
                timeRange: `${startParsed.time24}-${endParsed.time24}`,
            };
            classMap.set(key, acc);
        }

        const bookedRaw = getCsvHeaderValue(row, headerIndex, ["Booked"], CSV_HEADER_OPTIONS);
        const booking = acc.csvBooking;
        if (bookedRaw) {
            const total = Number(bookedRaw);
            if (!/^\d+$/.test(bookedRaw) || !Number.isSafeInteger(total) ||
                (booking.booked !== undefined && booking.booked !== total)) {
                booking.invalidTotal = true;
            } else {
                booking.booked = total;
            }
        }

        const status = getCsvHeaderValue(
            row,
            headerIndex,
            ["AttendeeStatus", "Attendee Status", "Status"],
            CSV_HEADER_OPTIONS,
        );
        const waitlist = status.toLowerCase().includes("wait");
        const phone = getCsvHeaderValue(
            row,
            headerIndex,
            ["AttendeePhone", "Attendee Phone", "Phone"],
            CSV_HEADER_OPTIONS,
        );
        const name = normalizeStudentNameForRoster(
            getCsvHeaderValue(
                row,
                headerIndex,
                ATTENDEE_HEADERS,
                CSV_HEADER_OPTIONS,
            ),
        );
        const age = getCsvHeaderValue(row, headerIndex, ["Age"], CSV_HEADER_OPTIONS);

        if (name) {
            acc.roster.push({
                name,
                phone,
                ...(age ? { age } : {}),
                instructor,
                level: serviceName,
                waitlist,
            });
            if (waitlist) acc.waitlistCount += 1;
        } else if (booking.booked !== 0 || status || phone || age) {
            booking.missingName = true;
        }
    }

    type BucketItem = {
        cls: ExtractedClass;
        roster: ClassRoster;
        startIso: string;
        endIso: string;
    };

    const byBucket = new Map<string, BucketItem[]>();
    for (const acc of classMap.values()) {
        const studentCount = acc.csvBooking.booked ?? (acc.roster.length - acc.waitlistCount);
        const cls: ExtractedClass = {
            ...acc.cls,
            studentCount,
            waitlistCount: acc.waitlistCount,
        };
        const firstStudentInstructor = acc.roster[0]?.instructor ?? "";
        const roster: ClassRoster = {
            sessionKey: acc.cls.sessionKey,
            code: acc.cls.courseCode,
            serviceName: acc.cls.serviceName,
            day: acc.cls.dayOfWeek,
            time: acc.timeRange,
            location: acc.cls.location,
            schedule: acc.cls.dayOfWeek,
            instructor: firstStudentInstructor,
            studentCount,
            waitlistCount: acc.waitlistCount,
            students: acc.roster,
            csvBooking: acc.csvBooking,
        };
        const list = byBucket.get(cls.sessionKey) ?? [];
        list.push({ cls, roster, startIso: acc.startIso, endIso: acc.endIso });
        byBucket.set(cls.sessionKey, list);
    }

    const sessions: ExtractedSession[] = [];
    const classesBySession: Record<string, ExtractedClass[]> = {};
    const rosters: ClassRoster[] = [];
    const candidates: CsvSessionCandidate[] = [];
    const rostersByCandidateKey: Record<string, ClassRoster[]> = {};
    const classTerms: Record<string, string> = {};
    const termSet = new Set<string>();

    for (const bucketItems of byBucket.values()) {
        bucketItems.sort((a, b) => {
            if (a.cls.startTime24 !== b.cls.startTime24) {
                return a.cls.startTime24.localeCompare(b.cls.startTime24);
            }
            return a.cls.courseCode.localeCompare(b.cls.courseCode);
        });

        const segments: BucketItem[][] = [];
        let current: BucketItem[] = [bucketItems[0]];
        let currentEnd = time24ToMinutes(bucketItems[0].cls.endTime24);
        for (let i = 1; i < bucketItems.length; i += 1) {
            const item = bucketItems[i];
            if (time24ToMinutes(item.cls.startTime24) - currentEnd > 30) {
                segments.push(current);
                current = [item];
                currentEnd = time24ToMinutes(item.cls.endTime24);
            } else {
                current.push(item);
                currentEnd = Math.max(currentEnd, time24ToMinutes(item.cls.endTime24));
            }
        }
        segments.push(current);

        for (const seg of segments) {
            const first = seg[0].cls;
            const segStart = seg.reduce(
                (min, item) =>
                    item.cls.startTime24 < min ? item.cls.startTime24 : min,
                first.startTime24,
            );
            const segEnd = seg.reduce(
                (max, item) =>
                    item.cls.endTime24 > max ? item.cls.endTime24 : max,
                first.endTime24,
            );
            const sessionKey = `${first.sessionKey}|${segStart}|${segEnd}`;
            const courseCodes = Array.from(
                new Set(seg.map((item) => item.cls.courseCode).filter(Boolean)),
            ).sort();
            const studentCount = seg.reduce(
                (sum, item) => sum + item.cls.studentCount,
                0,
            );
            const waitlistCount = seg.reduce(
                (sum, item) => sum + item.cls.waitlistCount,
                0,
            );
            const term = [
                first.sessionSeason.trim(),
                first.sessionYear > 0 ? String(first.sessionYear) : "",
            ]
                .filter(Boolean)
                .join(" ");
            if (term) termSet.add(term);

            const segClasses = seg.map((item) => ({ ...item.cls, sessionKey }));
            const segRosters = seg.map((item) => {
                const r: ClassRoster = { ...item.roster, sessionKey };
                if (term) {
                    const key = `${first.dayOfWeek.trim().toLowerCase()}::${r.code.trim().toLowerCase()}::${r.location.trim().toLowerCase()}`;
                    classTerms[key] = term;
                }
                return r;
            });

            classesBySession[sessionKey] = segClasses;
            rosters.push(...segRosters);
            rostersByCandidateKey[sessionKey] = segRosters;

            const session: ExtractedSession = {
                sessionKey,
                dayOfWeek: first.dayOfWeek,
                sessionSeason: first.sessionSeason,
                sessionYear: first.sessionYear,
                startDate: seg[0].startIso,
                endDate: seg[0].endIso,
                location: first.location,
                sessionStartTime24: segStart,
                sessionEndTime24: segEnd,
                classCount: segClasses.length,
                studentCount,
                waitlistCount,
                courseCodes,
            };
            sessions.push(session);

            candidates.push({
                sessionKey,
                sourceSessionKeys: [sessionKey],
                rawLocations: first.location ? [first.location] : [],
                dayOfWeek: first.dayOfWeek,
                sessionSeason: first.sessionSeason,
                sessionYear: first.sessionYear,
                startDate: seg[0].startIso,
                endDate: seg[0].endIso,
                location: first.location,
                sessionStartTime24: segStart,
                sessionEndTime24: segEnd,
                classCount: segClasses.length,
                studentCount,
                waitlistCount,
                courseCodes,
                matchedSession: null,
            });
        }
    }

    const sortSessions = <T extends { dayOfWeek: string; sessionYear: number; sessionSeason: string; location: string; sessionStartTime24: string; sessionEndTime24: string; sessionKey: string }>(
        list: T[],
    ) =>
        list.sort((a, b) => {
            const da = DAY_SORT_ORDER[a.dayOfWeek.trim()] ?? 99;
            const db = DAY_SORT_ORDER[b.dayOfWeek.trim()] ?? 99;
            if (da !== db) return da - db;
            if (a.sessionYear !== b.sessionYear) return b.sessionYear - a.sessionYear;
            const sa = a.sessionSeason.trim().toLowerCase();
            const sb = b.sessionSeason.trim().toLowerCase();
            if (sa !== sb) return sa.localeCompare(sb);
            const la = a.location.trim().toLowerCase();
            const lb = b.location.trim().toLowerCase();
            if (la !== lb) return la.localeCompare(lb);
            if (a.sessionStartTime24 !== b.sessionStartTime24) {
                return a.sessionStartTime24.localeCompare(b.sessionStartTime24);
            }
            if (a.sessionEndTime24 !== b.sessionEndTime24) {
                return a.sessionEndTime24.localeCompare(b.sessionEndTime24);
            }
            return a.sessionKey.localeCompare(b.sessionKey);
        });

    sortSessions(sessions);
    sortSessions(candidates);

    const totalStudents = rosters.reduce(
        (sum, r) => sum + (r.studentCount ?? r.students.length),
        0,
    );

    return {
        rosters,
        sessions,
        classesBySession,
        candidates,
        rostersByCandidateKey,
        classTerms,
        defaultTerm: termSet.size === 1 ? Array.from(termSet)[0] : "",
        totalStudents,
    };
}

function normalizeTimeShort(value: string | null | undefined): string {
    if (!value) return "";
    return value.trim().slice(0, 5);
}

/**
 * Matches local CSV session candidates against session metadata returned by
 * `sessionMatchApi.match(...)` purely in the browser. Zero participant names leave the browser.
 */
export function matchLocalCsvToSessions(
    candidates: CsvSessionCandidate[],
    serverSessions: MatchedSessionSummary[],
): CsvSessionCandidate[] {
    return candidates.map((candidate) => {
        const candDay = candidate.dayOfWeek.trim();
        const candSeason = candidate.sessionSeason.trim().toLowerCase();
        const candLoc = candidate.location.trim().toLowerCase();

        const codes = new Set(candidate.courseCodes.map(normalizeEventId));
        const sharesClass = (session: MatchedSessionSummary) => session.classes?.some(cls =>
            cls.active !== false && codes.has(normalizeEventId(cls.code)),
        );
        const matches = serverSessions.filter((session) => {
            if (session.archived_at) return false;
            if (candidate.startDate && session.end_date && candidate.startDate > session.end_date) return false;
            if (candidate.endDate && session.start_date && candidate.endDate < session.start_date) return false;
            const sessionDay = WEEKDAY_FROM_ISO[session.weekday] ?? "";
            if (sessionDay && candDay && sessionDay !== candDay) {
                return false;
            }
            if (
                candSeason &&
                session.season &&
                session.season.trim().toLowerCase() !== candSeason
            ) {
                return false;
            }
            if (
                candidate.sessionYear > 0 &&
                session.year &&
                session.year !== candidate.sessionYear
            ) {
                return false;
            }
            if (
                candLoc &&
                session.centre_name &&
                !session.centre_name.toLowerCase().includes(candLoc) &&
                !candLoc.includes(session.centre_name.toLowerCase())
            ) {
                return false;
            }
            const sStart = normalizeTimeShort(session.start_time);
            const sEnd = normalizeTimeShort(session.end_time);
            if (
                sStart &&
                sEnd &&
                candidate.sessionStartTime24 &&
                candidate.sessionEndTime24
            ) {
                if (
                    candidate.sessionStartTime24 < sStart ||
                    candidate.sessionEndTime24 > sEnd
                ) {
                    // A later export can add a class at either end. Require
                    // exact dates and a continuing class before extending.
                    return Boolean(candidate.startDate && candidate.endDate &&
                        candidate.startDate === session.start_date && candidate.endDate === session.end_date &&
                        candidate.sessionStartTime24 < sEnd && candidate.sessionEndTime24 > sStart &&
                        sharesClass(session));
                }
            }
            return true;
        });

        const matchingCodes = matches.filter(sharesClass);
        const compatible = matchingCodes.length
            ? matchingCodes
            : matches.filter(session => !codes.size || !session.classes?.length);
        if (matches.length && !compatible.length) {
            throw new Error("No active class codes match the CSV schedule. Check the class codes before importing.");
        }
        const exact = compatible.filter(session => candidate.startDate && candidate.endDate &&
            candidate.startDate === session.start_date && candidate.endDate === session.end_date);
        const finalists = exact.length ? exact : compatible;
        if (finalists.length > 1) {
            throw new Error("Multiple sessions match this CSV. Check the schedule dates and class codes before importing.");
        }
        const [match] = finalists;
        if (!match) return { ...candidate, matchedSession: null };

        const dayLabel = WEEKDAY_FROM_ISO[match.weekday] ?? candidate.dayOfWeek;
        const label = [
            dayLabel,
            match.season ?? "",
            match.year ? String(match.year) : "",
            match.centre_name ?? candidate.location,
            [candidate.startDate, candidate.endDate].filter(Boolean).join(" to "),
        ]
            .filter(Boolean)
            .join(" ");

        return {
            ...candidate,
            matchedSession: {
                id: match.id,
                label,
                ownedByUser: true,
                session: {
                    id: match.id,
                    team_id: match.team_id ?? null,
                    created_by: "",
                    session_day: dayLabel,
                    session_season: match.season ?? null,
                    session_year: match.year ?? null,
                    start_date: match.start_date,
                    end_date: match.end_date,
                    location: match.centre_name ?? candidate.location,
                    source_locations: candidate.rawLocations,
                    session_start_time24: normalizeTimeShort(match.start_time),
                    session_end_time24: normalizeTimeShort(match.end_time),
                    instructors: (match.instructors ?? []).map((inst) => ({
                        name: inst.display_name,
                    })),
                },
            },
        };
    });
}

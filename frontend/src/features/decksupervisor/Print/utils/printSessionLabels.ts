import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import { getTorontoDate } from "../../../../lib/torontoDate";
import { isMiniSessionDay } from "../../../../shared/session/sessionDays";

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export const formatGeneratedDate = (date: Date) =>
    date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });

export const getSessionWeek = (startDate: string, now = new Date()) => {
    if (!startDate) {
        return null;
    }
    const start = new Date(startDate);
    if (Number.isNaN(start.getTime())) {
        return null;
    }
    const diffDays = Math.floor((now.getTime() - start.getTime()) / MS_PER_DAY);
    const week = Math.floor(diffDays / 7) + 1;
    return week < 1 ? 1 : week;
};

const formatMonthDay = (value: string) => {
    if (!value) {
        return "";
    }
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const parsed = match
        ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
        : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
        return value;
    }
    return parsed.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
    });
};

export function buildDateRangeLabel(session: SessionRecord | null) {
    if (session?.start_date && session?.end_date) {
        return `${formatMonthDay(session.start_date)} - ${formatMonthDay(session.end_date)
            }`;
    }
    if (session?.start_date) {
        return formatMonthDay(session.start_date);
    }
    return "Date range unavailable";
}

export function buildWeeksLabel(session: SessionRecord | null) {
    if (!session?.start_date || !session?.end_date) {
        return "";
    }
    const start = new Date(session.start_date);
    const end = new Date(session.end_date);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return "";
    }
    const startDate = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate(),
    );
    const endDate = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    if (endDate < startDate) {
        return "";
    }
    const days =
        Math.floor((endDate.getTime() - startDate.getTime()) / MS_PER_DAY) + 1;
    const weeks = Math.floor((days + 6) / 7);
    return `# of weeks ${weeks} classes`;
}

function parseDateOnly(value: string) {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
        return null;
    }
    const year = Number.parseInt(match[1], 10);
    const month = Number.parseInt(match[2], 10);
    const day = Number.parseInt(match[3], 10);
    if (
        !Number.isFinite(year) || !Number.isFinite(month) ||
        !Number.isFinite(day)
    ) {
        return null;
    }
    return new Date(Date.UTC(year, month - 1, day));
}

function formatDateOnly(value: Date) {
    return value.toISOString().slice(0, 10);
}

function observedCanadaDay(year: number) {
    const canadaDay = new Date(Date.UTC(year, 6, 1));
    const weekday = canadaDay.getUTCDay();
    if (weekday === 6) {
        return new Date(Date.UTC(year, 6, 3));
    }
    if (weekday === 0) {
        return new Date(Date.UTC(year, 6, 2));
    }
    return canadaDay;
}

function firstMondayOfAugust(year: number) {
    const augustFirst = new Date(Date.UTC(year, 7, 1));
    const weekday = augustFirst.getUTCDay();
    const offset = weekday === 0 ? 1 : weekday === 1 ? 0 : 8 - weekday;
    return new Date(Date.UTC(year, 7, 1 + offset));
}

function isMiniSessionHoliday(value: Date) {
    const year = value.getUTCFullYear();
    const iso = formatDateOnly(value);
    return iso === formatDateOnly(observedCanadaDay(year)) ||
        iso === formatDateOnly(firstMondayOfAugust(year));
}

export function getMiniSessionLessonDay(
    startDate: string,
    now = new Date(),
    endDate?: string | null,
) {
    const start = parseDateOnly(startDate);
    const current = parseDateOnly(getTorontoDate(now));
    const end = endDate ? parseDateOnly(endDate) : null;
    if (!start || !current) {
        return null;
    }

    let effectiveEnd = current;
    if (end && end.getTime() < effectiveEnd.getTime()) {
        effectiveEnd = end;
    }
    if (effectiveEnd.getTime() < start.getTime()) {
        return 1;
    }

    let lessonDay = 0;
    for (
        let cursor = new Date(start);
        cursor.getTime() <= effectiveEnd.getTime();
        cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
        const weekday = cursor.getUTCDay();
        if (weekday === 0 || weekday === 6) {
            continue;
        }
        if (isMiniSessionHoliday(cursor)) {
            continue;
        }
        lessonDay += 1;
    }

    return lessonDay > 0 ? lessonDay : 1;
}

export function buildMasterlistProgressLabel(
    session: SessionRecord | null,
    selectedDay: string | null,
    now = new Date(),
) {
    const day = selectedDay || session?.session_day || "";
    if (!isMiniSessionDay(day)) {
        return "";
    }
    if (!session?.start_date) {
        return "";
    }
    const lessonDay = getMiniSessionLessonDay(
        session.start_date,
        now,
        session.end_date,
    );
    if (!lessonDay) {
        return "";
    }
    return `Lesson Day ${lessonDay}`;
}

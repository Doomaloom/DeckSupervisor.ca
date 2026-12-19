import {
    fetchInstructorClasses, sessionsApi, type SwimmingCentre, type SwimmingSessionInstructor,
    type SwimmingClass, type SwimmingClassInput,
} from "../../lib/serverApi";
import { getSessionAccess } from "../session/sessionAccess";
import { matchLocalCsvToSessions, normalizeEventId, validateRosterReplacement } from "./csvUtils";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";

type Current = Awaited<ReturnType<typeof sessionsApi.current>>;
type ActiveClass = SwimmingClass & { id: string };

export function resolveCentre(candidate: CsvSessionCandidate, centres: SwimmingCentre[]) {
    const normalize = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
    const location = normalize(candidate.location);
    const exact = centres.filter(c => normalize(c.name) === location);
    const possible = exact.length ? exact : centres.filter(c =>
        location && normalize(c.name) && location.includes(normalize(c.name)));
    return possible.length === 1 ? possible[0].id : "";
}

export function weekday(day: string) {
    const index = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].indexOf(day);
    if (index === -1) throw new Error("Use a CSV for a single weekday to create a session.");
    return index + 1;
}

function indexClasses(classes: SwimmingClass[]) {
    const byCode = new Map<string, ActiveClass>();
    for (const cls of classes) {
        if (cls.active === false) continue;
        const key = normalizeEventId(cls.code);
        if (!cls.id || !key || byCode.has(key)) throw new Error("Check the class codes in this session. Each code must identify one class.");
        byCode.set(key, { ...cls, id: cls.id });
    }
    return byCode;
}

function blankSlots(instructors: SwimmingSessionInstructor[]) {
    return instructors.filter(i => i.active !== false && !i.account_id && !i.display_name.trim());
}

// Reserve all existing assignments first. Newly imported classes may share
// blank slots across consecutive lessons, never a linked person's assignment.
export function planClasses(rosters: ClassRoster[], classes: SwimmingClass[], instructors: SwimmingSessionInstructor[]) {
    validateRosterReplacement(rosters);
    const current = indexClasses(classes);
    const incoming = new Set(rosters.map(r => normalizeEventId(r.code)));
    const missing = [...current.values()].filter(c => !incoming.has(normalizeEventId(c.code)));
    if (!rosters.length) throw new Error("No classes were found in the CSV.");
    if (rosters.length > 200) throw new Error("A session can have up to 200 classes.");
    let changed = missing.length > 0;
    const rows = rosters.map((r): SwimmingClassInput => {
        const old = current.get(normalizeEventId(r.code));
        const [start, end] = r.time.split("-");
        const level = r.serviceName.trim() || old?.level;
        if (!level || !start || !end || start >= end) throw new Error("Check the service name and start and end times for each class.");
        if (!old || old.level !== level || old.start_time.slice(0, 5) !== start || old.end_time.slice(0, 5) !== end) changed = true;
        return {
            code: old?.code ?? r.code, level, start_time: start, end_time: end,
            pool_id: old?.pool_id ?? null, session_instructor_id: old?.session_instructor_id ?? "",
        };
    });
    const slots = blankSlots(instructors).map(i => i.id);
    const extra: string[] = [];
    for (const row of [...rows].sort((a,b) => a.start_time.localeCompare(b.start_time))) {
        if (row.session_instructor_id) continue;
        const free = slots.find(id => !rows.some(other => other.session_instructor_id === id &&
            row.start_time < other.end_time && row.end_time > other.start_time));
        if (free) row.session_instructor_id = free;
        else {
            row.session_instructor_id = "new-" + extra.length;
            slots.push(row.session_instructor_id);
            extra.push(row.session_instructor_id);
        }
    }
    if (extra.length + instructors.length > 100) throw new Error("A session can have up to 100 instructor slots.");
    return { rows, extra, changed, missing };
}

async function syncClasses(detail: Current, rosters: ClassRoster[], check: () => void) {
    const { session, classes } = detail;
    const instructors = detail.instructors.filter(i => i.active !== false);
    const { rows, extra, changed, missing } = planClasses(rosters, classes, instructors);
    if (!changed) return [...indexClasses(classes).values()];
    if (detail.access.mode === "covering") throw new Error("Ask the session supervisor to update the class schedule before importing.");
    if (missing.length && !window.confirm(
        "This CSV omits " + missing.length + " active class(es): " + missing.map(c => c.code).join(", ") +
        ". Replacing the session will remove them from the active roster. Continue only if this file covers the complete session.",
    )) throw new Error("Import cancelled. Upload the complete CSV to keep all classes.");
    check();
    let revision = session.revision;
    const start = rows.map(row => row.start_time).sort()[0];
    const end = rows.map(row => row.end_time).sort().reverse()[0];
    if (session.start_time && session.end_time &&
        (start < session.start_time.slice(0, 5) || end > session.end_time.slice(0, 5))) {
        const extended = await sessionsApi.update(session.id, {
            start_time: start < session.start_time.slice(0, 5) ? start : session.start_time,
            end_time: end > session.end_time.slice(0, 5) ? end : session.end_time,
            expected_revision: revision,
        });
        check();
        revision = extended.session.revision;
    }
    if (extra.length) {
        const first = Math.max(-1, ...instructors.map(i => i.position)) + 1;
        const response = await sessionsApi.replaceInstructors(session.id, [
            ...instructors.map(({ id, display_name, position }) => ({ id, display_name, position })),
            ...extra.map((_, i) => ({ display_name: "", position: first + i })),
        ], revision);
        check();
        const added = blankSlots(response.instructors).filter(i => !instructors.some(old => old.id === i.id));
        if (added.length !== extra.length || response.revision === undefined) throw new Error("Instructor slots changed. Reload this session and try again.");
        for (const row of rows) {
            const index = extra.indexOf(row.session_instructor_id);
            if (index >= 0) row.session_instructor_id = added[index].id;
        }
        revision = response.revision;
    }
    const saved = await sessionsApi.replaceClasses(session.id, rows, revision);
    check();
    const result = indexClasses(saved.classes);
    if (rows.some(r => !result.has(normalizeEventId(r.code)))) throw new Error("Some classes were not saved. Reload this session and try again.");
    return [...result.values()];
}

export async function prepareSessionImport(
    sessionId: string, rosters: ClassRoster[], isCurrent: () => boolean,
    options: { candidate?: CsvSessionCandidate; supervisorOnly?: boolean; expectedRevision?: number; canSupervise?: boolean; canTeach?: boolean } = {},
) {
    const detail = await sessionsApi.current(sessionId);
    const { session, access } = detail;
    const authority = () => getSessionAccess({ ...session, ...access, access: access.mode });
    const supervisor = authority().canReadReports;
    const check = () => {
        if (!isCurrent() || session.id !== sessionId || session.archived_at ||
            (supervisor ? !authority().canReadReports || options.canSupervise === false
                : !authority().canWriteNotes || options.supervisorOnly || options.canTeach === false)) {
            throw new Error("This session is no longer available for import. Check your access and try again.");
        }
    };
    check();
    if (options.expectedRevision !== undefined && session.revision !== options.expectedRevision) {
        throw new Error("The session changed. Reopen the CSV to load the latest schedule.");
    }
    if (options.candidate && !matchLocalCsvToSessions([options.candidate], [{ ...session, classes: [...indexClasses(detail.classes).values()] }])[0].matchedSession) {
        throw new Error("No classes in this file match the current session schedule.");
    }
    if (supervisor) {
        const serverClasses = await syncClasses(detail, rosters, check);
        return { serverClasses, rosters, supervisor, check };
    }
    const assigned = await fetchInstructorClasses(sessionId);
    check();
    const ids = new Set(assigned.classes.filter(cls => cls.session_id === sessionId).map(cls => cls.id));
    const allowed = [...indexClasses(detail.classes).values()].filter(cls => ids.has(cls.id));
    const codes = new Set(allowed.map(cls => normalizeEventId(cls.code)));
    const own = rosters.filter(r => codes.has(normalizeEventId(r.code)));
    if (!own.length) throw new Error("No classes in this file match your teaching assignments.");
    validateRosterReplacement(own);
    return { serverClasses: allowed, rosters: own, supervisor, check };
}

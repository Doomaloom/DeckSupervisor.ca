import {
    fetchInstructorClasses, sessionsApi, type SwimmingCentre, type SwimmingSessionInstructor,
    type SwimmingClass, type SwimmingClassInput, type CsvSchedule, type SwimmingSession,
} from "../../lib/serverApi";
import { getSessionRole } from "../session/sessionAccess";
import { notifySessionDataWritten } from "../../lib/sessionDataEvents";
import { normalizeMatchKeyInput, normalizeEventId, validateRosterReplacement } from "./csvUtils";
import { canonicalName, validateCalendar, validateSelection } from "./importSelection";
import type { ClassRoster, CsvSessionCandidate } from "../../types/app";

type Current = Awaited<ReturnType<typeof sessionsApi.current>>;
type ActiveClass = SwimmingClass & { id: string };

export function validateBookedIdentities(rosters: ClassRoster[]) {
    validateRosterReplacement(rosters);
    for (const roster of rosters) {
        const booked = new Map<string, boolean>();
        for (const student of roster.students) {
            const key = normalizeMatchKeyInput(student.name, student.phone);
            if (booked.has(key) && (!student.waitlist || booked.get(key))) {
                throw new Error(`Class ${roster.code} has duplicate attendee identities involving a booking. Check names and phone numbers before importing.`);
            }
            booked.set(key, !student.waitlist);
        }
    }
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
    validateBookedIdentities(rosters);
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
        if (old && (old.start_time.slice(0, 5) !== start || old.end_time.slice(0, 5) !== end)) {
            throw new Error("This CSV changes existing lesson times. Check the schedule before importing.");
        }
        if (!old || old.level !== level) changed = true;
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

async function syncClasses(detail: Current, plan: ReturnType<typeof planClasses>, check: () => void, onSlots?: (ids: string[]) => void) {
    const { session, classes } = detail;
    const instructors = detail.instructors.filter(i => i.active !== false);
    const { rows, extra, changed } = plan;
    check();
    let revision = session.revision;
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
        onSlots?.(added.map(row => row.id));
        revision = response.revision;
    }
    const saved = changed ? await sessionsApi.replaceClasses(session.id, rows, revision) : { classes, revision };
    check();
    const result = indexClasses(saved.classes);
    if (rows.some(r => !result.has(normalizeEventId(r.code)))) throw new Error("Some classes were not saved. Reload this session and try again.");
    // Retry even if an earlier attempt already wrote the unchanged classes.
    await sessionsApi.csvLessons(session.id, saved.revision);
    check();
    return { classes: [...result.values()], revision: saved.revision };
}

type Selection = {
    blocks: CsvSessionCandidate[];
    snapshot: CsvSchedule | SwimmingSession;
    createdDetail?: Current;
    centres: SwimmingCentre[];
    expectedRole?: "Instructor" | "Supervisor";
    onSlots?: (ids: string[]) => void;
    canSupervise?: boolean;
    canTeach?: boolean;
};

// This phase performs no writes. Full-time imports validate every selected
// block and gather all confirmations before committing the first session.
export async function prepareSessionImport(
    sessionId: string, rosters: ClassRoster[], isCurrent: () => boolean, options: Selection,
) {
    const detail = options.createdDetail ?? await sessionsApi.current(sessionId);
    const { session, access } = detail;
    const authority = () => getSessionRole({ ...session, ...access, access: access.mode });
    const role = authority();
    const supervisor = role === "Supervisor";
    const shared = access.mode === "responsible";
    const check = () => {
        if (!isCurrent()) throw new Error("The workspace changed. Reopen the CSV and try again.");
        if (options.expectedRole && options.expectedRole !== role) {
            notifySessionDataWritten("share");
            throw new Error("Your role changed. Reopen this session from Home before importing.");
        }
        if (session.id !== sessionId || session.archived_at || authority() !== role ||
            (supervisor ? options.canSupervise === false : role !== "Instructor" || options.canTeach === false)) {
            notifySessionDataWritten("share");
            throw new Error("This session is no longer available for roster import. Check your access and try again.");
        }
    };
    check();
    const { snapshot, blocks, centres } = options;
    if (!snapshot.revision || session.revision !== snapshot.revision || snapshot.id !== session.id ||
        snapshot.centre_id !== session.centre_id || !blocks.length ||
        (snapshot.centre_name && session.centre_name && canonicalName(snapshot.centre_name) !== canonicalName(session.centre_name))) {
        throw new Error("The session changed. Reopen the CSV to load the latest schedule.");
    }
    const classes = [...indexClasses(detail.classes).values()];
    const verified = { ...session, centre_name: session.centre_name || snapshot.centre_name, classes };
    for (const candidate of blocks) validateSelection(candidate, verified, centres);
    check();
    if (shared) {
        validateCalendar(session.start_date, session.end_date, session.weekday);
        const plan = planClasses(rosters, classes, detail.instructors.filter(i => i.active !== false));
        if (plan.missing.length && !window.confirm(
            "This CSV omits " + plan.missing.length + " active class(es): " + plan.missing.map(c => c.code).join(", ") +
            ". Replacing the session will remove them from the active roster. Continue only if this file covers the complete session.",
        )) throw new Error("Import cancelled. Upload the complete CSV to keep all classes.");
        check();
        return { sessionId, supervisor, shared, check, rosters, apply: () => syncClasses(detail, plan, check, options.onSlots) };
    }
    let allowed = classes;
    if (!supervisor) {
        const assigned = await fetchInstructorClasses(sessionId);
        check();
        const ids = new Set(assigned.classes.filter(cls => cls.session_id === sessionId).map(cls => cls.id));
        allowed = classes.filter(cls => ids.has(cls.id));
    }
    const assignedClasses = indexClasses(allowed);
    const own = rosters.filter(r => {
        const cls = assignedClasses.get(normalizeEventId(r.code));
        if (!cls) return false;
        if (r.time !== cls.start_time.slice(0, 5) + "-" + cls.end_time.slice(0, 5)) {
            throw new Error("Class times differ from your assignment. Check the export before importing.");
        }
        return true;
    });
    if (!own.length) throw new Error("No classes in this file match your current assignments or coverage.");
    validateRosterReplacement(own);
    return { sessionId, supervisor, shared, check, rosters: own, apply: async () => ({ classes: allowed, revision: session.revision }) };
}

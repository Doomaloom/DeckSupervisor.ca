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

// ResolveRosterBatch checks every input row, including duplicates, before
// withholding ambiguous matches. Its internal 200-key chunks aren't a CSV limit.
const MAX_CLASS_ROWS = 500;
const MAX_CLASS_ENROLMENTS = 300;

function validateMatchRows(rosters: ClassRoster[]) {
    for (const roster of rosters) {
        if (roster.students.length > MAX_CLASS_ROWS) {
            throw new Error(`Class ${roster.code} exceeds the limit of ${MAX_CLASS_ROWS} attendee rows, including waitlisted swimmers. Check the class code and export the complete roster again.`);
        }
    }
    validateRosterReplacement(rosters);
}

export function validateBookedIdentities(rosters: ClassRoster[]) {
    validateMatchRows(rosters);
    for (const roster of rosters) {
        const matches = new Map<string, "booked" | "waiting" | "ambiguous">();
        for (const student of roster.students) {
            const key = normalizeMatchKeyInput(student.name, student.phone);
            const previous = matches.get(key);
            if (previous && (!student.waitlist || previous === "booked")) {
                throw new Error(`Class ${roster.code} has duplicate attendee identities involving a booking. Check names and phone numbers before importing.`);
            }
            matches.set(key, previous ? "ambiguous" : student.waitlist ? "waiting" : "booked");
        }
        // register_enrolments needs one enrolment for each unambiguous key,
        // including waitlisted swimmers. Count after scanning the whole class.
        // Only the server can also account for enrolments from earlier files.
        const required = [...matches.values()].filter(match => match !== "ambiguous").length;
        if (required > MAX_CLASS_ENROLMENTS) {
            throw new Error(`Class ${roster.code} exceeds the limit of ${MAX_CLASS_ENROLMENTS} enrolments, including waitlisted swimmers. Check names and phone numbers before importing.`);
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
    const { rows, extra, changed } = plan;
    check();
    if (!changed) {
        // A previous import may have stopped after saving classes. The
        // registration request repairs any missing lessons before saving.
        return { classes: [...indexClasses(classes).values()], revision: session.revision, repairLessons: true };
    }
    const saved = await sessionsApi.saveCsvSchedule(session.id, rows, extra.length, session.revision);
    check();
    const slots = saved.slot_ids;
    if (!Array.isArray(slots) || slots.length !== extra.length || new Set(slots).size !== extra.length ||
        slots.some(id => !id || detail.instructors.some(old => old.id === id))) {
        throw new Error("Instructor slots changed. Reload this session and try again.");
    }
    const resolved = new Map(extra.map((key, index) => [key, slots[index]]));
    const result = indexClasses(saved.classes);
    if (result.size !== rows.length || rows.some(r => result.get(normalizeEventId(r.code))?.session_instructor_id !==
        (resolved.get(r.session_instructor_id) ?? r.session_instructor_id))) {
        throw new Error("Some classes were not saved. Reload this session and try again.");
    }
    if (slots.length) onSlots?.(slots);
    return { classes: [...result.values()], revision: saved.revision, repairLessons: false };
}

type Selection = {
    blocks: CsvSessionCandidate[];
    snapshot: CsvSchedule | SwimmingSession;
    // Fresh current-session or creation response from this import operation.
    verifiedDetail?: Current;
    signal?: AbortSignal;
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
    const detail = options.verifiedDetail ?? await sessionsApi.current(sessionId, options.signal);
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
    let allowed;
    if (supervisor) {
        allowed = classes.filter(cls => cls.supervisor_covered === true);
    } else if (classes.every(cls => typeof cls.assigned === "boolean")) {
        allowed = classes.filter(cls => cls.assigned);
    } else {
        // Older session responses did not include assignment flags.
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
    // Private imports only match existing enrolments. Unassigned rows are
    // never sent, and unmatched or ambiguous names can stay on this device.
    validateMatchRows(own);
    return { sessionId, supervisor, shared, check, rosters: own, apply: async () => ({ classes: allowed, revision: session.revision, repairLessons: false }) };
}

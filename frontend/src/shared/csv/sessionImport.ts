import {
    fetchInstructorClasses, sessionsApi, type SwimmingCentre, type SwimmingSessionInstructor,
    type SwimmingClass, type SwimmingClassInput, type CsvSchedule, type SwimmingSession,
} from "../../lib/serverApi";
import { resolveLock } from "../session/confirmedLocks";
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

function classFromRoster(roster: ClassRoster, existing?: ActiveClass): SwimmingClassInput {
    const [start, end] = roster.time.split("-");
    const level = roster.serviceName.trim() || existing?.level;
    if (!level || !start || !end || start >= end) {
        throw new Error("Check the service name and start and end times for each class.");
    }
    if (existing && (existing.start_time.slice(0, 5) !== start || existing.end_time.slice(0, 5) !== end)) {
        throw new Error("This CSV changes existing lesson times. Check the schedule before importing.");
    }
    return {
        code: existing?.code ?? roster.code, level, start_time: start, end_time: end,
        pool_id: existing?.pool_id ?? null, session_instructor_id: existing?.session_instructor_id ?? "",
    };
}

// Use the same assignments for the supervisor's preview and the creation request.
export function schematicAssignments(rosters: ClassRoster[], columns: { codes: string[] }[]) {
    const slotByCode = new Map<string, string>();
    const extra = columns.map(({ codes }, index) => {
        const slot = "new-" + index;
        for (const code of codes) slotByCode.set(code, slot);
        return slot;
    });
    const blankCodes: string[] = [];
    const overlaps = new Set<string>();
    const latest = new Map<string, { code: string; end: string }>();
    // Roster times are normalized to HH:mm-HH:mm. Track the latest end in
    // each column so a long lesson spanning several shorter ones is reported.
    for (const { code, time } of [...rosters].sort((a, b) => a.time.localeCompare(b.time))) {
        const slot = slotByCode.get(code);
        if (!slot) {
            blankCodes.push(code);
            continue;
        }
        const [start, end] = time.split("-");
        const previous = latest.get(slot);
        if (previous && previous.end > start) {
            overlaps.add(previous.code);
            overlaps.add(code);
        }
        if (!previous || end > previous.end) latest.set(slot, { code, end });
    }
    const conflict = overlaps.size
        ? `Overlapping classes (${[...overlaps].join(", ")}). Move them to separate instructor columns and upload again.`
        : "";
    return { slotByCode, extra, blankCodes, conflict };
}

function assignBlankSlots(
    rows: SwimmingClassInput[], instructors: SwimmingSessionInstructor[], schematic?: ReturnType<typeof schematicAssignments>,
) {
    const slots = instructors
        .filter(slot => slot.active !== false && !slot.account_id && !slot.display_name.trim())
        .map(slot => slot.id);
    // Keep unmatched lessons out of imported slots so linking an account
    // never grants an extra class.
    const extra = schematic?.extra ?? [];
    if (schematic) {
        if (schematic.conflict) throw new Error(schematic.conflict);
        for (const row of rows) row.session_instructor_id = schematic.slotByCode.get(row.code) ?? "";
    }
    // Allocate in time order while keeping the CSV order for the save. A later
    // lesson can already have a slot, so check every assignment for overlaps.
    const byStart = [...rows].sort((a, b) => a.start_time.localeCompare(b.start_time));
    for (const row of byStart) {
        if (row.session_instructor_id) continue;
        const busy = new Set(rows
            .filter(other => row.start_time < other.end_time && row.end_time > other.start_time)
            .map(other => other.session_instructor_id));
        const free = slots.find(id => !busy.has(id));
        if (free) {
            row.session_instructor_id = free;
            continue;
        }
        // The schedule API resolves new-N references in order. Consecutive
        // lessons can reuse the same reference before it has a permanent ID.
        const placeholder = "new-" + extra.length;
        row.session_instructor_id = placeholder;
        slots.push(placeholder);
        extra.push(placeholder);
    }
    if (extra.length + instructors.length > 100) throw new Error("A session can have up to 100 instructor slots.");
    return extra;
}

export function planClasses(
    rosters: ClassRoster[], classes: SwimmingClass[], instructors: SwimmingSessionInstructor[],
    columns: { codes: string[] }[] = [],
) {
    if (columns.length && (classes.length || instructors.length)) {
        throw new Error("Schematic import is only available for a new session.");
    }
    validateBookedIdentities(rosters);
    const current = indexClasses(classes);
    if (!rosters.length) throw new Error("No classes were found in the CSV.");
    if (rosters.length > 200) throw new Error("A session can have up to 200 classes.");

    const incoming = new Set(rosters.map(roster => normalizeEventId(roster.code)));
    const missing = [...current.values()].filter(cls => !incoming.has(normalizeEventId(cls.code)));
    let changed = missing.length > 0;
    const rows = rosters.map(roster => {
        const existing = current.get(normalizeEventId(roster.code));
        const row = classFromRoster(roster, existing);
        if (!existing || existing.level !== row.level) changed = true;
        if (existing?.requested_instructor_label &&
            resolveLock(existing.requested_instructor_label, instructors)?.id !== existing.session_instructor_id) {
            // Let the schedule transaction resolve this lock even on a roster-only refresh.
            changed = true;
        }
        return row;
    });
    const schematic = columns.length ? schematicAssignments(rosters, columns) : undefined;
    const extra = assignBlankSlots(rows, instructors, schematic);
    return { rows, extra, changed, missing };
}

export type ClassPlan = ReturnType<typeof planClasses>;

function verifySavedSchedule(
    { rows, extra }: ClassPlan,
    instructors: SwimmingSessionInstructor[],
    saved: Awaited<ReturnType<typeof sessionsApi.saveCsvSchedule>>,
    currentRoster: SwimmingSessionInstructor[],
) {
    const slots = saved.slot_ids;
    if (!Array.isArray(slots) || slots.length !== extra.length || new Set(slots).size !== extra.length ||
        slots.some(id => !id || instructors.some(old => old.id === id))) {
        throw new Error("Instructor slots changed. Reload this session and try again.");
    }
    // Provisional names are indexed by slot. Check the class assignments too
    // so an out-of-order response cannot attach names to the wrong lessons.
    const slotIds = new Map(extra.map((placeholder, index) => [placeholder, slots[index]]));
    const byCode = indexClasses(saved.classes);
    const assignmentMatches = (row: SwimmingClassInput) => {
        const expected = slotIds.get(row.session_instructor_id) ?? row.session_instructor_id;
        const cls = byCode.get(normalizeEventId(row.code));
        // The server can split a provisional slot for consecutive classes
        // locked to different instructors. Verify the resulting identity.
        if (cls?.requested_instructor_label) {
            const slot = resolveLock(cls.requested_instructor_label, currentRoster);
            return !!slot?.id && cls.session_instructor_id === slot.id;
        }
        return cls?.session_instructor_id === expected;
    };
    if (byCode.size !== rows.length || !rows.every(assignmentMatches)) {
        throw new Error("Some classes were not saved. Reload this session and try again.");
    }
    return [...byCode.values()];
}

// A combined creation has already saved the lessons. Verify its provisional
// assignments before passing on draft names or registering any swimmers.
function initialSchedule(detail: Current, plan: ClassPlan, slots: string[]) {
    const { instructors, session } = detail;
    const revision = session.revision;
    const classes = verifySavedSchedule(plan, [], { classes: detail.classes, slot_ids: slots, revision }, instructors);
    const locked = new Set(classes.filter(cls => cls.requested_instructor_label).map(cls => cls.session_instructor_id));
    const validSlots = new Set(instructors.map(i => i.id));
    if (validSlots.size !== instructors.length || slots.some(id => !validSlots.has(id)) ||
        instructors.some(i => !i.active || i.account_id ||
        (!locked.has(i.id) && (i.display_name || !slots.includes(i.id))))) {
        throw new Error("The new instructor slots changed. Reload this session before continuing.");
    }
    const expected = new Map(plan.rows.map(row => [normalizeEventId(row.code), row]));
    for (const cls of classes) {
        const row = expected.get(normalizeEventId(cls.code));
        if (!row || row.level !== cls.level || row.start_time !== cls.start_time.slice(0, 5) || row.end_time !== cls.end_time.slice(0, 5)) {
            throw new Error("The saved class schedule differs from this CSV. Check the session on Home.");
        }
    }
    return { classes, revision, repairLessons: false };
}

async function syncClasses(detail: Current, plan: ClassPlan, check: () => void, onSlots?: (ids: string[]) => void) {
    const { session } = detail;
    check();
    if (!plan.changed) {
        // A previous import may have stopped after saving classes. The
        // registration request repairs any missing lessons before saving.
        return { classes: [...indexClasses(detail.classes).values()], revision: session.revision, repairLessons: true };
    }
    const saved = await sessionsApi.saveCsvSchedule(session.id, plan.rows, plan.extra.length, session.revision);
    check();
    let roster = detail.instructors;
    if (saved.classes.some(cls => cls.requested_instructor_label)) {
        const snapshot = await sessionsApi.current(session.id);
        check();
        const current = indexClasses(snapshot.classes);
        if (snapshot.session.id !== session.id || snapshot.session.revision !== saved.revision ||
            snapshot.access.mode !== "responsible" || saved.classes.some(row => {
                const cls = current.get(normalizeEventId(row.code));
                return !cls || cls.id !== row.id || cls.session_instructor_id !== row.session_instructor_id ||
                    (cls.requested_instructor_label ?? "") !== (row.requested_instructor_label ?? "");
            })) {
            throw new Error("The schedule changed. Reload to verify the locked instructors.");
        }
        roster = snapshot.instructors;
    }
    const classes = verifySavedSchedule(plan, detail.instructors, saved, roster);
    if (saved.slot_ids.length) onSlots?.(saved.slot_ids);
    return { classes, revision: saved.revision, repairLessons: false };
}

type Selection = {
    blocks: CsvSessionCandidate[];
    snapshot: CsvSchedule | SwimmingSession;
    // Fresh current-session or creation response from this import operation.
    verifiedDetail?: Current;
    initialPlan?: ClassPlan;
    signal?: AbortSignal;
    centres: SwimmingCentre[];
    expectedRole?: "Instructor" | "Supervisor";
    onSlots?: (ids: string[]) => void;
    canSupervise?: boolean;
    canTeach?: boolean;
};

function importAccess(
    sessionId: string, { session, access }: Current, isCurrent: () => boolean, options: Selection,
) {
    // Coverage can expire while a confirmation is open or a save is in flight.
    const currentRole = () => getSessionRole({ ...session, ...access, access: access.mode });
    const role = currentRole();
    const supervisor = role === "Supervisor";
    function check() {
        if (!isCurrent()) throw new Error("The workspace changed. Reopen the CSV and try again.");
        if (options.expectedRole && options.expectedRole !== role) {
            notifySessionDataWritten("share");
            throw new Error("Your role changed. Reopen this session from Home before importing.");
        }
        const allowed = supervisor
            ? options.canSupervise !== false
            : role === "Instructor" && options.canTeach !== false;
        if (!allowed || session.id !== sessionId || session.archived_at || currentRole() !== role) {
            notifySessionDataWritten("share");
            throw new Error("This session is no longer available for roster import. Check your access and try again.");
        }
    }
    // A covering supervisor may load private rosters. Only the responsible
    // supervisor can replace the shared schedule and register swimmers.
    return { supervisor, shared: access.mode === "responsible", check };
}

function validateSelectedSchedule({ session, classes }: Current, { snapshot, blocks, centres }: Selection) {
    const renamed = snapshot.centre_name && session.centre_name &&
        canonicalName(snapshot.centre_name) !== canonicalName(session.centre_name);
    if (!snapshot.revision || session.revision !== snapshot.revision || snapshot.id !== session.id ||
        snapshot.centre_id !== session.centre_id || !blocks.length || renamed) {
        throw new Error("The session changed. Reopen the CSV to load the latest schedule.");
    }
    const active = [...indexClasses(classes).values()];
    const verified = { ...session, centre_name: session.centre_name || snapshot.centre_name, classes: active };
    for (const candidate of blocks) validateSelection(candidate, verified, centres);
    return active;
}

function assignedRosters(rosters: ClassRoster[], allowed: ActiveClass[]) {
    const assigned = indexClasses(allowed);
    const own = rosters.filter(roster => {
        const cls = assigned.get(normalizeEventId(roster.code));
        if (!cls) return false;
        if (roster.time !== cls.start_time.slice(0, 5) + "-" + cls.end_time.slice(0, 5)) {
            throw new Error("Class times differ from your assignment. Check the export before importing.");
        }
        return true;
    });
    if (!own.length) throw new Error("No classes in this file match your current assignments or coverage.");
    // Private imports only match existing enrolments. Unassigned rows are
    // never sent, and unmatched or ambiguous names can stay on this device.
    validateMatchRows(own);
    return own;
}

// This phase performs no writes. Full-time imports validate every selected
// block and gather all confirmations before committing the first session.
export async function prepareSessionImport(
    sessionId: string, rosters: ClassRoster[], isCurrent: () => boolean, options: Selection,
) {
    const detail = options.verifiedDetail ?? await sessionsApi.current(sessionId, options.signal);
    const { session } = detail;
    const { supervisor, shared, check } = importAccess(sessionId, detail, isCurrent, options);
    check();
    const classes = validateSelectedSchedule(detail, options);
    check();

    if (shared) {
        validateCalendar(session.start_date, session.end_date, session.weekday);
        const slots = detail.initial_slots;
        if (options.initialPlan && slots) {
            const schedule = initialSchedule(detail, options.initialPlan, slots);
            const apply = async () => {
                check();
                options.onSlots?.(slots);
                return schedule;
            };
            return { sessionId, supervisor, shared, check, rosters, apply };
        }
        // Servers without combined creation save the same plan in a second request.
        // Do not attach imported names if someone has already edited the new session.
        if (options.initialPlan && (classes.length || detail.instructors.length)) {
            throw new Error("The new schedule changed. Reopen this session before continuing.");
        }
        const plan = options.initialPlan ?? planClasses(rosters, classes, detail.instructors.filter(i => i.active !== false));
        if (plan.missing.length && !window.confirm(
            "This CSV omits " + plan.missing.length + " active class(es): " + plan.missing.map(c => c.code).join(", ") +
            ". Replacing the session will remove them from the active roster. Continue only if this file covers the complete session.",
        )) throw new Error("Import cancelled. Upload the complete CSV to keep all classes.");
        check();
        return { sessionId, supervisor, shared, check, rosters, apply: () => syncClasses(detail, plan, check, options.onSlots) };
    }
    let allowed: ActiveClass[];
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
    return {
        sessionId, supervisor, shared, check,
        rosters: assignedRosters(rosters, allowed),
        apply: async () => ({ classes: allowed, revision: session.revision, repairLessons: false }),
    };
}

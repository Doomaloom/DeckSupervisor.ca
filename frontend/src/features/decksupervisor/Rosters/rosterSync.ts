import type { SetupSnapshot } from "../../../lib/api/sessions/setup";
import { enrolmentsApi } from "../../../lib/serverApi";
import { isTransportFailure } from "../../../lib/http/request";
import type { prepareSessionImport } from "../../../shared/csv/sessionImport";
import { normalizeEventId, validateRosterReplacement } from "../../../shared/csv/csvUtils";
import { withRosterWrite } from "./privateStudents";
import { isPrivateLesson, retainFamilyMembers } from "../../../shared/rosters/privateStudents";
import { beginRosterImport, type StoredRosterPayload } from "../../../shared/rosters/privateRoster";
import { registerWorkspaceClass, type PrivateWorkspaceContextValue } from "../../../app/providers/PrivateWorkspaceContext";
import type { RecordHandle } from "../../../platform/private-workspace";
import type { ClassRoster } from "../../../types/app";
import type { EnrolmentReviewBannerItem, RosterStudent, ServerClassMeta } from "./types";
import {
    buildRosterCommit,
    prepareClassRegistration,
    reconcileRegistrations,
    type RegisteredClass,
} from "./rosterRegistration";

export { handoffClassesToStudents, loadRostersFromWorkspace } from "../../../shared/rosters/privateRoster";
export type { HandoffClassSnapshot, StoredRosterPayload } from "../../../shared/rosters/privateRoster";
export type { ServerClassMeta } from "./types";
export { applyLevelEditsToStudents, isValidCustomRosterLabel } from "./rosterLevels";

// Schedule changes can succeed before the private roster is saved. Leave
// the import marker in place on failure so the old roster cannot look current.
export async function commitCsvImport(
    prepared: Awaited<ReturnType<typeof prepareSessionImport>>,
    workspace: PrivateWorkspaceContextValue,
    includeSetup = false,
) {
    prepared.check();
    const { sessionId, rosters, shared } = prepared;
    let step = shared ? "scheduling lessons" : "checking access to assigned classes";
    const marker = beginRosterImport(sessionId);
    try {
        const { classes: serverClasses, revision: sessionRevision, repairLessons } = await prepared.apply();
        prepared.check();
        if (shared) step = "registering swimmers and saving print updates";
        const saved = await registerRostersInWorkspace({
            sessionId,
            sessionRevision,
            rosters,
            serverClasses,
            repairLessons,
            instructorOnly: !shared,
            includeSetup,
            // The file picker may have been rendered before unlock. putRoster
            // checks the live workspace and our operation token guards relocks.
            workspace: {
                putRoster: workspace.putRoster,
                prepareRosterKeys: workspace.prepareRosterKeys,
                isLocked: false,
            },
            previousMembers: () => marker.previousMembers({ ...workspace, isLocked: false }),
            shouldContinue: () => { prepared.check(); return true; },
            onStep: value => { step = value; },
        });
        prepared.check();
        marker.finish();
        return { ...saved, sessionRevision };
    } catch (error) {
        marker.fail();
        const conflict = (error as { status?: number })?.status === 409 ? "The roster changed during import. " : "";
        const reason = shared
            ? "Some schedule or registration changes may already be saved."
            : "Only currently assigned or covered classes can be loaded. The shared roster is unchanged.";
        const next = shared && isTransportFailure(error)
            ? " Reconnect and check the session and roster on Home before uploading again."
            : " Check access and upload the latest complete CSV again to finish.";
        throw new Error(conflict + "Import stopped while " + step + ". " + reason + next);
    }
}

type RegistrationOptions = {
    sessionId: string;
    rosters: ClassRoster[];
    serverClasses: ServerClassMeta[];
    workspace: Pick<PrivateWorkspaceContextValue, "putRoster" | "prepareRosterKeys" | "isLocked">;
    sessionRevision: number;
    repairLessons?: boolean;
    instructorOnly?: boolean;
    includeSetup?: boolean;
    onStep?: (step: string) => void;
    shouldContinue?: () => boolean;
    previousMembers?: () => Promise<RosterStudent[]>;
};

type RegistrationResult = {
    students: RosterStudent[];
    reviewItems: EnrolmentReviewBannerItem[];
    handle: RecordHandle | null;
    setup?: SetupSnapshot;
};

export async function registerRostersInWorkspace(options: RegistrationOptions): Promise<RegistrationResult> {
    const { sessionId, sessionRevision, workspace, includeSetup } = options;
    // Covering supervisors also use the instructor path. Only the responsible
    // supervisor can replace the shared roster and its print baseline.
    const matchOnly = options.instructorOnly ?? false;
    const assertCurrent = () => {
        if (options.shouldContinue && !options.shouldContinue()) {
            throw new Error("Roster import was cancelled because the workspace changed.");
        }
    };

    assertCurrent();
    const inputs = await prepareClasses(options, matchOnly, assertCurrent);
    const commit = matchOnly ? undefined : await buildRosterCommit(inputs, options.repairLessons ?? false);
    const classes = inputs.map(({ serverClass, matchKeys }) => ({
        class_id: serverClass.id,
        match_keys: matchKeys,
    }));

    assertCurrent();
    // Both requests check access independently. Wait for both, even on error,
    // so a retry cannot race a registration that is still committing. No
    // student data enters the workspace until we verify the matches below.
    const [registration, keys] = await Promise.allSettled([
        enrolmentsApi.resolveBatch(sessionId, classes, matchOnly, sessionRevision, commit, includeSetup),
        workspace.isLocked ? undefined : workspace.prepareRosterKeys?.(
            sessionId, matchOnly ? classes.map(row => row.class_id) : undefined,
        ),
    ]);
    if (registration.status === "rejected") throw registration.reason;
    assertCurrent();
    const response = registration.value;
    const rows = reconcileRegistrations(inputs, response.classes, matchOnly);
    if (!matchOnly && !response.revisions) throw new Error("Missing print revisions.");

    assertCurrent();
    const reviewItems = rows.flatMap(row => row.reviewItems);
    options.onStep?.("saving the private workspace");
    if (keys.status === "rejected") throw keys.reason;
    return withRosterWrite(sessionId, async () => {
        assertCurrent();
        if (options.previousMembers && options.rosters.some(roster => isPrivateLesson(roster.serviceName))) {
            const previous = await options.previousMembers();
            assertCurrent();
            for (const row of rows) {
                const registered: RosterStudent[] = [];
                row.students = retainFamilyMembers(row.students, previous.filter(member => member.class_id === row.id),
                    member => registered.push(member));
                if (matchOnly || !registered.length) continue;

                // Only the device can recognize a new CSV row with the same
                // name as an addition. Retire its manual ID, using the exact
                // revision written by this import to guard intervening edits.
                const before = response.classes.find(c => c.class_id === row.id)?.revision;
                if (before == null) throw new Error("Missing roster revision.");
                let revision = before + 1;
                for (const member of registered) {
                    if (!member.booking_id || !member.enrolment_id) continue;
                    assertCurrent();
                    const receipt = await enrolmentsApi.changeFamilyMember(row.id, revision, {
                        bookingId: member.booking_id, enrolmentId: member.enrolment_id, add: false,
                    });
                    assertCurrent();
                    revision = receipt.revision;
                }
            }
        }
        const students = rows.flatMap(row => row.students);
        let handle: RecordHandle | null = null;
        if (matchOnly) {
            handle = await saveAssignedClasses(sessionId, rows, workspace, assertCurrent);
        } else if (!workspace.isLocked) {
            handle = await workspace.putRoster(sessionId, {
                sessionId,
                updatedAt: Date.now(),
                printRevisions: response.revisions,
                loadedClassIds: rows.map(row => row.id),
                students,
                reviewItems,
            } satisfies StoredRosterPayload);
        }

        const setup = includeSetup && !matchOnly && handle
            ? verifiedSetup(response.setup, sessionId, sessionRevision)
            : undefined;
        return { students, reviewItems, handle, setup };
    });
}

function prepareClasses(options: RegistrationOptions, matchOnly: boolean, assertCurrent: () => void) {
    const { rosters, serverClasses } = options;
    validateRosterReplacement(rosters);
    const byCode = new Map<string, ServerClassMeta>();
    for (const serverClass of serverClasses) {
        const code = normalizeEventId(serverClass.code);
        if (code) byCode.set(code, serverClass);
    }
    const seen = new Set<string>();
    return mapClasses(rosters, assertCurrent, roster => {
        const serverClass = byCode.get(normalizeEventId(roster.code));
        if (!serverClass || seen.has(serverClass.id)) {
            throw new Error("Check the classes assigned to you before importing.");
        }
        seen.add(serverClass.id);
        return prepareClassRegistration(roster, serverClass, matchOnly);
    });
}

// Individual assignments can end independently, so each class has its own
// workspace record.
async function saveAssignedClasses(
    sessionId: string,
    rows: RegisteredClass[],
    workspace: RegistrationOptions["workspace"],
    assertCurrent: () => void,
) {
    const handles = await mapClasses(rows, assertCurrent, async ({ id, students, reviewItems }) => {
        registerWorkspaceClass(sessionId, id);
        return workspace.putRoster(id, {
            sessionId, updatedAt: Date.now(), students, reviewItems,
        } satisfies StoredRosterPayload);
    });
    return handles[handles.length - 1] ?? null;
}

// The setup check can reuse this response only for the exact session just saved.
// Returning undefined leaves navigation to perform its usual fresh read.
function verifiedSetup(setup: SetupSnapshot | undefined, sessionId: string, revision: number) {
    if (setup?.detail?.session?.id !== sessionId || !setup.progress) return undefined;
    const { session, access } = setup.detail;
    if (session.revision !== revision || session.archived_at || access?.mode !== "responsible") return undefined;
    return setup;
}

const MAX_CONCURRENT_CLASSES = 4;

// Stop taking new work on the first error, but let in-flight workspace writes
// finish before a retry can start. Store by index to preserve CSV order.
async function mapClasses<T, R>(
    classes: T[],
    assertCurrent: () => void,
    processClass: (item: T) => Promise<R>,
): Promise<R[]> {
    const results: R[] = [];
    let next = 0;
    let failure: { error: unknown } | undefined;
    async function worker() {
        try {
            while (!failure && next < classes.length) {
                assertCurrent();
                const index = next++;
                results[index] = await processClass(classes[index]);
            }
        } catch (error) {
            failure ??= { error };
        }
    }
    await Promise.all(Array.from({ length: Math.min(classes.length, MAX_CONCURRENT_CLASSES) }, worker));
    if (failure) throw failure.error;
    return results;
}

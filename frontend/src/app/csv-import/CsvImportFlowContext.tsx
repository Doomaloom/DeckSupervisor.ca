import { clearParticipantStorage } from "../../lib/storage/participantStorage";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ReactReduxContext } from "react-redux";
import { useLocation, useNavigate } from "react-router-dom";
import type { SetupSnapshot } from "../../lib/api/sessions/setup";
import type { AccountCapabilities } from "../../lib/serverApi";
import { usePageHandoff } from "../hooks/usePageHandoff";
import { useAuth } from "../providers/AuthContext";
import { useDay } from "../providers/DayContext";
import { usePrivateWorkspace } from "../providers/PrivateWorkspaceContext";
import { useCurrentTeam } from "../hooks/useCurrentTeam";
import { useCurrentTerm } from "../hooks/useCurrentTerm";
import {
    applyLocalInstructorsToRosters,
    storeProcessedRosters,
} from "../../shared/rosters/rosterProcessing";
import { setCsvImportDatasetForSession } from "../../lib/storage/csvImportDatasetStorage";
import {
    setExtractedClassesForScope,
    setExtractedClassesForSession,
} from "../../lib/storage/extractedClassesStorage";
import {
    applySchematicAssignments,
    getSessionTermLabel,
    hasSavedSchematicAssignments,
    type SavedSchematicAssignments,
    syncReportCardsForDay,
} from "../../lib/api/results/reportCardSync";
import {
    createSession,
    sessionsApi,
    type CsvSchedule,
    type SwimmingCentre,
    type SwimmingSessionDetail,
} from "../../lib/serverApi";
import {
    parseRosterCsvLocal,
    validateRosterReplacement,
} from "../../shared/csv/csvUtils";
import { StartingDraftContext, type StartingDraft } from "../../features/decksupervisor/Setup/StartingDraft";
import { planClasses, prepareSessionImport } from "../../shared/csv/sessionImport";
import { canCreateCsvSession } from "../../state/api/accounts/accountCapabilities";
import { commitCsvImport } from "../../features/decksupervisor/Rosters/v2RosterSync";
import { beginInstructorOpening, InstructorOpeningContext, type InstructorOpening } from "../../features/instructor/session/instructorOpening";
import { isTransportFailure } from "../../lib/http/request";
import { inspectSwimmingSessions, openSwimmingSession, swimmingSessionChoices } from "./swimmingCsv";
import { baseApi } from "../../state/api/baseApi";
import {
    analyzeCsvForScope,
    currentCsvIdentityEpoch,
    isSupersededCsvOperation,
    onCsvIdentitySweep,
} from "../../state/api/rosters/csvAnalysis";
import { loadSchematic } from "../../state/api/planning/schematicsLoader";
import { isSupersededRead } from "../../state/api/sessions/sessionsLoader";
import { useSessionLoaderScope, useSessionStoreView } from "../../state/api/sessions/sessionsScope";
import { normalizeSessionLocations } from "../../shared/session/sourceLocations";
import {
    getInstructorsForDay,
    getStudentsForDay,
    setStudentsForDay,
} from "../../lib/storage/storage";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { createGuestSessionFromCandidate, createLocalId } from "./guestCsvSession";
import type {
    ClassRoster,
    CsvMatchedSession,
    CsvSessionCandidate,
    ExtractedClass,
    InstructorEntry,
} from "../../types/app";
import CsvSessionImportModal from "./CsvSessionImportModal";
import { showAppNotice } from "../../lib/browser/appNotice";
import { trackUploadedRosters } from "../../lib/api/rosters/rosterPrintUpdates";

/**
 * Imports straight into one known session instead of asking which session to
 * use: the Instructor view passes its selected session. The CSV must contain
 * that session; nothing is created and the page stays where it is.
 */
export type CsvImportTarget = {
    sessionId: string;
    label?: string;
    expectedRole?: "Instructor" | "Supervisor";
    opensSession?: boolean;
    onImported?: () => void;
};

type CsvImportFlowContextValue = {
    takeImportedSetup?: (sessionId: string, account: AccountCapabilities) => SetupSnapshot | undefined;
    startingSetup?: StartingDraft;
    requestCsvFile: (target?: CsvImportTarget) => void;
};

type AnalyzedCsv = Pick<
    ModalState,
    "file" | "candidates" | "classesBySession" | "rostersByCandidate" | "centres"
>;

type CsvSessionRecord = NonNullable<CsvMatchedSession["session"]>;

type ModalState = {
    open: boolean;
    loading: boolean;
    processing: boolean;
    error: string;
    retryInspection?: () => void;
    file: File | null;
    candidates: CsvSessionCandidate[];
    classesBySession: Record<string, ExtractedClass[]>;
    rostersByCandidate: Record<string, ClassRoster[]>;
    heading?: string;
    centres?: SwimmingCentre[];
    startingSetup?: StartingDraft;
};

const CsvImportFlowContext = createContext<
    CsvImportFlowContextValue | undefined
>(undefined);

const emptyState: ModalState = {
    open: false,
    loading: false,
    processing: false,
    error: "",
    file: null,
    candidates: [],
    classesBySession: {},
    rostersByCandidate: {},
};

// The session read can settle before the CSV match. Keep its outcome local
// and let a missing or ambiguous match take precedence over a read error.
async function readTargetSession(id: string, signal: AbortSignal) {
    try {
        const detail = await sessionsApi.current(id, signal);
        if (detail?.session?.id !== id) throw new Error("The selected session changed. Reopen the CSV and try again.");
        return { detail };
    } catch (error) {
        return { error };
    }
}

// Error messages and payloads can carry roster rows or the file name, so only
// the error class name is ever written to the console.
function safeErrorName(error: unknown) {
    return error instanceof Error ? error.name : "UnknownError";
}

function buildInstructorUploadConfig(day: string): InstructorEntry[] {
    const config = getInstructorsForDay(day);
    if (!config) {
        return [];
    }

    const result: InstructorEntry[] = [];
    const count = Math.max(config.names.length, config.codes.length);
    for (let index = 0; index < count; index += 1) {
        const name = (config.names[index] ?? "").trim();
        const codes = (config.codes[index] ?? "").trim();
        if (!name || !codes) {
            continue;
        }
        result.push({ name, codes });
    }
    return result;
}

function getCandidateExtractedClasses(
    classesBySession: Record<string, ExtractedClass[]>,
    candidate: CsvSessionCandidate,
) {
    const merged: ExtractedClass[] = [];
    const seen = new Set<string>();
    candidate.sourceSessionKeys.forEach((sessionKey) => {
        (classesBySession[sessionKey] ?? []).forEach((classEntry) => {
            const key = [
                classEntry.courseCode.trim(),
                classEntry.location.trim().toLowerCase(),
                classEntry.startTime24.trim(),
                classEntry.endTime24.trim(),
            ].join("|");
            if (seen.has(key)) {
                return;
            }
            seen.add(key);
            merged.push(classEntry);
        });
    });
    return merged;
}

export function CsvImportFlowProvider(
    { children }: { children: React.ReactNode },
) {
    const navigate = useNavigate();
    const pageKey = useLocation().key;
    const { accountType, isGuest, user, capabilities, workflowCapabilities, loading } = useAuth();
    const privateWorkspace = usePrivateWorkspace();
    const canCreate = !!user && capabilities?.accountId === user.id && canCreateCsvSession(capabilities);
    const { setSelectedDay } = useDay();
    const { currentTeamId } = useCurrentTeam(capabilities === undefined && accountType != null);
    const { currentTerm } = useCurrentTerm();
    const store = useContext(ReactReduxContext)?.store;
    const storeView = useSessionStoreView();
    const scopeOf = useSessionLoaderScope(user?.id);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [state, setState] = useState<ModalState>(emptyState);
    const handoff = useRef<StartingDraft | null>(null);
    const imported = usePageHandoff<{ account: AccountCapabilities; setup: SetupSnapshot }>();
    const instructorOpening = usePageHandoff<InstructorOpening>();
    const takeImportedSetup = useCallback((sessionId: string, account: AccountCapabilities) => {
        const pending = imported.take();
        if (pending?.account === account && pending.setup.detail.session.id === sessionId) return pending.setup;
    }, [imported]);
    const targetRef = useRef<CsvImportTarget | null>(null);
    const opSeqRef = useRef(0);
    const analyzeAbortRef = useRef<AbortController | null>(null);
    const pendingTarget = useRef<AbortController | null>(null);
    const mountedRef = useRef(true);
    const directoryRef = useRef<SwimmingCentre[]>([]);
    const matchedV2SessionsRef = useRef<CsvSchedule[]>([]);

    // Cancel superseded reads. Writes finish on the server, so their results
    // also need the identity and operation checks before updating this page.
    function startCsvOperation() {
        analyzeAbortRef.current?.abort();
        const controller = new AbortController();
        analyzeAbortRef.current = controller;
        const sequence = ++opSeqRef.current;
        const identity = currentCsvIdentityEpoch();
        const isCurrent = () =>
            mountedRef.current &&
            sequence === opSeqRef.current &&
            identity === currentCsvIdentityEpoch();
        return { controller, isCurrent };
    }

    const resetOnIdentityChange = () => {
        handoff.current = null;
        imported.clear();
        instructorOpening.clear();
        opSeqRef.current += 1;
        analyzeAbortRef.current?.abort();
        analyzeAbortRef.current = null;
        targetRef.current = null;
        matchedV2SessionsRef.current = [];
        if (mountedRef.current) {
            setState(emptyState);
        }
    };

    useEffect(() => privateWorkspace.onClear?.(resetOnIdentityChange), [privateWorkspace.onClear, privateWorkspace.workspace]);

    const identityMarker = `${storeView.generation}:${user?.id ?? ""}:${isGuest ? "guest" : "auth"}`;
    const previousIdentityRef = useRef(identityMarker);
    useEffect(() => {
        if (previousIdentityRef.current !== identityMarker) {
            previousIdentityRef.current = identityMarker;
            resetOnIdentityChange();
        }
    }, [identityMarker]);

    useEffect(() => {
        mountedRef.current = true;
        const offSweep = onCsvIdentitySweep(() => {
            clearParticipantStorage();
            resetOnIdentityChange();
        });
        return () => {
            mountedRef.current = false;
            opSeqRef.current += 1;
            analyzeAbortRef.current?.abort();
            analyzeAbortRef.current = null;
            offSweep();
        };
    }, []);

    const closeModal = useCallback(() => {
        opSeqRef.current += 1;
        analyzeAbortRef.current?.abort();
        analyzeAbortRef.current = null;
        setState(emptyState);
    }, []);

    // This provider survives navigation. A read started for a previously
    // selected screen or unlocked workspace must never start a write there.
    useLayoutEffect(() => {
        if (pendingTarget.current && pendingTarget.current === analyzeAbortRef.current) closeModal();
    }, [pageKey, identityMarker, privateWorkspace.workspace, privateWorkspace.accountId, privateWorkspace.isLocked,
        loading, capabilities?.accountId, canCreate, workflowCapabilities?.instructor, closeModal]);

    const requestCsvFile = (target?: CsvImportTarget) => {
        imported.clear();
        instructorOpening.clear();
        // Buttons may hand over their click event; only a real target counts.
        targetRef.current = typeof target?.sessionId === "string" && target.sessionId
            ? target
            : null;
        if (capabilities === undefined && accountType === "full_time" && !currentTeamId) {
            showAppNotice(
                "Select a team before uploading a roster CSV.",
                "error",
            );
            return;
        }
        inputRef.current?.click();
    };

    const inspectCsv = async (file: File, target = targetRef.current) => {
        const heading = target
            ? `Loading the roster for ${target.label || "this session"}`
            : undefined;
        const operation = startCsvOperation();
        const { controller, isCurrent } = operation;
        // A verified Home card or roster prompt already names the session.
        // The general chooser and locked workspaces still select and unlock first.
        const activeAccount = !loading && !isGuest && user && capabilities?.accountId === user.id &&
            privateWorkspace.accountId === user.id && !privateWorkspace.isLocked;
        const canReadTarget = activeAccount && (target?.expectedRole === "Instructor"
            ? workflowCapabilities?.instructor
            : target?.expectedRole === "Supervisor" && canCreate);
        if (canReadTarget) pendingTarget.current = controller;

        setState({
            heading,
            open: true,
            loading: true,
            processing: false,
            error: "",
            file,
            candidates: [],
            classesBySession: {},
            rostersByCandidate: {},
        });

        try {
            let candidates: CsvSessionCandidate[] = [];
            let targetRead: ReturnType<typeof readTargetSession> | undefined;
            let centres: SwimmingCentre[] | undefined;
            let classesBySession: Record<string, ExtractedClass[]> = {};
            let rostersByCandidate: Record<string, ClassRoster[]> = {};

            if (isGuest || capabilities !== undefined) {
                const csvText = await file.text().catch(() => {
                    throw new Error("Couldn’t read this file. Download it to your device and choose the CSV again.");
                });
                if (!isCurrent()) {
                    return;
                }
                const parsed = parseRosterCsvLocal(csvText);
                if (isGuest) {
                    candidates = parsed.candidates;
                } else {
                    if (canReadTarget && target) targetRead = readTargetSession(target.sessionId, controller.signal);
                    const schedules = await inspectSwimmingSessions(parsed.candidates, isCurrent, controller.signal);
                    if (!isCurrent()) {
                        return;
                    }
                    directoryRef.current = schedules.centres;
                    matchedV2SessionsRef.current = schedules.sessions;
                    centres = canCreate ? schedules.centres : [];
                    candidates = swimmingSessionChoices(parsed.candidates, schedules, { canCreate, targeted: !!target });
                }
                classesBySession = parsed.classesBySession;
                rostersByCandidate = parsed.rostersByCandidateKey;
            } else {
                const response = await analyzeCsvForScope(
                    scopeOf(),
                    file,
                    accountType === "full_time" && currentTeamId
                        ? {
                            teamId: currentTeamId,
                            termSeason: currentTerm?.season,
                            termYear: currentTerm?.year,
                        }
                        : undefined,
                    controller.signal,
                );
                if (!isCurrent()) {
                    return;
                }
                candidates = response.candidates ?? [];
                classesBySession = response.extracted.classesBySession ?? {};
                rostersByCandidate = response.rostersByCandidateKey ?? {};
            }

            if (target) {
                const analyzed: AnalyzedCsv = {
                    file,
                    candidates,
                    classesBySession,
                    rostersByCandidate,
                };
                const matching = analyzed.candidates.filter((candidate) =>
                    candidate.matchedSession?.session.id === target.sessionId
                );
                if (capabilities !== undefined && !isGuest && matching.length > 1) {
                    throw new Error("Multiple CSV blocks match the selected session. Upload a single block.");
                }
                const [own] = matching;
                if (!own) {
                    // The other sessions in the file are not offered: this
                    // upload is only for the session on screen.
                    setState((current) => ({
                        ...current,
                        loading: false,
                        error: `This CSV has no roster for ${
                            target.label || "the selected session"
                        }. Check that the file covers this session's day, time and location.`,
                    }));
                    return;
                }
                const selected = targetRead && await targetRead;
                if (!isCurrent()) return;
                if (selected && "error" in selected) throw selected.error;
                setState((current) => ({
                    ...current,
                    ...analyzed,
                    candidates: [],
                    loading: false,
                }));
                await importCandidate(own, analyzed, target, { ...operation, targetDetail: selected?.detail });
                return;
            }

            setState((current) => ({
                ...current,
                loading: false,
                centres,
                candidates,
                classesBySession,
                rostersByCandidate,
                error: candidates.length === 0
                    ? centres && !canCreate
                        ? "Confirm your email and sign in again to create a session from this CSV."
                        : "No session candidates were found in this CSV."
                    : "",
            }));
        } catch (error) {
            if (isSupersededCsvOperation(error) || !isCurrent()) {
                return;
            }
            setState((current) => ({
                ...current,
                loading: false,
                retryInspection: isTransportFailure(error) ? () => {
                    if (isCurrent()) void inspectCsv(file, target);
                } : undefined,
                error: isTransportFailure(error)
                    ? "Couldn’t reach the server to check sessions. No changes were made. Check your connection and try again."
                    : error instanceof Error
                    ? error.message
                    : "Failed to inspect the CSV file.",
            }));
        } finally {
            if (pendingTarget.current === controller) {
                pendingTarget.current = null;
                controller.abort(); // A failed or ambiguous match may have left the detail read in flight.
            }
            if (analyzeAbortRef.current === controller) {
                analyzeAbortRef.current = null;
            }
        }
    };

    const createRemoteSessionFromCandidate = async (
        candidate: CsvSessionCandidate,
    ): Promise<CsvSessionRecord> => {
        if (!user) {
            throw new Error(
                "You must be signed in to create a session from CSV.",
            );
        }

        const payload = {
            id: createLocalId(),
            team_id: accountType === "full_time" ? currentTeamId : null,
            created_by: user.id,
            session_day: candidate.dayOfWeek,
            session_season: candidate.sessionSeason || null,
            session_year: candidate.sessionYear || null,
            start_date: candidate.startDate || null,
            end_date: candidate.endDate || null,
            location: candidate.location || null,
            source_locations: normalizeSessionLocations(candidate.rawLocations),
            session_start_time24: candidate.sessionStartTime24 || null,
            session_end_time24: candidate.sessionEndTime24 || null,
            instructors: [],
        };

        const response = await createSession(payload);
        return response.session as CsvSessionRecord;
    };

    const syncPostImportState = async (
        day: string,
        session: CsvSessionRecord,
        ownedByUser: boolean,
        classesBySession: Record<string, ExtractedClass[]>,
        isCurrent: () => boolean,
    ) => {
        if (!isCurrent()) {
            return;
        }
        if (accountType === "full_time" && currentTeamId && currentTerm) {
            const flattenedClasses = Object.values(classesBySession)
                .flat();
            if (flattenedClasses.length > 0) {
                setExtractedClassesForScope(
                    currentTeamId,
                    currentTerm.key,
                    flattenedClasses,
                );
            }
        }

        if (accountType === "full_time" || isGuest || !ownedByUser) {
            return;
        }

        const sessionLabel = getSessionTermLabel(
            session.session_season,
            session.session_year,
            session.start_date,
        );
        if (!sessionLabel) {
            return;
        }

        let students = getStudentsForDay(day, session.id);
        if (students.length === 0) {
            return;
        }

        // The uploaded roster has no instructors: take them from the saved Schematic.
        let schematic: SavedSchematicAssignments = null;
        try {
            schematic = (await loadSchematic(scopeOf(), session.id)).schematic?.data;
        } catch (error) {
            if (isSupersededRead(error) || !isCurrent()) {
                return;
            }
            console.error(
                "Failed to load schematic after roster upload",
                safeErrorName(error),
            );
            showAppNotice(
                "Roster uploaded. Report card totals were not updated because the saved Schematic could not be loaded.",
                "info",
            );
            return;
        }
        if (!isCurrent()) {
            return;
        }
        if (!hasSavedSchematicAssignments(schematic)) {
            // Nothing has failed yet: totals are saved once a Schematic exists.
            showAppNotice(
                "Roster uploaded. Assign instructors in Schematic and save to record report card totals.",
                "info",
            );
            return;
        }
        const assigned = applySchematicAssignments(students, schematic);
        if (assigned !== students) {
            students = assigned;
            setStudentsForDay(day, students, session.id);
        }

        const result = await syncReportCardsForDay({
            day,
            students,
            sessionLabel,
            teamId: session.team_id,
        });
        if (!isCurrent()) {
            return;
        }

        if (result.status === "blocked_unassigned") {
            showAppNotice(
                "Roster uploaded. Some classes have no instructor in the saved Schematic, so report card totals were not updated. Assign them in Schematic and save.",
                "info",
            );
        }
    };

    const importCandidate = async (
        candidate: CsvSessionCandidate,
        state: AnalyzedCsv,
        target: CsvImportTarget | null,
        inspection?: ReturnType<typeof startCsvOperation> & { targetDetail?: SwimmingSessionDetail },
    ) => {
        if (!state.file) {
            return;
        }

        // Targeted uploads continue directly from inspection without opening a chooser.
        const { controller, isCurrent } = inspection ?? startCsvOperation();

        setState((current) => ({ ...current, processing: true, error: "" }));
        try {
            const matchedSession = candidate.matchedSession;
            // Check the analyzed roster before creating a session, so a failed
            // import does not leave an empty session behind.
            const analyzedRosters =
                state.rostersByCandidate[candidate.sessionKey] ?? [];
            if (analyzedRosters.length === 0) {
                throw new Error(
                    "No roster data was returned for the selected CSV session.",
                );
            }
            if (isGuest || (capabilities !== undefined && matchedSession)) {
                validateRosterReplacement(analyzedRosters);
            }
            if (capabilities !== undefined && !isGuest) {
                if (!matchedSession && (!canCreate || target)) throw new Error("This upload cannot create a session. Check your account and start a new upload from Home.");
                // Reject impossible new rosters before unlocking or creating
                // anything. Existing imports need the current assignment first.
                const initialPlan = matchedSession ? undefined : planClasses(analyzedRosters, [], []);
                if (privateWorkspace.isLocked) {
                    try { await privateWorkspace.unlock(); }
                    catch { throw new Error("Couldn’t verify your account. Check your connection and try again. No roster changes were made."); }
                    if (!isCurrent()) return;
                }
                let draft: StartingDraft | undefined;
                if (initialPlan && user) {
                    draft = { accountId: user.id, rows: initialPlan.extra.map((_, slot) => ({ slot, display_name: "" })) };
                    setState(current => ({ ...current, startingSetup: draft }));
                }
                const { session, created, createdDetail } = matchedSession
                    ? { session: matchedV2SessionsRef.current.find(s => s.id === matchedSession.id), created: false }
                    : await openSwimmingSession(candidate, state.centres ?? [], isCurrent, controller.signal, initialPlan);
                if (!isCurrent()) return;
                if (!session || (target && session.id !== target.sessionId)) {
                    throw new Error("The selected session changed. Reopen the CSV and try again.");
                }
                const selected = inspection?.targetDetail;
                if (selected && session.access && session.access !== selected.access?.mode) {
                    throw new Error("Your role changed. Reopen this session from Home before importing.");
                }
                // A retry can resolve to an existing session. Never apply provisional names to it.
                if (draft && !created) {
                    if (draft.rows.some(row => row.display_name.trim())) {
                        showAppNotice("This session already exists. The names you just entered were not applied.", "info");
                    }
                    setState(current => ({ ...current, startingSetup: undefined }));
                }
                const prepared = await prepareSessionImport(session.id, analyzedRosters, isCurrent, {
                    snapshot: session, verifiedDetail: selected ?? createdDetail, signal: controller.signal,
                    initialPlan: created ? initialPlan : undefined,
                    onSlots: ids => { if (created && draft) draft.slotIds = ids; },
                    centres: directoryRef.current,
                    blocks: [candidate],
                    expectedRole: target?.expectedRole,
                    // The current session response determines the role, including CSV ownership.
                    canSupervise: canCreate,
                    canTeach: workflowCapabilities?.instructor,
                });
                const opensSession = !target || !!target.opensSession;
                const visit = prepared.shared && opensSession;
                const finishOpening = opensSession && !prepared.supervisor && storeView.ready
                    ? beginInstructorOpening(instructorOpening, capabilities, storeView.generation, session.id)
                    : undefined;
                const saved = await commitCsvImport(prepared, privateWorkspace, visit);
                prepared.check();
                finishOpening?.();
                if (visit && saved?.setup) imported.offer({ account: capabilities, setup: saved.setup });
                setCurrentSessionId(session.id);
                setSelectedDay(candidate.dayOfWeek);
                closeModal();
                if (target) target.onImported?.();
                else if (created && prepared.supervisor && draft) {
                    draft.sessionId = session.id;
                    handoff.current = draft;
                    navigate("/setup");
                } else navigate(prepared.supervisor ? "/session?open=1" : "/instructor/my-classes?session=" + encodeURIComponent(session.id));
                return;
            }
            const candidateRosters = isGuest
                ? applyLocalInstructorsToRosters(
                    analyzedRosters,
                    buildInstructorUploadConfig(candidate.dayOfWeek),
                )
                : analyzedRosters;
            const targetSession = matchedSession
                ? matchedSession.session
                : isGuest
                ? createGuestSessionFromCandidate(candidate, state.file.name)
                : await createRemoteSessionFromCandidate(candidate);
            if (!isCurrent()) {
                return;
            }

            setCurrentSessionId(targetSession.id);
            setSelectedDay(candidate.dayOfWeek);

            if (accountType !== "full_time") {
                setCsvImportDatasetForSession(targetSession.id, {
                    fileName: state.file.name,
                    importedAt: new Date().toISOString(),
                    candidates: state.candidates,
                    classesBySession: state.classesBySession,
                    rostersByCandidate: state.rostersByCandidate,
                });
            }

            const extractedClassesForCandidate = getCandidateExtractedClasses(
                state.classesBySession,
                candidate,
            );
            // Guests use the same analyzed rosters as signed-in users; their
            // names stay in memory and nothing is tracked on the server.
            if (!isGuest) {
                await trackUploadedRosters(targetSession.id, candidateRosters);
                if (!isCurrent()) {
                    return;
                }
                store?.dispatch(baseApi.util.invalidateTags(["PrintUpdateMetadata"]));
            }
            if (!isCurrent()) {
                return;
            }
            storeProcessedRosters(candidateRosters, targetSession.id);

            if (accountType !== "full_time") {
                if (extractedClassesForCandidate.length > 0) {
                    setExtractedClassesForSession(
                        targetSession.id,
                        extractedClassesForCandidate,
                    );
                }
            }

            // The roster is already imported here. A failure while updating
            // report card totals must not keep the dialog open with an error.
            try {
                await syncPostImportState(
                    candidate.dayOfWeek,
                    targetSession,
                    matchedSession ? matchedSession.ownedByUser : !isGuest,
                    state.classesBySession,
                    isCurrent,
                );
            } catch (error) {
                if (isCurrent()) {
                    console.error(
                        "Failed to update report card totals after roster upload",
                        safeErrorName(error),
                    );
                    showAppNotice(
                        "Roster uploaded. Report card totals were not updated.",
                        "info",
                    );
                }
            }
            if (!isCurrent()) {
                return;
            }

            closeModal();
            if (target) {
                target.onImported?.();
            } else if (accountType !== "full_time") {
                navigate("/manage-sessions");
            }
        } catch (error) {
            if (!isCurrent()) {
                return;
            }
            setState((current) => ({
                ...current,
                processing: false,
                startingSetup: undefined,
                heading: current.startingSetup?.rows.some(row => row.display_name.trim())
                    ? "Import stopped. The instructor names you entered were not saved." : current.heading,
                candidates: (capabilities !== undefined && !isGuest) || isTransportFailure(error) ? [] : current.candidates,
                error: (error as { status?: number })?.status === 409
                    ? "The roster changed during import. Close this dialog and upload the latest CSV again."
                    : isTransportFailure(error)
                    ? "Connection lost during import. Some changes may have been saved. Reconnect and check the session and roster on Home before uploading again."
                    : error instanceof Error
                    ? error.message
                    : "Failed to import the selected session.",
            }));
        } finally {
            if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
        }
    };

    return (
        <CsvImportFlowContext.Provider value={{ requestCsvFile, takeImportedSetup, startingSetup: state.startingSetup }}>
            <InstructorOpeningContext.Provider value={instructorOpening.take}>
                <StartingDraftContext.Provider value={handoff}>{children}</StartingDraftContext.Provider>
            </InstructorOpeningContext.Provider>
            <input
                ref={inputRef}
                className="hidden"
                type="file"
                accept=".csv"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) {
                        return;
                    }
                    void inspectCsv(file);
                }}
            />
            <CsvSessionImportModal
                key={opSeqRef.current}
                open={state.open && !state.startingSetup}
                loading={state.loading}
                processing={state.processing}
                error={state.error}
                onRetry={state.retryInspection}
                heading={state.heading}
                fileName={state.file?.name ?? ""}
                candidates={state.candidates}
                onClose={closeModal}
                centres={state.centres}
                onSelectCandidate={candidate => {
                    void importCandidate(candidate, state, null);
                }}
            />
        </CsvImportFlowContext.Provider>
    );
}

export function useCsvImportFlow() {
    const context = useContext(CsvImportFlowContext);
    if (!context) {
        throw new Error(
            "useCsvImportFlow must be used within CsvImportFlowProvider",
        );
    }
    return context;
}

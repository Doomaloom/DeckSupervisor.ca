import { clearParticipantStorage } from "../../lib/storage/participantStorage";
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { SetupSnapshot } from "../../lib/api/sessions/setup";
import type { AccountCapabilities } from "../../lib/serverApi";
import { usePageHandoff } from "../hooks/usePageHandoff";
import { useAuth } from "../providers/AuthContext";
import { useDay } from "../providers/DayContext";
import { usePrivateWorkspace } from "../providers/PrivateWorkspaceContext";
import {
    applyLocalInstructorsToRosters,
    storeProcessedRosters,
} from "../../shared/rosters/rosterProcessing";
import { setCsvImportDatasetForSession } from "../../lib/storage/csvImportDatasetStorage";
import { setExtractedClassesForSession } from "../../lib/storage/extractedClassesStorage";
import {
    type CsvSchedule,
    type SwimmingCentre,
    type SwimmingSessionDetail,
} from "../../lib/serverApi";
import {
    parseRosterCsvLocal,
    validateRosterReplacement,
} from "../../shared/csv/csvUtils";
import type { SheetMatch } from "../../features/decksupervisor/Setup/schematicMatch";
import type { PreparationDraft } from "../../features/decksupervisor/Setup/SchematicUpload";
import { StartingDraftContext, type StartingDraft } from "../../features/decksupervisor/Setup/StartingDraft";
import { planClasses, prepareSessionImport } from "../../shared/csv/sessionImport";
import { canCreateCsvSession } from "../../state/api/accounts/accountCapabilities";
import { commitCsvImport } from "../../features/decksupervisor/Rosters/rosterSync";
import { beginInstructorOpening, InstructorOpeningContext, type InstructorOpening } from "../../features/instructor/session/instructorOpening";
import { isTransportFailure } from "../../lib/http/request";
import { inspectSwimmingSessions, openSwimmingSession, swimmingSessionChoices } from "./swimmingCsv";
import {
    currentCsvIdentityEpoch,
    onCsvIdentitySweep,
} from "../../state/api/rosters/csvAnalysis";
import { useSessionStoreView } from "../../state/api/sessions/sessionsScope";
import { getInstructorsForDay } from "../../lib/storage/storage";
import { setCurrentSessionId } from "../../lib/storage/sessionStorage";
import { createGuestSessionFromCandidate } from "./guestCsvSession";
import type {
    ClassRoster,
    CsvSessionCandidate,
    ExtractedClass,
    InstructorEntry,
} from "../../types/app";
import StartingSetup from "../../features/decksupervisor/Setup/StartingSetup";
import CsvSessionImportModal, { getCandidateLabel, otherSessionHint } from "./CsvSessionImportModal";
import { showAppNotice } from "../../lib/browser/appNotice";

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
    startingSetup?: React.ReactNode;
    requestCsvFile: (target?: CsvImportTarget) => void;
};

type AnalyzedCsv = Pick<
    ModalState,
    "file" | "candidates" | "classesBySession" | "rostersByCandidate" | "centres"
>;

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
    preparing?: { candidate: CsvSessionCandidate; pageKey: string; accountId: string };
    drafts?: Record<string, PreparationDraft>;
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
    const { key: pageKey, state: locationState } = useLocation();
    const importFrom = locationState?.importFrom;
    const { isGuest, user, profile, capabilities, workflowCapabilities, loading } = useAuth();
    const privateWorkspace = usePrivateWorkspace();
    const canCreate = !!user && capabilities?.accountId === user.id && canCreateCsvSession(capabilities);
    const { setSelectedDay } = useDay();
    const storeView = useSessionStoreView();
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [state, setState] = useState<ModalState>(emptyState);
    const handoff = useRef<(StartingDraft & { from: string }) | null>(null);
    const imported = usePageHandoff<{ account: AccountCapabilities; setup: SetupSnapshot }>();
    const instructorOpening = usePageHandoff<InstructorOpening>();
    const takeImportedSetup = useCallback((sessionId: string, account: AccountCapabilities) => {
        const pending = imported.take();
        if (pending?.account === account && pending.setup.detail.session.id === sessionId) return pending.setup;
    }, [imported]);
    const targetRef = useRef<CsvImportTarget | null>(null);
    const opSeqRef = useRef(0);
    const analyzeAbortRef = useRef<AbortController | null>(null);
    const targetSequence = useRef<number | null>(null);
    const mountedRef = useRef(true);
    const directoryRef = useRef<SwimmingCentre[]>([]);
    const matchedSessionsRef = useRef<CsvSchedule[]>([]);

    // Cancel superseded reads. Writes finish on the server, so their results
    // also need the identity and operation checks before updating this page.
    function startCsvOperation() {
        handoff.current = null;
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
        matchedSessionsRef.current = [];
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

    // A failed read can leave a retry button after its controller is gone.
    // End the entire operation when leaving that page or workspace.
    useLayoutEffect(() => {
        if (targetSequence.current === opSeqRef.current) closeModal();
    }, [pageKey, identityMarker, privateWorkspace.workspace, privateWorkspace.accountId, privateWorkspace.isLocked,
        loading, capabilities?.accountId, canCreate, workflowCapabilities?.instructor, closeModal]);

    useLayoutEffect(() => {
        if (state.preparing && state.preparing.pageKey !== pageKey) closeModal();
    }, [state.preparing, pageKey, closeModal]);

    // Only the automatic visit can claim these names. Leaving during the
    // access or roster checks must also discard them before a later Back.
    useLayoutEffect(() => {
        const pending = handoff.current;
        if (!pending) return;
        if (pending.from !== importFrom) handoff.current = null;
        return () => {
            if (handoff.current === pending) handoff.current = null;
        };
    }, [pageKey, importFrom]);

    const requestCsvFile = (target?: CsvImportTarget) => {
        handoff.current = null;
        imported.clear();
        instructorOpening.clear();
        // Buttons may hand over their click event; only a real target counts.
        targetRef.current = typeof target?.sessionId === "string" && target.sessionId
            ? target
            : null;
        if (loading || (!isGuest && (!user || capabilities?.accountId !== user.id))) {
            showAppNotice("Verify your account before uploading a roster.", "error");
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
        const targetId = canReadTarget ? target?.sessionId : undefined;
        if (targetId) targetSequence.current = opSeqRef.current;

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
            let candidates: CsvSessionCandidate[];
            let targetDetail: SwimmingSessionDetail | undefined;
            let centres: SwimmingCentre[] | undefined;
            if (!isGuest && (!user || capabilities?.accountId !== user.id)) {
                throw new Error("Verify your account before uploading a roster.");
            }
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
                const schedules = await inspectSwimmingSessions(parsed.candidates, isCurrent, controller.signal, targetId);
                if (!isCurrent()) {
                    return;
                }
                directoryRef.current = schedules.centres;
                matchedSessionsRef.current = schedules.sessions;
                targetDetail = schedules.target;
                centres = canCreate ? schedules.centres : [];
                candidates = swimmingSessionChoices(parsed.candidates, schedules, { canCreate, targeted: !!target });
            }
            const { classesBySession, rostersByCandidateKey: rostersByCandidate } = parsed;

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
                if (!isGuest && matching.length > 1) {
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
                setState((current) => ({
                    ...current,
                    ...analyzed,
                    candidates: [],
                    loading: false,
                }));
                // Only this one unambiguous block may use the returned detail.
                await importCandidate(own, analyzed, target, { ...operation, targetDetail });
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
            if (!isCurrent()) {
                return;
            }
            if (target && isTransportFailure(error)) targetSequence.current = opSeqRef.current;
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
            if (analyzeAbortRef.current === controller) {
                analyzeAbortRef.current = null;
            }
        }
    };

    const importCandidate = async (
        candidate: CsvSessionCandidate,
        state: AnalyzedCsv,
        target: CsvImportTarget | null,
        inspection?: ReturnType<typeof startCsvOperation> & { targetDetail?: SwimmingSessionDetail },
        submission?: { sheet?: SheetMatch; names: string[]; links?: StartingDraft["links"]; saveForLater: boolean },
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
            if (isGuest || matchedSession) validateRosterReplacement(analyzedRosters);
            if (!isGuest) {
                if (!user || capabilities?.accountId !== user.id) throw new Error("Verify your account and upload this file again.");
                if (!matchedSession && (!canCreate || target)) throw new Error("This upload cannot create a session. Check your account and start a new upload from Home.");
                // Reject impossible new rosters before unlocking or creating
                // anything. Existing imports need the current assignment first.
                const initialPlan = matchedSession ? undefined : planClasses(analyzedRosters, [], [], submission?.sheet?.columns);
                if (privateWorkspace.isLocked) {
                    try { await privateWorkspace.unlock(); }
                    catch { throw new Error("Couldn’t verify your account. Check your connection and try again. No roster changes were made."); }
                    if (!isCurrent()) return;
                }
                let slotIds: string[] | undefined;
                const { session, created, createdDetail } = matchedSession
                    ? { session: matchedSessionsRef.current.find(s => s.id === matchedSession.id), created: false }
                    : await openSwimmingSession(candidate, state.centres ?? [], isCurrent, controller.signal, initialPlan);
                if (!isCurrent()) return;
                if (!session || (target && session.id !== target.sessionId)) {
                    throw new Error("The selected session changed. Reopen the CSV and try again.");
                }
                const selected = inspection?.targetDetail;
                if (selected && session.access && session.access !== selected.access?.mode) {
                    throw new Error("Your role changed. Reopen this session from Home before importing.");
                }
                if (submission && !created) {
                    throw new Error("This session already exists. No changes were made. Reopen the CSV to load it.");
                }
                const prepared = await prepareSessionImport(session.id, analyzedRosters, isCurrent, {
                    snapshot: session, verifiedDetail: selected ?? createdDetail, signal: controller.signal,
                    initialPlan: created ? initialPlan : undefined,
                    onSlots: ids => { slotIds = ids; },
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
                else if (created && prepared.supervisor && submission) {
                    handoff.current = {
                        from: pageKey, sessionId: session.id, accountId: user.id, slotIds,
                        sessionRevision: saved.sessionRevision,
                        names: submission.names, links: submission.links, saveForLater: submission.saveForLater,
                    };
                    navigate("/setup", { state: { importFrom: pageKey } });
                } else navigate(prepared.supervisor ? "/session?open=1" : "/instructor/my-classes?session=" + encodeURIComponent(session.id));
                return;
            }
            // A guest import stays on this device, including the instructor choices.
            const candidateRosters = applyLocalInstructorsToRosters(
                analyzedRosters, buildInstructorUploadConfig(candidate.dayOfWeek),
            );
            const targetSession = matchedSession?.session ?? createGuestSessionFromCandidate(candidate, state.file.name);
            setCurrentSessionId(targetSession.id);
            setSelectedDay(candidate.dayOfWeek);

            setCsvImportDatasetForSession(targetSession.id, {
                fileName: state.file.name,
                importedAt: new Date().toISOString(),
                candidates: state.candidates,
                classesBySession: state.classesBySession,
                rostersByCandidate: state.rostersByCandidate,
            });

            const extractedClassesForCandidate = getCandidateExtractedClasses(
                state.classesBySession,
                candidate,
            );
            storeProcessedRosters(candidateRosters, targetSession.id);
            if (extractedClassesForCandidate.length) {
                setExtractedClassesForSession(targetSession.id, extractedClassesForCandidate);
            }
            closeModal();
            if (target) {
                target.onImported?.();
            } else {
                navigate("/manage-sessions");
            }
        } catch (error) {
            if (!isCurrent()) {
                return;
            }
            setState((current) => ({
                ...current,
                processing: false,
                preparing: undefined,
                heading: submission
                    ? "Import stopped. The instructor names you entered were not saved." : current.heading,
                candidates: !isGuest || isTransportFailure(error) ? [] : current.candidates,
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

    const preparing = state.preparing;
    const candidate = preparing?.candidate;
    const startingSetup = candidate && preparing.pageKey === pageKey && canCreate && preparing.accountId === user?.id && (
        <StartingSetup key={candidate.sessionKey} label={getCandidateLabel(candidate)}
            rosters={state.rostersByCandidate[candidate.sessionKey] ?? []}
            disabled={state.processing}
            lookup={!isGuest && user && profile?.id === user.id && workflowCapabilities?.supervisor
                ? { userId: user.id, byName: !!profile.instructor_search } : undefined}
            savedDraft={state.drafts?.[candidate.sessionKey]}
            onBack={draft => setState(current => ({
                ...current, preparing: undefined, drafts: { ...current.drafts, [candidate.sessionKey]: draft },
            }))}
            getSessionHint={codes => otherSessionHint(state.candidates, candidate, codes)}
            onImport={(sheet, names, saveForLater = false, links) => {
                void importCandidate(candidate, state, null, undefined, { sheet, names, saveForLater, links });
            }} />
    );

    return (
        <CsvImportFlowContext.Provider value={{ requestCsvFile, takeImportedSetup, startingSetup }}>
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
                open={state.open && !state.preparing}
                loading={state.loading}
                processing={state.processing}
                error={state.error}
                onRetry={state.retryInspection}
                heading={state.heading}
                fileName={state.file?.name ?? ""}
                candidates={state.candidates}
                onClose={closeModal}
                centres={state.centres}
                prepareNew={!isGuest && canCreate}
                onSelectCandidate={candidate => {
                    if (!isGuest && canCreate && user && !candidate.matchedSession) {
                        const preparing = { candidate, pageKey, accountId: user.id };
                        setState(current => ({ ...current, preparing }));
                    } else {
                        void importCandidate(candidate, state, null);
                    }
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

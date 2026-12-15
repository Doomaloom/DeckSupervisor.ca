import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { ReactReduxContext } from "react-redux";
import { useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { useDay } from "./DayContext";
import { usePrivateWorkspace } from "./PrivateWorkspaceContext";
import { useCurrentTeam } from "./useCurrentTeam";
import { useCurrentTerm } from "./useCurrentTerm";
import {
    applyLocalInstructorsToRosters,
    storeProcessedRosters,
} from "../shared/rosters/rosterProcessing";
import { setCsvImportDatasetForSession } from "../lib/storage/csvImportDatasetStorage";
import {
    setExtractedClassesForScope,
    setExtractedClassesForSession,
} from "../lib/storage/extractedClassesStorage";
import {
    applySchematicAssignments,
    getSessionTermLabel,
    hasSavedSchematicAssignments,
    type SavedSchematicAssignments,
    syncReportCardsForDay,
} from "../lib/api/reportCardSync";
import {
    createSession,
    enrolmentsApi,
    resultRosterApi,
    type MatchedSessionSummary,
    printUpdatesV2Api,
    sanitizePrintClassDetails,
    sessionMatchApi,
} from "../lib/serverApi";
import {
    computeClassRosterHash,
    computeEmptyRosterHash,
    deriveStudentMatchKey,
    matchLocalCsvToSessions,
    normalizeEventId,
    parseRosterCsvLocal,
} from "../shared/csv/csvUtils";
import { SWIMMING } from "../state/api/accountCapabilities";
import { baseApi } from "../state/api/baseApi";
import {
    analyzeCsvForScope,
    currentCsvIdentityEpoch,
    isSupersededCsvOperation,
    onCsvIdentitySweep,
} from "../state/api/csvAnalysis";
import { loadSchematic } from "../state/api/schematicsLoader";
import { isSupersededRead } from "../state/api/sessionsLoader";
import { useSessionLoaderScope, useSessionStoreView } from "../state/api/sessionsScope";
import { normalizeSessionLocations } from "../shared/session/sourceLocations";
import {
    getInstructorsForDay,
    getStudentsForDay,
    setStudentsForDay,
} from "../lib/storage/storage";
import {
    loadSessions,
    saveSessions,
    setCurrentSessionId,
    type StoredSessionEntry,
} from "../lib/storage/sessionStorage";
import type {
    ClassRoster,
    CsvMatchedSession,
    CsvSessionCandidate,
    ExtractedClass,
    InstructorEntry,
    Student,
} from "../types/app";
import CsvSessionImportModal from "./csv-import/CsvSessionImportModal";
import { showAppNotice } from "../lib/browser/appNotice";
import { trackUploadedRosters } from "../lib/api/rosterPrintUpdates";

/**
 * Imports straight into one known session instead of asking which session to
 * use: the Instructor view passes its selected session. The CSV must contain
 * that session; nothing is created and the page stays where it is.
 */
export type CsvImportTarget = {
    sessionId: string;
    label?: string;
    onImported?: () => void;
};

type CsvImportFlowContextValue = {
    requestCsvFile: (target?: CsvImportTarget) => void;
};

type AnalyzedCsv = Pick<
    ModalState,
    "file" | "candidates" | "classesBySession" | "rostersByCandidate"
>;

type CsvSessionRecord = NonNullable<CsvMatchedSession["session"]>;

type ModalState = {
    open: boolean;
    loading: boolean;
    processing: boolean;
    error: string;
    file: File | null;
    candidates: CsvSessionCandidate[];
    classesBySession: Record<string, ExtractedClass[]>;
    rostersByCandidate: Record<string, ClassRoster[]>;
    heading?: string;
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

// Error messages and payloads can carry roster rows or the file name, so only
// the error class name is ever written to the console.
function safeErrorName(error: unknown) {
    return error instanceof Error ? error.name : "UnknownError";
}

function createLocalId() {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
        return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
    const { accountType, isGuest, user, capabilities } = useAuth();
    const privateWorkspace = usePrivateWorkspace();
    const { setSelectedDay } = useDay();
    const { currentTeamId } = useCurrentTeam();
    const { currentTerm } = useCurrentTerm();
    const store = useContext(ReactReduxContext)?.store;
    const storeView = useSessionStoreView();
    const scopeOf = useSessionLoaderScope(user?.id);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [state, setState] = useState<ModalState>(emptyState);
    const targetRef = useRef<CsvImportTarget | null>(null);
    const opSeqRef = useRef(0);
    const analyzeAbortRef = useRef<AbortController | null>(null);
    const mountedRef = useRef(true);
    const matchedV2SessionsRef = useRef<MatchedSessionSummary[]>([]);

    const resetOnIdentityChange = () => {
        opSeqRef.current += 1;
        analyzeAbortRef.current?.abort();
        analyzeAbortRef.current = null;
        targetRef.current = null;
        if (mountedRef.current) {
            setState(emptyState);
        }
    };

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

    const closeModal = () => {
        opSeqRef.current += 1;
        analyzeAbortRef.current?.abort();
        analyzeAbortRef.current = null;
        setState(emptyState);
    };

    const requestCsvFile = (target?: CsvImportTarget) => {
        // Buttons may hand over their click event; only a real target counts.
        targetRef.current = typeof target?.sessionId === "string" && target.sessionId
            ? target
            : null;
        if (accountType === "full_time" && !currentTeamId) {
            showAppNotice(
                "Select a team before uploading a roster CSV.",
                "error",
            );
            return;
        }
        inputRef.current?.click();
    };

    const inspectCsv = async (file: File) => {
        const target = targetRef.current;
        const heading = target
            ? `Loading the roster for ${target.label || "this session"}`
            : undefined;
        analyzeAbortRef.current?.abort();
        const controller = new AbortController();
        analyzeAbortRef.current = controller;
        const opSeq = ++opSeqRef.current;
        const opEpoch = currentCsvIdentityEpoch();
        const isCurrent = () =>
            mountedRef.current &&
            opSeq === opSeqRef.current &&
            opEpoch === currentCsvIdentityEpoch();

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
            let classesBySession: Record<string, ExtractedClass[]> = {};
            let rostersByCandidate: Record<string, ClassRoster[]> = {};

            if (capabilities !== undefined && !isGuest) {
                const csvText = await file.text();
                if (!isCurrent()) {
                    return;
                }
                const parsed = parseRosterCsvLocal(csvText);
                const matchedResp = await sessionMatchApi.match({ programId: SWIMMING });
                if (!isCurrent()) {
                    return;
                }
                matchedV2SessionsRef.current = matchedResp.sessions ?? [];
                candidates = matchLocalCsvToSessions(
                    parsed.candidates,
                    matchedResp.sessions ?? [],
                );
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
                const own = analyzed.candidates.find((candidate) =>
                    candidate.matchedSession?.session.id === target.sessionId
                );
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
                await importCandidate(own, analyzed, target, { opSeq, opEpoch });
                return;
            }

            setState((current) => ({
                ...current,
                loading: false,
                candidates,
                classesBySession,
                rostersByCandidate,
                error: candidates.length === 0
                    ? "No session candidates were found in this CSV."
                    : "",
            }));
        } catch (error) {
            if (isSupersededCsvOperation(error) || !isCurrent()) {
                return;
            }
            setState((current) => ({
                ...current,
                loading: false,
                error: error instanceof Error
                    ? error.message
                    : "Failed to inspect the CSV file.",
            }));
        } finally {
            if (analyzeAbortRef.current === controller) {
                analyzeAbortRef.current = null;
            }
        }
    };

    const createGuestSessionFromCandidate = (
        candidate: CsvSessionCandidate,
        fileName: string,
    ): CsvSessionRecord => {
        const id = createLocalId();
        const nextSession: StoredSessionEntry = {
            id,
            sessionDay: candidate.dayOfWeek,
            sessionSeason: candidate.sessionSeason,
            sessionYear: candidate.sessionYear || null,
            startDate: candidate.startDate || "",
            endDate: candidate.endDate || "",
            sessionStartTime24: candidate.sessionStartTime24 || null,
            sessionEndTime24: candidate.sessionEndTime24 || null,
            location: candidate.location || null,
            sourceLocations: normalizeSessionLocations(candidate.rawLocations),
            instructors: [],
            rosterFileName: fileName,
        };
        const sessions = loadSessions();
        sessions.push(nextSession);
        saveSessions(sessions);
        return {
            id,
            team_id: null,
            created_by: "",
            session_day: nextSession.sessionDay,
            session_season: nextSession.sessionSeason,
            session_year: nextSession.sessionYear ?? null,
            start_date: nextSession.startDate || null,
            end_date: nextSession.endDate || null,
            location: nextSession.location ?? null,
            source_locations: nextSession.sourceLocations ?? [],
            session_start_time24: nextSession.sessionStartTime24 ?? null,
            session_end_time24: nextSession.sessionEndTime24 ?? null,
            instructors: [],
        };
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

    const handleSelectCandidate = (candidate: CsvSessionCandidate) =>
        importCandidate(candidate, state, null);

    const importCandidate = async (
        candidate: CsvSessionCandidate,
        state: AnalyzedCsv,
        target: CsvImportTarget | null,
        inheritedOp?: { opSeq: number; opEpoch: number },
    ) => {
        if (!state.file) {
            return;
        }

        const opSeq = inheritedOp?.opSeq ?? ++opSeqRef.current;
        const opEpoch = inheritedOp?.opEpoch ?? currentCsvIdentityEpoch();
        const isCurrent = () =>
            mountedRef.current &&
            opSeq === opSeqRef.current &&
            opEpoch === currentCsvIdentityEpoch();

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

            if (capabilities !== undefined && !isGuest) {
                const matchedV2 = matchedV2SessionsRef.current.find(
                    (s) => s.id === targetSession.id,
                );
                const serverClasses = matchedV2?.classes ?? [];
                const classIdByCode = new Map<string, string>();
                for (const sc of serverClasses) {
                    classIdByCode.set(normalizeEventId(sc.code), sc.id);
                    classIdByCode.set(sc.code.trim().toLowerCase(), sc.id);
                }

                const studentsOut: Array<
                    Student & {
                        class_id?: string;
                        enrolment_id?: string;
                        match_key?: string;
                    }
                > = [];
                const baselinePayload = [];
                const resultRosters: { classId: string; revision: number; enrolmentIds: string[] }[] = [];
                for (const roster of candidateRosters) {
                    const codeKey = normalizeEventId(roster.code);
                    const classId = classIdByCode.get(codeKey) ??
                        classIdByCode.get(roster.code.trim().toLowerCase());
                    const currentResultRoster = classId ? await resultRosterApi.get(classId) : null;
                    const keys = await Promise.all(
                        roster.students.map((st) =>
                            deriveStudentMatchKey({
                                name: st.name,
                                phone: st.phone,
                            })
                        ),
                    );
                    const reg = classId && keys.length > 0
                        ? await enrolmentsApi.register(classId, keys)
                        : { enrolments: [] };
                    const eidByKey = new Map<string, string>();
                    for (const e of reg.enrolments ?? []) {
                        eidByKey.set(e.match_key, e.enrolment_id);
                    }
                    roster.students.forEach((st, idx) => {
                        const key = keys[idx];
                        const eid = eidByKey.get(key) ?? "";
                        studentsOut.push({
                            id: eid || `${roster.code}-${idx}-${key.slice(0, 12)}`,
                            service_name: roster.serviceName,
                            code: roster.code,
                            day: roster.day,
                            time: roster.time,
                            location: roster.location,
                            schedule: roster.schedule,
                            name: st.name,
                            phone: st.phone,
                            age: st.age,
                            instructor: st.instructor || roster.instructor,
                            level: st.level || roster.serviceName,
                            registered_level: st.level || roster.serviceName,
                            waitlist: Boolean(st.waitlist),
                            class_id: classId,
                            enrolment_id: eid || undefined,
                            match_key: key,
                        });
                    });
                    if (classId && currentResultRoster) {
                        const booked = roster.students.map((student, index) => student.waitlist ? null : eidByKey.get(keys[index]) ?? null).filter((id): id is string => id !== null);
                        if (booked.length !== roster.students.filter(student => !student.waitlist).length) {
                            throw new Error('Some booked swimmers need identity review before their results roster can be updated.');
                        }
                        resultRosters.push({ classId, revision: currentResultRoster.revision, enrolmentIds: booked });
                    }
                    if (classId) {
                        baselinePayload.push({
                            class_id: classId,
                            hash_version: 1,
                            roster_hash: await computeClassRosterHash(
                                roster.students,
                            ),
                            class_details: sanitizePrintClassDetails({
                                code: roster.code,
                                level: roster.serviceName,
                                time: roster.time,
                            }),
                        });
                    }
                }
                for (const roster of resultRosters) {
                    if (!isCurrent()) return;
                    await resultRosterApi.replace(roster.classId, roster.revision, roster.enrolmentIds);
                }
                if (baselinePayload.length > 0) {
                    await printUpdatesV2Api.syncHashes(
                        targetSession.id,
                        baselinePayload,
                        await computeEmptyRosterHash(),
                    );
                }
                if (privateWorkspace.isLocked) {
                    await privateWorkspace.unlock();
                }
                await privateWorkspace.putRoster(targetSession.id, {
                    sessionId: targetSession.id,
                    updatedAt: Date.now(),
                    students: studentsOut,
                });
                closeModal();
                showAppNotice("Roster loaded.", "info");
                target?.onImported?.();
                if (!target) {
                    navigate("/rosters");
                }
                return;
            }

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
            // names stay in this browser and nothing is tracked on the server.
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
                showAppNotice("Roster loaded.", "info");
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
                error: error instanceof Error
                    ? error.message
                    : "Failed to import the selected session.",
            }));
        }
    };

    return (
        <CsvImportFlowContext.Provider value={{ requestCsvFile }}>
            {children}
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
                open={state.open}
                loading={state.loading}
                processing={state.processing}
                error={state.error}
                heading={state.heading}
                fileName={state.file?.name ?? ""}
                candidates={state.candidates}
                onClose={closeModal}
                onSelectCandidate={(candidate) => {
                    void handleSelectCandidate(candidate);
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

import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";

import {
    createRequestAssignment,
    deleteRequestAssignment,
    fetchCsvAnalyze,
    requestAssignmentsV2Api,
    type MatchedSessionSummary,
    type RequestAssignmentV2,
    sessionMatchApi,
    updateRequestAssignment,
} from "../../../lib/serverApi";

import { parseRosterCsvLocal, matchLocalCsvToSessions } from "../../../shared/csv/csvUtils";

import { managesSwimming, SWIMMING } from "../../../state/api/accounts/accountCapabilities";

import { invalidateAssignments, loadRequestAssignments } from "../../../state/api/rosters/rosterEditsAssignments";

import { isSupersededRead } from "../../../state/api/sessions/sessionsLoader";

import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

import type { RequestAssignment } from "../../../types/app";

import { analyzeInstructorRequests, parseRequestsCsv } from "./requestsAnalysis";

import type { RequestsAnalysisResult } from "./requestsAnalysisTypes";

import { buildAssignmentKey, buildRosterClassKey, sortAssignments } from "./utils/assignmentKeys";

import {
    type AssignmentDraft,
    emptyAssignmentDraft,
    type LoadedRequestsFile,
    type LoadedRosterFile,
} from "./requestsTypes";

export function tabButtonClass(active: boolean) {
    return [
        "rounded-2xl border px-4 py-2 text-sm font-semibold transition max-lg:min-h-11",
        active
            ? "border-secondary bg-secondary text-accent"
            : "border-secondary/30 bg-bg text-secondary hover:bg-accent",
    ].join(" ");
}

function useOptionalAuth() {
    try {
        return useAuth();
    } catch {
        return undefined;
    }
}

function mapAssignmentV2(
    row: RequestAssignmentV2,
    centreNameById: Map<string, string>,
): RequestAssignment {
    return {
        id: row.id,
        eventId: row.event_id,
        term: row.term,
        location: centreNameById.get(row.centre_id) ?? row.centre_id,
        instructor: row.instructor_label,
        createdAt: row.created_at ?? "",
        updatedAt: row.updated_at ?? "",
    };
}

function indexCentres(sessions: MatchedSessionSummary[]) {
    const names = new Map<string, string>();
    const ids = new Map<string, string | null>();
    for (const session of sessions) {
        const id = session.centre_id;
        const name = session.centre_name?.trim();
        if (!id || !name || session.archived_at) continue;
        names.set(id, name);
        const key = name.toLowerCase();
        // Retain ambiguity even if another session repeats one of the names.
        ids.set(key, ids.has(key) && ids.get(key) !== id ? null : id);
    }
    return { names, ids };
}

export function useRequestsLogic() {
    const auth = useOptionalAuth();
    const capabilities = auth?.capabilities;
    const useNewSchema = capabilities !== undefined || Boolean(auth?.user && auth.profile?.id !== auth.user.id);
    const workspace = usePrivateWorkspace();
    const privateGeneration = useRef(0);
    const privateIdentity = useRef(auth?.user?.id);
    const canEditAssignments = useNewSchema
        ? managesSwimming(capabilities)
        : true;
    const centreFilter = useMemo(() => {
        const ids = new Set<string>();
        for (const role of capabilities?.roles ?? []) {
            if (role?.programId !== SWIMMING || role.role !== "programmer") continue;
            for (const scope of role.scopes ?? []) {
                if (scope?.familyId) return undefined;
                if (scope?.centreId) ids.add(scope.centreId);
            }
        }
        return ids.size === 1 ? [...ids][0] : undefined;
    }, [capabilities]);

    const scopeOf = useSessionLoaderScope();
    const generation = useSessionGeneration();
    const generationRef = useRef(generation);
    generationRef.current = generation;
    const [activeTab, setActiveTab] = useState<"summary" | "assignments">(
        "summary",
    );
    const [requestsFile, setRequestsFile] = useState<LoadedRequestsFile | null>(
        null,
    );
    const [rosterFile, setRosterFile] = useState<LoadedRosterFile | null>(null);
    const [analysis, setAnalysis] = useState<RequestsAnalysisResult | null>(
        null,
    );
    const [assignments, setAssignments] = useState<RequestAssignment[]>([]);
    const [assignmentDraft, setAssignmentDraft] = useState<AssignmentDraft>(
        emptyAssignmentDraft,
    );
    const [centres, setCentres] = useState(() => indexCentres([]));
    const centreNameById = centres.names;
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [assignmentsLoading, setAssignmentsLoading] = useState(false);
    const [assignmentSaving, setAssignmentSaving] = useState(false);

    // Clear in-memory participant files when PrivateWorkspace locks in new-schema mode
    useEffect(() => {
        const identityChanged = privateIdentity.current !== auth?.user?.id;
        privateIdentity.current = auth?.user?.id;
        if (identityChanged || (useNewSchema && workspace.isLocked)) {
            privateGeneration.current += 1;
            setRequestsFile(null);
            setRosterFile(null);
            setAnalysis(null);
            setStatus("");
            setError("");
        }
    }, [useNewSchema, workspace.isLocked, auth?.user?.id]);

    useEffect(() => workspace.onClear(() => {
        privateGeneration.current += 1;
        setRequestsFile(null);
        setRosterFile(null);
        setAnalysis(null);
        setStatus("");
        setError("");
    }), [workspace.onClear, workspace.workspace]);

    useEffect(() => {
        let active = true;
        setAssignments([]);
        setCentres(indexCentres([]));
        setError("");
        setAssignmentSaving(false);
        const loadAssignments = async () => {
            setAssignmentsLoading(true);
            try {
                if (useNewSchema) {
                    const [assignRes, matchRes] = await Promise.all([
                        requestAssignmentsV2Api.list({
                            programId: SWIMMING,
                            centreId: centreFilter,
                        }),
                        sessionMatchApi
                            .match({ programId: SWIMMING, centreId: centreFilter })
                            .catch(() => ({ sessions: [] })),
                    ]);
                    if (!active) return;
                    const available = indexCentres(matchRes.sessions ?? []);
                    setCentres(available);
                    setAssignments(
                        sortAssignments(
                            (assignRes.assignments ?? []).map((row) =>
                                mapAssignmentV2(row, available.names),
                            ),
                        ),
                    );
                    return;
                }

                const response = await loadRequestAssignments(scopeOf());
                if (!active) {
                    return;
                }
                setAssignments(sortAssignments(response.assignments ?? []));
            } catch (loadError) {
                if (isSupersededRead(loadError)) {
                    if (active) {
                        setAssignments([]);
                        setError("");
                    }
                    return;
                }
                console.error(loadError);
                if (!active) {
                    return;
                }
                setError(
                    loadError instanceof Error
                        ? loadError.message
                        : "Failed to load request assignments.",
                );
            } finally {
                if (active) {
                    setAssignmentsLoading(false);
                }
            }
        };

        void loadAssignments();
        return () => {
            active = false;
        };
    }, [generation, scopeOf, centreFilter, capabilities, useNewSchema]);

    const availableDays = useMemo(
        () => analysis?.days.map((entry) => entry.day) ?? [],
        [analysis],
    );
    const autoAssignmentCandidates = useMemo(() => {
        if (!analysis || !rosterFile) {
            return [];
        }

        const existingKeys = new Set(
            assignments.map((assignment) =>
                buildAssignmentKey(
                    assignment.eventId,
                    assignment.term,
                    assignment.location,
                )
            ),
        );

        return analysis.days.flatMap((dayGroup) =>
            dayGroup.classes.flatMap((classSummary) => {
                const instructor =
                    classSummary.instructorCounts[0]?.instructor?.trim() ?? "";
                const location = classSummary.location.trim();
                const term = rosterFile
                    .classTerms[
                    buildRosterClassKey(
                        dayGroup.day,
                        classSummary.eventId,
                        classSummary.location,
                    )
                ] ??
                    rosterFile.defaultTerm ??
                    "";
                if (
                    !classSummary.eventId.trim() || !instructor || !location ||
                    !term.trim()
                ) {
                    return [];
                }
                const key = buildAssignmentKey(
                    classSummary.eventId,
                    term,
                    location,
                );
                if (existingKeys.has(key)) {
                    return [];
                }
                existingKeys.add(key);
                return [{
                    eventId: classSummary.eventId.trim(),
                    term: term.trim(),
                    location,
                    instructor,
                }];
            })
        );
    }, [analysis, assignments, rosterFile]);

    const handleRequestsUpload = async (file: File | null) => {
        if (!file) {
            return;
        }
        if (useNewSchema && workspace.isLocked) {
            setError("Import is unavailable until participant data is ready.");
            return;
        }

        setError("");
        const generation = privateGeneration.current;
        setStatus("Reading requests CSV...");
        setAnalysis(null);

        try {
            const text = await file.text();
            const rows = parseRequestsCsv(text);
            if (generation !== privateGeneration.current) return;
            setRequestsFile({ file, rows });
            setStatus(`Loaded ${rows.length} request rows from ${file.name}.`);
        } catch (uploadError) {
            if (generation !== privateGeneration.current) return;
            console.error(uploadError);
            setRequestsFile(null);
            setStatus("");
            setError(
                uploadError instanceof Error
                    ? uploadError.message
                    : "Unable to read the requests CSV.",
            );
        }
    };

    const handleRosterUpload = async (file: File | null) => {
        if (!file) {
            return;
        }
        if (useNewSchema && workspace.isLocked) {
            setError("Import is unavailable until participant data is ready.");
            return;
        }

        setError("");
        const generation = privateGeneration.current;
        setStatus("Processing roster/export CSV...");
        setAnalysis(null);
        setIsLoading(true);

        try {
            if (useNewSchema) {
                const parsed = parseRosterCsvLocal(await file.text());
                if (generation !== privateGeneration.current) return;
                const matchRes = await sessionMatchApi
                    .match({ programId: SWIMMING, centreId: centreFilter })
                    .catch(() => ({ sessions: [] }));
                if (generation !== privateGeneration.current) return;
                // Validate schedule and class conflicts, but never use partial facility matches as write destinations.
                matchLocalCsvToSessions(parsed.candidates, matchRes.sessions ?? []);
                setCentres(indexCentres(matchRes.sessions ?? []));
                setRosterFile({
                    file,
                    classes: parsed.rosters,
                    defaultTerm: parsed.defaultTerm,
                    classTerms: parsed.classTerms,
                });
                setStatus(
                    `Loaded ${parsed.rosters.length} classes locally from ${file.name}.`,
                );
                return;
            }

            const analyzed = await fetchCsvAnalyze(file);
            const classes = analyzed.rosters ?? [];
            const extracted = analyzed.extracted;
            const classTerms: Record<string, string> = {};
            const termSet = new Set<string>();
            (extracted.sessions ?? []).forEach((session) => {
                const term = [
                    session.sessionSeason.trim(),
                    session.sessionYear > 0 ? String(session.sessionYear) : "",
                ]
                    .filter(Boolean)
                    .join(" ");
                if (term) {
                    termSet.add(term);
                }
                (extracted.classesBySession?.[session.sessionKey] ?? [])
                    .forEach(
                        (classEntry) => {
                            classTerms[
                                buildRosterClassKey(
                                    classEntry.dayOfWeek,
                                    classEntry.courseCode,
                                    classEntry.location,
                                )
                            ] = term;
                        },
                    );
            });

            if (generation !== privateGeneration.current) return;
            setRosterFile({
                file,
                classes,
                defaultTerm: Array.from(termSet)[0] ?? "",
                classTerms,
            });
            setStatus(`Loaded ${classes.length} classes from ${file.name}.`);
        } catch (uploadError) {
            if (generation !== privateGeneration.current) return;
            console.error(uploadError);
            setRosterFile(null);
            setStatus("");
            setError(
                uploadError instanceof Error
                    ? uploadError.message
                    : "Unable to process the roster CSV.",
            );
        } finally {
            setIsLoading(false);
        }
    };

    const handleAnalyze = () => {
        if (!requestsFile) {
            setError("Upload the requests CSV first.");
            return;
        }
        if (!rosterFile) {
            setError("Upload the roster/export CSV first.");
            return;
        }

        setError("");
        setStatus("Building request summary...");
        const result = analyzeInstructorRequests(
            requestsFile.rows,
            rosterFile.classes,
        );
        setAnalysis(result);

        if (result.days.length === 0) {
            setStatus(
                "No matching classes were found for the uploaded requests.",
            );
            return;
        }

        setStatus(
            `Matched ${result.matchedDayEntries} request entries across ${result.days.length} day${result.days.length === 1 ? "" : "s"
            }.`,
        );
    };

    const beginAssignmentDraft = (draft: Partial<AssignmentDraft>) => {
        setAssignmentDraft((current) => ({
            ...current,
            ...draft,
        }));
        setActiveTab("assignments");
    };

    const handleAddFromSummary = (
        day: string,
        classSummary: RequestsAnalysisResult["days"][number]["classes"][number],
    ) => {
        const key = buildRosterClassKey(
            day,
            classSummary.eventId,
            classSummary.location,
        );
        const term = rosterFile?.classTerms[key] ?? rosterFile?.defaultTerm ??
            "";
        const existing = assignments.find(
            (assignment) =>
                assignment.eventId === classSummary.eventId &&
                assignment.location === classSummary.location &&
                assignment.term === term,
        );
        const topInstructor = classSummary.instructorCounts[0]?.instructor ??
            "";

        beginAssignmentDraft(
            existing
                ? {
                    id: existing.id,
                    eventId: existing.eventId,
                    term: existing.term,
                    location: existing.location,
                    instructor: existing.instructor,
                }
                : {
                    id: "",
                    eventId: classSummary.eventId,
                    term,
                    location: classSummary.location,
                    instructor: topInstructor,
                },
        );
        setStatus(
            existing
                ? "Loaded existing assignment for editing."
                : "Assignment draft created from summary.",
        );
        setError("");
    };

    const handleEditAssignment = (assignment: RequestAssignment) => {
        beginAssignmentDraft({
            id: assignment.id,
            eventId: assignment.eventId,
            term: assignment.term,
            location: assignment.location,
            instructor: assignment.instructor,
        });
        setStatus("Assignment loaded for editing.");
        setError("");
    };

    const resetAssignmentDraft = () => {
        setAssignmentDraft(emptyAssignmentDraft);
    };

    const resolveCentreId = (location: string) =>
        centres.ids.get(location.trim().toLowerCase());

    const handleSaveAssignment = async (
        event: React.FormEvent<HTMLFormElement>,
    ) => {
        event.preventDefault();
        if (!canEditAssignments) {
            setError("You do not have permission to edit request assignments.");
            return;
        }

        const eventId = assignmentDraft.eventId.trim();
        const term = assignmentDraft.term.trim();
        const location = assignmentDraft.location.trim();
        const instructor = assignmentDraft.instructor.trim();

        if (!eventId || !term || !location || !instructor) {
            setError(
                "Event ID, term, location, and instructor are all required.",
            );
            return;
        }

        setError("");
        setAssignmentSaving(true);
        const startedGeneration = generationRef.current;
        try {
            let nextAssignment: RequestAssignment;
            if (useNewSchema) {
                const fields = { event_id: eventId, term, instructor_label: instructor };
                let response;
                if (assignmentDraft.id) {
                    response = await requestAssignmentsV2Api.update(assignmentDraft.id, fields);
                } else {
                    const centreId = resolveCentreId(location);
                    if (!centreId) {
                        setError("Enter a unique centre name from the available swimming sessions.");
                        return;
                    }
                    response = await requestAssignmentsV2Api.create({
                        program_id: SWIMMING,
                        centre_id: centreId,
                        ...fields,
                    });
                }
                if (startedGeneration !== generationRef.current) {
                    return;
                }
                nextAssignment = mapAssignmentV2(
                    response.assignment,
                    centreNameById,
                );
            } else {
                const response = assignmentDraft.id
                    ? await updateRequestAssignment(assignmentDraft.id, {
                        eventId,
                        term,
                        location,
                        instructor,
                    })
                    : await createRequestAssignment({
                        eventId,
                        term,
                        location,
                        instructor,
                    });
                invalidateAssignments();
                if (startedGeneration !== generationRef.current) {
                    return;
                }
                nextAssignment = response.assignment;
            }

            setAssignments((current) => {
                const filtered = current.filter((assignment) =>
                    assignment.id !== nextAssignment.id
                );
                return sortAssignments([...filtered, nextAssignment]);
            });
            resetAssignmentDraft();
            setStatus(
                assignmentDraft.id
                    ? "Assignment updated."
                    : "Assignment saved.",
            );
        } catch (saveError) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            console.error(saveError);
            setError(
                saveError instanceof Error
                    ? saveError.message
                    : "Failed to save assignment.",
            );
        } finally {
            if (startedGeneration === generationRef.current) {
                setAssignmentSaving(false);
            }
        }
    };

    const handleDeleteAssignment = async (assignment: RequestAssignment) => {
        if (!canEditAssignments) {
            setError("You do not have permission to delete request assignments.");
            return;
        }
        if (
            !confirm(
                `Delete assignment for ${assignment.eventId} (${assignment.term})?`,
            )
        ) {
            return;
        }

        setError("");
        setAssignmentSaving(true);
        const startedGeneration = generationRef.current;
        try {
            if (useNewSchema) {
                await requestAssignmentsV2Api.remove(assignment.id);
            } else {
                await deleteRequestAssignment(assignment.id);
                invalidateAssignments();
            }
            if (startedGeneration !== generationRef.current) {
                return;
            }
            setAssignments((current) =>
                current.filter((entry) => entry.id !== assignment.id)
            );
            if (assignmentDraft.id === assignment.id) {
                resetAssignmentDraft();
            }
            setStatus("Assignment deleted.");
        } catch (deleteError) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            console.error(deleteError);
            setError(
                deleteError instanceof Error
                    ? deleteError.message
                    : "Failed to delete assignment.",
            );
        } finally {
            if (startedGeneration === generationRef.current) {
                setAssignmentSaving(false);
            }
        }
    };

    const handleAutoAssignMissing = async () => {
        if (!canEditAssignments) {
            setError("You do not have permission to save request assignments.");
            return;
        }
        if (autoAssignmentCandidates.length === 0) {
            setStatus(
                "No missing assignments were found in the current summary.",
            );
            setError("");
            return;
        }

        setError("");
        setAssignmentSaving(true);
        const startedGeneration = generationRef.current;

        const created: RequestAssignment[] = [];
        const failures: string[] = [];
        const skipped: string[] = [];

        for (const candidate of autoAssignmentCandidates) {
            if (startedGeneration !== generationRef.current) {
                setAssignmentSaving(false);
                return;
            }
            try {
                if (useNewSchema) {
                    const centreId = resolveCentreId(candidate.location);
                    if (!centreId) {
                        skipped.push(`${candidate.eventId} (${candidate.location})`);
                        continue;
                    }
                    const response = await requestAssignmentsV2Api.create({
                        program_id: SWIMMING,
                        centre_id: centreId,
                        event_id: candidate.eventId,
                        term: candidate.term,
                        instructor_label: candidate.instructor,
                    });
                    created.push(
                        mapAssignmentV2(response.assignment, centreNameById),
                    );
                } else {
                    const response = await createRequestAssignment(candidate);
                    invalidateAssignments();
                    created.push(response.assignment);
                }
            } catch (saveError) {
                console.error(saveError);
                failures.push(
                    `${candidate.eventId} (${candidate.term} • ${candidate.location})`,
                );
            }
        }

        if (startedGeneration !== generationRef.current) {
            setAssignmentSaving(false);
            return;
        }

        if (created.length > 0) {
            setAssignments((current) =>
                sortAssignments([...current, ...created])
            );
        }

        const issues = [];
        if (skipped.length) issues.push(`Skipped assignments without a unique centre match — ${skipped.join(", ")}.`);
        if (failures.length) issues.push(`Failed to save ${failures.length} assignment${failures.length === 1 ? "" : "s"}: ${failures.join(", ")}`);
        setError(issues.join(" "));

        setStatus(
            failures.length > 0
                ? `Saved ${created.length} missing assignment${created.length === 1 ? "" : "s"
                }.`
                : `Saved ${created.length} missing assignment${created.length === 1 ? "" : "s"
                } automatically.`,
        );
        setAssignmentSaving(false);
    };

    return {
        view: "ready" as const,
        useNewSchema,
        canEditAssignments,
        centreNames: [...centreNameById.values()].filter(name => resolveCentreId(name)),
        activeTab,
        setActiveTab,
        handleAnalyze,
        requestsFile,
        rosterFile,
        isLoading,
        handleRequestsUpload,
        handleRosterUpload,
        status,
        error,
        analysis,
        autoAssignmentCandidates,
        handleAutoAssignMissing,
        assignmentSaving,
        availableDays,
        handleAddFromSummary,
        handleSaveAssignment,
        assignmentDraft,
        setAssignmentDraft,
        resetAssignmentDraft,
        assignments,
        assignmentsLoading,
        handleEditAssignment,
        handleDeleteAssignment,
    };
}

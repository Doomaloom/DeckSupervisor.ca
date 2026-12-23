import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";

import {
    requestAssignmentsApi,
    type MatchedSessionSummary,
    sessionMatchApi,
} from "../../../lib/serverApi";

import { parseRosterCsvLocal, matchLocalCsvToSessions } from "../../../shared/csv/csvUtils";

import { managesSwimming, SWIMMING } from "../../../state/api/accounts/accountCapabilities";

import { loadRequestAssignments } from "../../../state/api/rosters/rosterEditsAssignments";

import { isSupersededRead } from "../../../state/api/sessions/sessionsLoader";

import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

import type { RequestAssignment } from "../../../types/app";

import { assignmentIssues, mapAssignment, saveMissingAssignments } from "./assignmentSaves";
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

type CentreSource = Pick<MatchedSessionSummary, "centre_id" | "centre_name" | "archived_at">;

function indexCentres(sessions: CentreSource[]) {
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
    const { user, capabilities } = useAuth();
    const workspace = usePrivateWorkspace();
    const privateGeneration = useRef(0);
    const pendingAutoSave = useRef<object | null>(null);
    const privateIdentity = useRef(user?.id);
    const verified = Boolean(user && capabilities?.accountId === user.id);
    const canEditAssignments = verified && managesSwimming(capabilities);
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

    const scopeOf = useSessionLoaderScope(user?.id);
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

    function clearPrivateFiles() {
        privateGeneration.current += 1;
        if (pendingAutoSave.current) {
            pendingAutoSave.current = null;
            setAssignmentSaving(false);
        }
        setRequestsFile(null);
        setRosterFile(null);
        setAnalysis(null);
        setStatus("");
        setError("");
    }

    useEffect(() => {
        const identityChanged = privateIdentity.current !== user?.id;
        privateIdentity.current = user?.id;
        if (identityChanged || workspace.isLocked) clearPrivateFiles();
    }, [workspace.isLocked, user?.id]);

    useEffect(() => workspace.onClear(clearPrivateFiles), [workspace.onClear, workspace.workspace]);

    useEffect(() => {
        let active = true;
        setAssignments([]);
        setCentres(indexCentres([]));
        setError("");
        setAssignmentSaving(false);
        if (!verified) {
            setAssignmentsLoading(false);
            return;
        }
        const loadAssignments = async () => {
            setAssignmentsLoading(true);
            try {
                const filters = { programId: SWIMMING, centreId: centreFilter };
                const assignRes = await loadRequestAssignments(scopeOf(), { ...filters, includeCentres: true });
                if (!active) return;
                // Missing centre data can mean the projection failed. An empty list is authoritative.
                const places = assignRes.centres ?? await sessionMatchApi.match(filters)
                    .then(result => result.sessions)
                    .catch(() => []);
                if (!active) return;
                const available = indexCentres(places);
                setCentres(available);
                setAssignments(
                    sortAssignments(
                        (assignRes.assignments ?? []).map((row) =>
                            mapAssignment(row, available.names),
                        ),
                    ),
                );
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
            // Stop further chunks after leaving Requests or changing access.
            pendingAutoSave.current = null;
        };
    }, [generation, scopeOf, centreFilter, verified, user?.id]);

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
        if (workspace.isLocked) {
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
        if (workspace.isLocked) {
            setError("Import is unavailable until participant data is ready.");
            return;
        }

        setError("");
        const generation = privateGeneration.current;
        setStatus("Processing roster/export CSV...");
        setAnalysis(null);
        setIsLoading(true);

        try {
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
            const fields = { event_id: eventId, term, instructor_label: instructor };
            let response;
            if (assignmentDraft.id) {
                response = await requestAssignmentsApi.update(assignmentDraft.id, fields);
            } else {
                const centreId = resolveCentreId(location);
                if (!centreId) {
                    setError("Enter a unique centre name from the available swimming sessions.");
                    return;
                }
                response = await requestAssignmentsApi.create({
                    program_id: SWIMMING,
                    centre_id: centreId,
                    ...fields,
                });
            }
            if (startedGeneration !== generationRef.current) {
                return;
            }
            const nextAssignment = mapAssignment(
                response.assignment,
                centreNameById,
            );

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
            await requestAssignmentsApi.remove(assignment.id);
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
        if (assignmentSaving || pendingAutoSave.current || workspace.isLocked) return;

        const operation = {};
        const startedGeneration = generationRef.current;
        pendingAutoSave.current = operation;
        const active = () =>
            pendingAutoSave.current === operation && generationRef.current === startedGeneration;

        setError("");
        setAssignmentSaving(true);
        try {
            const result = await saveMissingAssignments(
                autoAssignmentCandidates,
                centres,
                active,
            );
            if (!active() || !result) return;
            const { created, failures, skipped } = result;
            if (created.length) {
                setAssignments(current => sortAssignments([...current, ...created]));
            }
            setError(assignmentIssues(skipped, failures));
            const count = `${created.length} missing assignment${created.length === 1 ? "" : "s"}`;
            setStatus(`Saved ${count}${failures.length ? "" : " automatically"}.`);
        } finally {
            if (active()) {
                pendingAutoSave.current = null;
                setAssignmentSaving(false);
            }
        }
    };

    return {
        view: "ready" as const,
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

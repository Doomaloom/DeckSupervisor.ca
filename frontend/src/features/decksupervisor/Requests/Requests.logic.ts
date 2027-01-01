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

import { loadRequestAssignments } from "../../../state/api/staffing/requestAssignments";

import { isSupersededRead } from "../../../state/api/sessions/sessionsLoader";

import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

import type { RequestAssignment } from "../../../types/app";

import { reviewClasses, comparisons, candidate } from "./review";
import { type Candidate, assignmentIssues, mapAssignment, saveMissingAssignments } from "./assignmentSaves";
import { analyzeInstructorRequests, parseRequestsCsv } from "./requestsAnalysis";

import type { RequestsAnalysisResult } from "./requestsAnalysisTypes";

import { buildAssignmentKey, sortAssignments } from "./utils/assignmentKeys";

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
    const [reload, setReload] = useState(0);

    function clearPrivateFiles() {
        privateGeneration.current += 1;
        if (pendingAutoSave.current) {
            pendingAutoSave.current = null;
            setAssignmentSaving(false);
        }
        setRequestsFile(null);
        setRosterFile(null);
        setAnalysis(null);
        setAssignmentDraft(emptyAssignmentDraft);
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
    }, [generation, scopeOf, centreFilter, verified, user?.id, reload]);

    const classes = useMemo(
        () => analysis && rosterFile ? reviewClasses(rosterFile, analysis.matches, assignments) : [],
        [analysis, rosterFile, assignments],
    );
    const groups = useMemo(() => comparisons(classes), [classes]);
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
            // Check scheduling conflicts without replacing the managed centre
            // index. A location can have registered classes before its first session.
            matchLocalCsvToSessions(parsed.candidates, matchRes.sessions ?? []);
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

    const handleEditAssignment = (assignment: RequestAssignment) => {
        beginAssignmentDraft({
            id: assignment.id,
            updatedAt: assignment.updatedAt,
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

    function refreshRefusedAssignment(error: unknown) {
        // Stale versions and assignments outside the current scope both return
        // 403. Only the normal scoped list can tell us what is still visible.
        if (!(error instanceof Error) || !("status" in error) || error.status !== 403) return false;
        resetAssignmentDraft();
        setStatus("This assignment changed or is no longer available. Review the latest choices before trying again.");
        setReload(value => value + 1);
        return true;
    }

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
            const course = classes.find(c=>c.key===buildAssignmentKey(eventId,term,location));
            const fields = { event_id: eventId, term, instructor_label: instructor, ...(course && candidate(course,instructor).schedule) };
            let response;
            if (assignmentDraft.id) {
                response = await requestAssignmentsApi.update(assignmentDraft.id, {
                    ...fields,
                    expected_updated_at: assignmentDraft.updatedAt,
                });
            } else {
                const centreId = resolveCentreId(location);
                if (!centreId) {
                    setError("Enter a unique centre name from your swimming locations.");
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
            if (assignmentDraft.id && refreshRefusedAssignment(saveError)) return;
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

    const handleDeleteAssignment = async (assignment: RequestAssignment, reopen = false) => {
        if (!canEditAssignments) {
            setError("You do not have permission to delete request assignments.");
            return;
        }
        if (
            !confirm(
                reopen ? `Reopen ${assignment.eventId} and remove the supervisor lock for ${assignment.instructor}?` : `Delete assignment for ${assignment.eventId} (${assignment.term})?`,
            )
        ) {
            return;
        }

        setError("");
        setAssignmentSaving(true);
        const startedGeneration = generationRef.current;
        try {
            await requestAssignmentsApi.remove(assignment.id, assignment.updatedAt);
            if (startedGeneration !== generationRef.current) {
                return;
            }
            setAssignments((current) =>
                current.filter((entry) => entry.id !== assignment.id)
            );
            if (assignmentDraft.id === assignment.id) {
                resetAssignmentDraft();
            }
            setStatus(reopen ? "Assignment reopened. Review before locking again." : "Assignment deleted.");
        } catch (deleteError) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            if (refreshRefusedAssignment(deleteError)) return;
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

    const saveChoices = async (selected: Candidate[], automatic = false) => {
        if (!canEditAssignments) {
            setError("You do not have permission to save request assignments.");
            return;
        }
        if (selected.length === 0) {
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
                selected,
                centres,
                active,
            );
            if (!active() || !result) return;
            const { created, failures, skipped } = result;
            if (created.length) {
                setAssignments(current => sortAssignments([...current, ...created]));
            }
            setError(assignmentIssues(skipped, failures));
            const count = `${created.length} assignment${created.length === 1 ? "" : "s"}`;
            setStatus(`Confirmed and locked ${count}${automatic ? " automatically" : ""}.`);
        } finally {
            if (active()) {
                pendingAutoSave.current = null;
                setAssignmentSaving(false);
            }
        }
    };

    return {
        view: "ready" as const,
        importLocked: workspace.isLocked,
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

        saveChoices,
        classes,
        groups,
        assignmentSaving,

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

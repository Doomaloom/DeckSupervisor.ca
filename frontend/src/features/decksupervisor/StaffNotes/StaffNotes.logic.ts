import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../../../app/providers/AuthContext";

import { useCurrentSession } from "../../../app/hooks/useCurrentSession";

import { useCurrentTeam } from "../../../app/hooks/useCurrentTeam";

import { useCurrentTerm } from "../../../app/hooks/useCurrentTerm";

import { getCurrentSessionId } from "../../../lib/storage/sessionStorage";

import { showAppNotice } from "../../../lib/browser/appNotice";

import { type StaffEntryScope } from "../../../lib/serverApi";

import { isSupersededRead } from "../../../state/api/sessions/sessionsLoader";

import { useSessionGeneration, useSessionLoaderScope } from "../../../state/api/sessions/sessionsScope";

import { useSessionInstructors } from "../Print/hooks/useSessionInstructors";

import { formatSessionContext, tabs } from "./constants";

import { useSessionReports } from "./hooks/useSessionReports";

import {
    createGuestStaffEntriesTransport,
    createRemoteStaffEntriesTransport,
} from "./staffEntriesTransport";

import type { NoteItem, TabKey, TodoItem } from "./types";

export function useStaffNotesLogic() {
    const { accountType, isGuest, user } = useAuth();
    const scopeOf = useSessionLoaderScope(user?.id);
    const generation = useSessionGeneration();
    const generationRef = useRef(generation);
    generationRef.current = generation;
    const notesWriteSeqRef = useRef(0);
    const { sessionId: currentSessionId, session: currentSession, access } =
        useCurrentSession();
    const { currentTeamId } = useCurrentTeam();
    const { currentTerm } = useCurrentTerm();
    const isFullTime = accountType === "full_time";
    const sessionId = isGuest ? getCurrentSessionId() : currentSessionId;
    const isSessionReady = isFullTime
        ? Boolean(currentTeamId && currentTerm)
        : Boolean(sessionId);
    const instructorNames = useSessionInstructors(true, currentSession);
    const [activeTab, setActiveTab] = useState<TabKey>("general");
    const [notes, setNotes] = useState<NoteItem[]>([]);
    const [todos, setTodos] = useState<TodoItem[]>([]);
    const [noteText, setNoteText] = useState("");
    const [employeeName, setEmployeeName] = useState("");
    const [todoText, setTodoText] = useState("");

    const currentSessionContext = useMemo(
        () =>
            formatSessionContext(
                currentSession?.session_day ?? null,
                currentSession?.location ?? null,
                currentSession?.session_season ?? null,
                currentSession?.session_year ?? null,
                currentSession?.start_date ?? null,
            ),
        [
            currentSession?.location,
            currentSession?.session_day,
            currentSession?.session_season,
            currentSession?.session_year,
            currentSession?.start_date,
        ],
    );

    const transport = useMemo(() => {
        if (isGuest) {
            if (!sessionId) {
                return null;
            }
            return createGuestStaffEntriesTransport({
                sessionId,
                currentSessionContext,
                instructorNames,
            });
        }
        if (isFullTime) {
            if (!currentTeamId || !currentTerm) {
                return null;
            }
            const entryScope: StaffEntryScope = {
                teamId: currentTeamId,
                season: currentTerm.season,
                year: currentTerm.year,
            };
            return createRemoteStaffEntriesTransport({
                scopeOf,
                entryScope,
                sessionId,
                isFullTime,
                currentSessionContext,
                instructorNames,
            });
        }
        if (!sessionId) {
            return null;
        }
        return createRemoteStaffEntriesTransport({
            scopeOf,
            entryScope: { sessionId },
            sessionId,
            isFullTime,
            currentSessionContext,
            instructorNames,
        });
    }, [
        currentSessionContext,
        currentTeamId,
        currentTerm,
        instructorNames,
        isFullTime,
        isGuest,
        scopeOf,
        sessionId,
    ]);

    const {
        reports,
        activeReportId,
        reportTitle,
        reportDraft,
        reportStatus,
        selectedReport,
        canCreateReports,
        canEditSelectedReport,
        isReportInputDisabled,
        reportInstructorOptions,
        updateReportDraft,
        handleReportTitleChange,
        handleSelectReport,
        handleCreateReport,
        handleDeleteReport,
        handleExportReport,
        isExportingReport,
        setLoadedReports,
        clearReports,
    } = useSessionReports({
        activeTab,
        sessionId,
        currentSessionContext,
        isSessionReady,
        isGuest,
        isFullTime,
        userId: user?.id ?? null,
        accessMode: access.mode,
        instructorNames,
        generation,
        transport,
    });

    const activeConfig = useMemo(
        () => tabs.find((tab) => tab.key === activeTab) ?? tabs[0],
        [activeTab],
    );

    const visibleTabs = useMemo(
        () => (isFullTime ? tabs.filter((tab) => tab.key !== "todo") : tabs),
        [isFullTime],
    );

    useEffect(() => {
        if (visibleTabs.some((tab) => tab.key === activeTab)) {
            return;
        }
        setActiveTab(visibleTabs[0]?.key ?? "general");
    }, [activeTab, visibleTabs]);

    useEffect(() => {
        if (!transport) {
            setNotes([]);
            setTodos([]);
            clearReports();
            return;
        }
        let active = true;
        const startedWriteSeq = notesWriteSeqRef.current;
        setNotes([]);
        setTodos([]);
        clearReports();
        const load = async () => {
            try {
                if (activeTab === "report") {
                    const loadedReports = await transport.loadReports();
                    if (!active || startedWriteSeq !== notesWriteSeqRef.current) return;
                    setLoadedReports(loadedReports);
                    return;
                }
                const loaded = await transport.loadNotes(activeTab);
                if (!active || startedWriteSeq !== notesWriteSeqRef.current) return;
                setNotes(loaded.notes);
                setTodos(loaded.todos);
            } catch (error) {
                if (isSupersededRead(error)) {
                    if (active) {
                        setNotes([]);
                        setTodos([]);
                        clearReports();
                    }
                    return;
                }
                if (active) {
                    showAppNotice(
                        `Failed to load ${activeTab === "report" ? "reports" : "notes"
                        }: ${error instanceof Error
                            ? error.message
                            : "Unknown error"
                        }`,
                        "error",
                    );
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [
        activeTab,
        clearReports,
        generation,
        setLoadedReports,
        transport,
    ]);

    useEffect(() => {
        if (!employeeName) {
            return;
        }
        if (!instructorNames.includes(employeeName)) {
            setEmployeeName("");
        }
    }, [employeeName, instructorNames]);

    const handleAddNote = async () => {
        if (!sessionId || !transport) {
            return;
        }
        if (activeConfig.type !== "note") {
            return;
        }
        const trimmed = noteText.trim();
        if (!trimmed) {
            return;
        }
        const canWriteRemote = Boolean(
            user?.id && (access.mode === "owner" || access.mode === "shared"),
        );
        if (transport.isGuest || canWriteRemote) {
            const startedGeneration = generationRef.current;
            notesWriteSeqRef.current += 1;
            try {
                const created = await transport.addNote({
                    tab: activeTab,
                    text: trimmed,
                    employeeName: employeeName.trim() || undefined,
                    current: notes,
                });
                if (!created || startedGeneration !== generationRef.current) {
                    return;
                }
                setNotes((current) => [created, ...current]);
            } catch (error) {
                if (startedGeneration !== generationRef.current) {
                    return;
                }
                console.error("Failed to add note", error);
                showAppNotice(
                    `Failed to add note: ${error instanceof Error ? error.message : "Unknown error"
                    }`,
                    "error",
                );
                return;
            }
        }
        setNoteText("");
        setEmployeeName("");
    };

    const handleDeleteNote = async (id: string) => {
        if (!sessionId || !transport) {
            return;
        }
        const startedGeneration = generationRef.current;
        notesWriteSeqRef.current += 1;
        try {
            await transport.deleteNote(id, activeTab, notes);
            if (startedGeneration !== generationRef.current) {
                return;
            }
            setNotes((current) => current.filter((item) => item.id !== id));
        } catch (error) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            showAppNotice(
                `Failed to delete note: ${error instanceof Error ? error.message : "Unknown error"
                }`,
                "error",
            );
        }
    };

    const handleAddTodo = async () => {
        if (!sessionId || !transport) {
            return;
        }
        const trimmed = todoText.trim();
        if (!trimmed) {
            return;
        }
        const canWriteRemote = Boolean(
            user?.id && (access.mode === "owner" || access.mode === "shared"),
        );
        if (transport.isGuest || canWriteRemote) {
            const startedGeneration = generationRef.current;
            notesWriteSeqRef.current += 1;
            try {
                const created = await transport.addTodo({
                    text: trimmed,
                    current: todos,
                });
                if (!created || startedGeneration !== generationRef.current) {
                    return;
                }
                setTodos((current) => [created, ...current]);
            } catch (error) {
                if (startedGeneration !== generationRef.current) {
                    return;
                }
                console.error("Failed to add todo", error);
                showAppNotice(
                    `Failed to add todo: ${error instanceof Error ? error.message : "Unknown error"
                    }`,
                    "error",
                );
                return;
            }
        }
        setTodoText("");
    };

    const handleToggleTodo = async (id: string) => {
        if (!sessionId || !transport) {
            return;
        }
        const target = todos.find((item) => item.id === id);
        if (!target) return;
        const startedGeneration = generationRef.current;
        notesWriteSeqRef.current += 1;
        try {
            const done = await transport.toggleTodo(target, todos);
            if (startedGeneration !== generationRef.current) {
                return;
            }
            setTodos((current) =>
                current.map((item) =>
                    item.id === id ? { ...item, done } : item
                )
            );
        } catch (error) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            showAppNotice(
                `Failed to update todo: ${error instanceof Error ? error.message : "Unknown error"
                }`,
                "error",
            );
        }
    };

    const handleDeleteTodo = async (id: string) => {
        if (!sessionId || !transport) {
            return;
        }
        const startedGeneration = generationRef.current;
        notesWriteSeqRef.current += 1;
        try {
            await transport.deleteTodo(id, todos);
            if (startedGeneration !== generationRef.current) {
                return;
            }
            setTodos((current) => current.filter((item) => item.id !== id));
        } catch (error) {
            if (startedGeneration !== generationRef.current) {
                return;
            }
            showAppNotice(
                `Failed to delete todo: ${error instanceof Error ? error.message : "Unknown error"
                }`,
                "error",
            );
        }
    };

    const canWriteDbNotes = !isFullTime && Boolean(user?.id) &&
        (access.mode === "owner" || access.mode === "shared");
    const isEditable = isGuest || canWriteDbNotes;
    const canEditEntry = (createdBy?: string) =>
        isGuest ||
        (canWriteDbNotes &&
            (access.mode === "owner" || createdBy === user?.id));

    const listEmptyLabel = activeConfig.type === "todo"
        ? "No todo items yet."
        : activeConfig.type === "report"
            ? isFullTime
                ? "No team member reports found for the selected term."
                : "No reports yet."
            : isFullTime
                ? "No team member notes found for this tab in the selected term."
                : "No notes yet.";
    const isAddNoteDisabled = !isSessionReady || noteText.trim() === "" ||
        !isEditable;
    const isAddTodoDisabled = !isSessionReady || todoText.trim() === "" ||
        !isEditable;

    return {
        view: "ready" as const,
        isSessionReady,
        isFullTime,
        visibleTabs,
        activeTab,
        setActiveTab,
        activeConfig,
        isEditable,
        todoText,
        setTodoText,
        handleAddTodo,
        isAddTodoDisabled,
        todos,
        canEditEntry,
        listEmptyLabel,
        handleToggleTodo,
        handleDeleteTodo,
        reports,
        activeReportId,
        handleSelectReport,
        canCreateReports,
        handleCreateReport,
        selectedReport,
        canEditSelectedReport,
        handleDeleteReport,
        handleExportReport,
        isExportingReport,
        reportStatus,
        reportTitle,
        handleReportTitleChange,
        isReportInputDisabled,
        reportDraft,
        updateReportDraft,
        reportInstructorOptions,
        instructorNames,
        employeeName,
        setEmployeeName,
        noteText,
        setNoteText,
        handleAddNote,
        isAddNoteDisabled,
        notes,
        handleDeleteNote,
    };

}

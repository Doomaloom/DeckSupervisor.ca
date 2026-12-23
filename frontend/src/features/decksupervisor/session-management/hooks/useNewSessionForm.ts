import { type FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { loadSessions, saveSessions, type StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import { getStorageScope } from "../../../../lib/storage/storageScope";
import { getYearFromDate } from "../../../../shared/session/sessionLabels";
import type { InstructorEntry } from "../types";
import { guestSessionDraft, resolveGuestSessionDraft } from "../utils/guestSessionDraft";

type GuestSelection = {
    selectSessionAndSyncDay: (sessionId: string, sessionDay: string) => void;
    refreshScope: () => void;
};

export function useNewSessionForm({ selectSessionAndSyncDay, refreshScope }: GuestSelection) {
    const navigate = useNavigate();
    const [draft, setDraft] = useState(() => guestSessionDraft());
    const [instructors, setInstructors] = useState<InstructorEntry[]>([{ name: "" }]);
    const [saveMessage, setSaveMessage] = useState("");

    useEffect(() => {
        if (draft.sessionYear || !draft.startDate) return;
        const year = getYearFromDate(draft.startDate);
        if (year) setDraft((current) => ({ ...current, sessionYear: String(year) }));
    }, [draft.sessionYear, draft.startDate]);

    function addInstructor() {
        setInstructors((current) => [...current, { name: "" }]);
    }

    function updateInstructor(index: number, name: string) {
        setInstructors((current) => current.map((row, i) => i === index ? { ...row, name } : row));
    }

    function handleSaveSession(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (getStorageScope() !== "guest") return;
        const resolved = resolveGuestSessionDraft(draft);
        if (!resolved.fields) {
            setSaveMessage(resolved.error);
            return;
        }
        const session: StoredSessionEntry = {
            id: crypto.randomUUID(),
            ...resolved.fields,
            instructors: instructors.filter((row) => row.name.trim()),
        };
        saveSessions([...loadSessions(), session]);
        selectSessionAndSyncDay(session.id, session.sessionDay);
        refreshScope();
        navigate("/manage-sessions");
    }

    return { draft, setDraft, instructors, saveMessage, handleSaveSession, addInstructor, updateInstructor };
}

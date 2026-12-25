import { type Dispatch, type FormEvent, type SetStateAction, useRef, useState } from "react";
import { useAuth } from "../../../app/providers/AuthContext";
import { ActionButton, Card, Notice, TextInput } from "../../../general-components";
import type { RequestError } from "../../../lib/http/request";
import { type SessionLinkAccount, sessionsApi, type SwimmingSessionInstructor } from "../../../lib/serverApi";
import InstructorName from "../InstructorName";
import { lookupPause } from "../instructorLookup";
import { duplicateInstructorLink } from "../session-management/utils/instructorLinks";
import { isConflictError } from "../session-management/utils/swimmingSessions";
import { type EditableInstructorRow } from "./sessionDrafts";

function InstructorLinkRow({
    sessionId,
    instructor,
    busy,
    onLinked,
    onError,
}: {
    sessionId: string;
    instructor: SwimmingSessionInstructor;
    busy: boolean;
    onLinked: (instructorId: string, accountId: string | null) => void;
    onError: (message: string) => void;
}) {
    const { user } = useAuth();
    const [email, setEmail] = useState("");
    // Editing the email invalidates an earlier lookup, even if its response arrives last.
    const lookupVersion = useRef(0);
    const [match, setMatch] = useState<{ account: SessionLinkAccount; email: string }>();
    const [working, setWorking] = useState(false);

    async function handleLookup(event: FormEvent) {
        event.preventDefault();
        const trimmed = email.trim();
        if (!user || !trimmed || working || busy) return;
        const pause = lookupPause("email", user.id);
        if (pause) return onError(pause);
        const version = ++lookupVersion.current;
        setWorking(true);
        setMatch(undefined);
        onError("");
        try {
            const { account } = await sessionsApi.lookupLinkAccount(sessionId, trimmed);
            if (lookupVersion.current === version) setMatch({ account, email: trimmed });
        } catch (error) {
            const pause = lookupPause("email", user.id, error);
            if (lookupVersion.current === version) {
                onError(pause ?? ((error as RequestError | undefined)?.status === 404
                    ? "No confirmed account matched that exact email."
                    : "Account lookup unavailable. Try again later."));
            }
        } finally {
            setWorking(false);
        }
    }

    async function handleLink(accountId: string | null) {
        if (working || busy) return;
        setWorking(true);
        onError("");
        try {
            await sessionsApi.linkInstructor(sessionId, instructor.id, accountId);
            setEmail("");
            setMatch(undefined);
            onLinked(instructor.id, accountId);
        } catch (err) {
            if (isConflictError(err)) {
                onError("This account is already linked to another instructor in this session.");
            } else {
                onError("Could not update instructor link.");
            }
        } finally {
            setWorking(false);
        }
    }

    return (
        <div className="space-y-2 rounded-2xl border border-secondary/20 bg-bg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-secondary">
                        {instructor.display_name || "Instructor"}
                    </span>
                    <span className="rounded-full border border-secondary/30 bg-accent px-2.5 py-0.5 text-xs font-semibold text-secondary">
                        {instructor.account_id ? "Direct link active" : "Unlinked"}
                    </span>
                </div>
                {instructor.account_id && (
                    <ActionButton
                        size="sm"
                        variant="outline"
                        disabled={busy || working}
                        onClick={() => void handleLink(null)}
                    >
                        Unlink
                    </ActionButton>
                )}
            </div>
            {!instructor.account_id && (
                <div className="space-y-2">
                    <form
                        className="flex flex-wrap items-end gap-2"
                        onSubmit={(e) => void handleLookup(e)}
                    >
                        <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-secondary">
                            Account email
                            <TextInput
                                type="email"
                                autoComplete="off"
                                required
                                placeholder="instructor@example.com"
                                aria-label={`Account email for ${instructor.display_name || instructor.id}`}
                                value={email}
                                onChange={(e) => {
                                    lookupVersion.current++;
                                    setEmail(e.target.value);
                                    setMatch(undefined);
                                }}
                            />
                        </label>
                        <ActionButton
                            type="submit"
                            size="sm"
                            disabled={busy || working || !email.trim()}
                        >
                            Find account
                        </ActionButton>
                    </form>
                    {match && match.email === email.trim() && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-accent px-3 py-2 text-sm">
                            <span>{match.account.display_name || match.email}</span>
                            <ActionButton
                                size="sm"
                                variant="primary"
                                disabled={busy || working}
                                onClick={() => void handleLink(match.account.id)}
                            >
                                Link instructor
                            </ActionButton>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

type Props = {
    sessionId: string;
    savedInstructors: SwimmingSessionInstructor[];
    instructorRows: EditableInstructorRow[];
    setInstructorRows: Dispatch<SetStateAction<EditableInstructorRow[]>>;
    busy: boolean;
    linkError: string;
    onLinkError: (message: string) => void;
    onLinked: (instructorId: string, accountId: string | null) => void;
    onSave: (event: FormEvent) => void;
};

export function SessionInstructorEditor({
    sessionId,
    savedInstructors,
    instructorRows,
    setInstructorRows,
    busy,
    linkError,
    onLinkError,
    onLinked,
    onSave,
}: Props) {
    const nextKey = useRef(1);
    const duplicate = duplicateInstructorLink(instructorRows);

    function addInstructor() {
        const clientKey = `new-${nextKey.current++}`;
        setInstructorRows(rows => [...rows, { clientKey, display_name: "", account_id: null }]);
    }

    return (
        <Card className="space-y-4">
            <form className="space-y-4" onSubmit={event => duplicate ? event.preventDefault() : onSave(event)}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-lg font-semibold">Schedule Instructors</h4>
                    <ActionButton
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={addInstructor}
                    >
                        Add instructor
                    </ActionButton>
                </div>
                {instructorRows.length === 0 ? (
                    <p className="text-sm text-secondary/75">
                        No schedule instructors yet. Add one to build the roster.
                    </p>
                ) : (
                    <div className="space-y-3">
                        {instructorRows.map((row, idx) => (
                            <div key={row.clientKey} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
                                <InstructorName row={row} sessionId={sessionId} busy={busy}
                                    label={`Instructor ${idx + 1} name`}
                                    onChange={change => setInstructorRows(rows => rows.map(item =>
                                        item.clientKey === row.clientKey ? { ...item, ...change } : item))}
                                />
                                <ActionButton
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() =>
                                        setInstructorRows((rows) =>
                                            rows.filter((item) => item.clientKey !== row.clientKey),
                                        )
                                    }
                                >
                                    Remove instructor
                                </ActionButton>
                            </div>
                        ))}
                    </div>
                )}
                {duplicate && <Notice tone="danger" role="alert">{duplicate}</Notice>}
                <ActionButton type="submit" variant="primary" disabled={busy || !!duplicate}>
                    Save instructors
                </ActionButton>
            </form>

            {savedInstructors.length > 0 && (
                <section
                    aria-label="Direct Instructor Account Links"
                    className="space-y-3 border-t border-secondary/15 pt-4"
                >
                    <h5 className="text-base font-semibold">
                        Direct Account Linking (No Team Required)
                    </h5>
                    {linkError && (
                        <Notice tone="danger" role="alert">
                            {linkError}
                        </Notice>
                    )}
                    <div className="space-y-3">
                        {savedInstructors.map((inst) => (
                            <InstructorLinkRow
                                key={inst.id}
                                sessionId={sessionId}
                                instructor={inst}
                                busy={busy}
                                onError={onLinkError}
                                onLinked={onLinked}
                            />
                        ))}
                    </div>
                </section>
            )}
        </Card>
    );
}

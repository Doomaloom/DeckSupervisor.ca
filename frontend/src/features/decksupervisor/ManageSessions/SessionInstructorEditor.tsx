import { XMarkIcon } from "@heroicons/react/24/outline";
import { type Dispatch, type FormEvent, type SetStateAction, useRef, useState } from "react";
import { ActionButton, Card, Notice } from "../../../general-components";
import InstructorName from "../InstructorName";
import { duplicateInstructorLink } from "../session-management/utils/instructorLinks";
import { InstructorLinkDialog } from "./InstructorLinkDialog";
import type { EditableInstructorRow } from "./sessionDrafts";

type Props = {
    sessionId: string;
    lockError: string;
    instructorRows: EditableInstructorRow[];
    setInstructorRows: Dispatch<SetStateAction<EditableInstructorRow[]>>;
    busy: boolean;
    onLink: (instructorId: string, accountId: string | null) => Promise<void>;
    onSave: (event: FormEvent) => void;
};

export function SessionInstructorEditor({
    sessionId,
    lockError,
    instructorRows,
    setInstructorRows,
    busy,
    onLink,
    onSave,
}: Props) {
    const nextKey = useRef(1);
    const [linkKey, setLinkKey] = useState<string>();
    const [unlinkError, setUnlinkError] = useState<string>();
    const linkIndex = instructorRows.findIndex(row => row.clientKey === linkKey);
    const target = instructorRows[linkIndex];
    const duplicate = duplicateInstructorLink(instructorRows);

    function addInstructor() {
        const clientKey = `new-${nextKey.current++}`;
        setInstructorRows(rows => [...rows, { clientKey, display_name: "", account_id: null }]);
    }

    async function unlink(row: EditableInstructorRow) {
        if (!row.id) return;
        setUnlinkError(undefined);
        try {
            await onLink(row.id, null);
        } catch {
            setUnlinkError(row.clientKey);
        }
    }

    return (
        <Card className="space-y-4">
            <form className="space-y-4" onSubmit={event => duplicate || lockError ? event.preventDefault() : onSave(event)}>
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
                        {instructorRows.map((row, idx) => {
                            const action = row.account_id ? "Unlink" : "Link";
                            const removeLabel = `Remove instructor ${idx + 1}`;
                            return (
                                <div key={row.clientKey} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1">
                                    <InstructorName row={row} sessionId={sessionId} busy={busy}
                                        label={`Instructor ${idx + 1} name`}
                                        onChange={change => setInstructorRows(rows => rows.map(item =>
                                            item.clientKey === row.clientKey ? { ...item, ...change } : item))}
                                        actions={
                                            <div className="col-start-2 row-start-2 flex gap-2">
                                                <ActionButton variant="outline" size="sm" disabled={busy}
                                                    className="min-h-11 min-w-18"
                                                    aria-label={`${action} account for instructor ${idx + 1}`}
                                                    onClick={() => row.account_id ? void unlink(row) : setLinkKey(row.clientKey)}>
                                                    {action}
                                                </ActionButton>
                                                <ActionButton variant="danger" size="sm" disabled={busy}
                                                    title={removeLabel} aria-label={removeLabel}
                                                    className="grid size-11 place-items-center"
                                                    onClick={() => setInstructorRows(rows =>
                                                        rows.filter(item => item.clientKey !== row.clientKey))}>
                                                    <XMarkIcon aria-hidden className="size-5" />
                                                </ActionButton>
                                            </div>
                                        }
                                    />
                                    {unlinkError === row.clientKey && (
                                        <p className="col-span-full text-sm text-danger" role="alert">Could not unlink instructor.</p>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
                {lockError && <Notice tone="danger" role="alert">{lockError}</Notice>}
                {duplicate && <Notice tone="danger" role="alert">{duplicate}</Notice>}
                <ActionButton type="submit" variant="primary" disabled={busy || !!duplicate || !!lockError}>
                    Save instructors
                </ActionButton>
            </form>
            {target && (
                <InstructorLinkDialog sessionId={sessionId} row={target} number={linkIndex + 1} busy={busy}
                    onClose={() => setLinkKey(undefined)}
                    onConfirm={async account => {
                        if (target.id) return onLink(target.id, account.id);
                        setInstructorRows(rows => rows.map(row => row.clientKey === target.clientKey ? {
                            ...row,
                            display_name: row.display_name.trim() || account.display_name || "",
                            link_account_id: account.id,
                            choice: { id: account.id, detail: account.display_name || "Account selected" },
                        } : row));
                    }}
                />
            )}
        </Card>
    );
}

import { type Dispatch, type FormEvent, type SetStateAction, useRef } from "react";
import { ActionButton, Card, Select, TextInput } from "../../../general-components";
import {
    type SwimmingPool,
    type SwimmingSession,
    type SwimmingSessionInstructor,
} from "../../../lib/serverApi";
import { normalizeTimeInput } from "../session-management/utils/swimmingSessions";
import { type EditableClassRow } from "./sessionDrafts";

type Props = {
    session: SwimmingSession;
    savedInstructors: SwimmingSessionInstructor[];
    pools: SwimmingPool[];
    classRows: EditableClassRow[];
    setClassRows: Dispatch<SetStateAction<EditableClassRow[]>>;
    busy: boolean;
    onSave: (event: FormEvent) => void;
};

export function SessionClassEditor({ session, savedInstructors, pools, classRows, setClassRows, busy, onSave }: Props) {
    const nextKey = useRef(1);

    function addClass() {
        const clientKey = `cls-new-${nextKey.current++}`;
        setClassRows(rows => [...rows, {
            clientKey,
            code: "",
            level: "",
            session_instructor_id: savedInstructors[0]?.id ?? "",
            start_time: normalizeTimeInput(session.start_time),
            end_time: normalizeTimeInput(session.end_time),
            pool_id: "",
        }]);
    }

    function updateClass(key: string, fields: Partial<Omit<EditableClassRow, "original" | "clientKey">>) {
        setClassRows(rows => rows.map(row => row.clientKey === key ? { ...row, ...fields } : row));
    }

    // A saved class can keep its removed instructor until reassigned. A new
    // or renamed class must choose an instructor still on the schedule.
    function retainsRemovedInstructor(row: EditableClassRow) {
        return row.original?.code === row.code.trim() &&
            row.original.session_instructor_id === row.session_instructor_id &&
            !savedInstructors.some(inst => inst.id === row.session_instructor_id);
    }

    return (
        <Card>
            <form className="space-y-4" onSubmit={onSave}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-lg font-semibold">Classes</h4>
                    <ActionButton
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || savedInstructors.length === 0}
                        onClick={addClass}
                    >
                        Add class
                    </ActionButton>
                </div>
                {savedInstructors.length === 0 && (
                    <p className="text-sm text-secondary/75">
                        Save at least one schedule instructor before adding classes.
                    </p>
                )}
                {classRows.map((cls, idx) => (
                    <div
                        key={cls.clientKey}
                        className="grid grid-cols-1 gap-3 rounded-2xl border border-secondary/20 bg-bg p-3 md:grid-cols-6"
                    >
                        <label className="grid gap-1 text-xs font-medium text-secondary">
                            Class {idx + 1} code
                            <TextInput
                                required
                                value={cls.code}
                                onChange={(e) => updateClass(cls.clientKey, { code: e.target.value })}
                            />
                        </label>
                        <label className="grid gap-1 text-xs font-medium text-secondary">
                            Class {idx + 1} level
                            <TextInput
                                required
                                value={cls.level}
                                onChange={(e) => updateClass(cls.clientKey, { level: e.target.value })}
                            />
                        </label>
                        <label className="grid gap-1 text-xs font-medium text-secondary">
                            Class {idx + 1} instructor
                            <Select
                                required
                                value={cls.session_instructor_id}
                                onChange={(e) => updateClass(cls.clientKey, { session_instructor_id: e.target.value })}
                            >
                                <option value="">Select instructor</option>
                                {retainsRemovedInstructor(cls) && (
                                    <option value={cls.session_instructor_id}>Unassigned (instructor removed)</option>
                                )}
                                {savedInstructors.map((inst) => (
                                    <option key={inst.id} value={inst.id}>
                                        {inst.display_name || inst.id}
                                    </option>
                                ))}
                            </Select>
                        </label>
                        <label className="grid gap-1 text-xs font-medium text-secondary">
                            Class {idx + 1} start
                            <TextInput
                                type="time"
                                required
                                value={cls.start_time}
                                onChange={(e) => updateClass(cls.clientKey, { start_time: e.target.value })}
                            />
                        </label>
                        <label className="grid gap-1 text-xs font-medium text-secondary">
                            Class {idx + 1} end
                            <TextInput
                                type="time"
                                required
                                value={cls.end_time}
                                onChange={(e) => updateClass(cls.clientKey, { end_time: e.target.value })}
                            />
                        </label>
                        <div className="flex flex-col justify-between gap-2">
                            <label className="grid gap-1 text-xs font-medium text-secondary">
                                Class {idx + 1} pool
                                <Select
                                    value={cls.pool_id}
                                    onChange={(e) => updateClass(cls.clientKey, { pool_id: e.target.value })}
                                >
                                    <option value="">No pool</option>
                                    {pools.map((pool) => (
                                        <option key={pool.id} value={pool.id}>
                                            {pool.name}
                                        </option>
                                    ))}
                                </Select>
                            </label>
                            <ActionButton
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                    setClassRows((rows) =>
                                        rows.filter((item) => item.clientKey !== cls.clientKey),
                                    )
                                }
                            >
                                Remove class
                            </ActionButton>
                        </div>
                    </div>
                ))}
                <ActionButton
                    type="submit"
                    variant="primary"
                    disabled={busy || savedInstructors.length === 0}
                >
                    Save classes
                </ActionButton>
            </form>
        </Card>
    );
}

import { type FormEvent, useEffect, useState } from "react";
import { ActionButton, Card, EmptyState, Field, Notice, Select, TextInput } from "../../general-components";
import {
    coverageApi,
    type CoverageHistoryEntry,
    type CoverageFamily,
    type VacancyEntry,
    type SwimmingCentre,
} from "../../lib/serverApi";
import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import { formatErrorMessage, formatRoleLabel } from "./coverageSchedule";

export function CoverageHistorySection({
    centres,
    families,
    programId,
    centreId,
    familyId,
    fromDate,
    toDate,
    onProgramIdChange,
    onCentreIdChange,
    onFamilyIdChange,
    onFromDateChange,
    onToDateChange,
    onLoadHistory,
    entries,
    loading,
    error,
}: {
    centres: SwimmingCentre[];
    families: CoverageFamily[];
    programId: string;
    centreId: string;
    familyId: string;
    fromDate: string;
    toDate: string;
    onProgramIdChange: (v: string) => void;
    onCentreIdChange: (v: string) => void;
    onFamilyIdChange: (v: string) => void;
    onFromDateChange: (v: string) => void;
    onToDateChange: (v: string) => void;
    onLoadHistory: (event: FormEvent) => void;
    entries: CoverageHistoryEntry[] | undefined;
    loading: boolean;
    error: string;
}) {
    return (
        <section aria-labelledby="coverage-history-heading" className="flex flex-col gap-4">
            <h2 id="coverage-history-heading" className="text-xl font-semibold text-secondary">
                Coverage History
            </h2>

            <Card>
                <form
                    onSubmit={onLoadHistory}
                    className="grid grid-cols-1 gap-3 md:grid-cols-3 md:items-end"
                >
                    <Field label="Program ID">
                        <TextInput
                            value={programId}
                            onChange={(e) => onProgramIdChange(e.target.value)}
                        />
                    </Field>
                    <Field label="Centre">
                        <Select
                            aria-label="History centre"
                            value={centreId}
                            onChange={(e) => onCentreIdChange(e.target.value)}
                        >
                            <option value="">All centres</option>
                            {centres.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Family">
                        <Select
                            aria-label="History family"
                            value={familyId}
                            onChange={(e) => onFamilyIdChange(e.target.value)}
                        >
                            <option value="">All families</option>
                            {families.map((family) => (
                                <option key={family.id} value={family.id}>{family.name}</option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="From">
                        <TextInput
                            type="date"
                            value={fromDate}
                            onChange={(e) => onFromDateChange(e.target.value)}
                        />
                    </Field>
                    <Field label="To">
                        <TextInput
                            type="date"
                            value={toDate}
                            onChange={(e) => onToDateChange(e.target.value)}
                        />
                    </Field>
                    <ActionButton type="submit" variant="secondary" disabled={loading}>
                        Load history
                    </ActionButton>
                </form>
            </Card>

            {loading && <p role="status">Loading coverage history…</p>}
            {error && (
                <Notice tone="danger" role="alert">
                    {error}
                </Notice>
            )}
            {!loading && !error && (!entries || entries.length === 0) && (
                <EmptyState>No coverage history events match the current filters.</EmptyState>
            )}
            {!loading && entries && entries.length > 0 && (
                <Card className="min-w-0 overflow-x-auto" role="region" tabIndex={0} aria-label="Coverage history events">
                    <table className="w-full min-w-[42rem] border-collapse text-left text-xs text-secondary">
                        <thead>
                            <tr className="border-b border-secondary/20">
                                <th className="py-2 pr-3 font-semibold">Timestamp</th>
                                <th className="py-2 pr-3 font-semibold">Action</th>
                                <th className="py-2 pr-3 font-semibold">Role</th>
                                <th className="py-2 pr-3 font-semibold">Status</th>
                                <th className="py-2 pr-3 font-semibold">Version</th>
                                <th className="py-2 pr-3 font-semibold">Actor</th>
                                <th className="py-2 font-semibold">Shift Window</th>
                            </tr>
                        </thead>
                        <tbody>
                            {entries.map((entry) => (
                                <tr
                                    key={`${entry.request_id}-${entry.event_id}`}
                                    className="border-b border-secondary/10 last:border-b-0"
                                >
                                    <td className="py-2 pr-3">{entry.event_at}</td>
                                    <td className="py-2 pr-3 font-semibold">
                                        {entry.event_action}
                                    </td>
                                    <td className="py-2 pr-3">
                                        {formatRoleLabel(entry.role_code)}
                                    </td>
                                    <td className="py-2 pr-3">{entry.status}</td>
                                    <td className="py-2 pr-3">
                                        v{entry.event_version} (current v{entry.version})
                                    </td>
                                    <td className="py-2 pr-3">{entry.actor_capacity}</td>
                                    <td className="py-2">
                                        {entry.shift_starts_at} – {entry.shift_ends_at}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </Card>
            )}
        </section>
    );
}

const vacancyReasons: Record<string, string> = {
    entry_removed: "Schedule entry removed",
    instructor_unlinked: "Instructor unlinked",
    designation_revoked: "Supervisor designation revoked",
    supervisor_unavailable: "Supervisor unavailable",
};

export function VacanciesSection({ from, to, refresh }: { from: string; to: string; refresh: number }) {
    const [entries, setEntries] = useState<VacancyEntry[]>();
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        setEntries(undefined);
        setError("");
        coverageApi.vacancies(SWIMMING, from, to)
            .then((res) => {
                if (active) setEntries(res.vacancies);
            })
            .catch((err) => {
                if (active) setError(formatErrorMessage(err, "Could not load upcoming vacancies."));
            });
        return () => {
            active = false;
        };
    }, [from, to, refresh]);

    return (
        <section aria-labelledby="coverage-vacancies-heading" className="flex flex-col gap-3">
            <h2 id="coverage-vacancies-heading" className="text-xl font-semibold text-secondary">
                Upcoming Vacancies
            </h2>
            {error && <Notice tone="danger" role="alert">{error}</Notice>}
            {!error && !entries && <p role="status">Loading upcoming vacancies…</p>}
            {entries?.length === 0 && <EmptyState>No upcoming vacancies.</EmptyState>}
            {entries?.map((entry) => (
                <Card key={entry.duty_id}>
                    <p className="font-semibold">{formatRoleLabel(entry.role_code)} · {vacancyReasons[entry.reason] ?? entry.reason}</p>
                    <p className="text-sm">{entry.centre_name} · {entry.starts_at} – {entry.ends_at}</p>
                </Card>
            ))}
        </section>
    );
}

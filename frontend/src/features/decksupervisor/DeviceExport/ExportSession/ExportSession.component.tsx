import { Link } from "react-router-dom";
import { type SessionRecord } from "../../../../app/hooks/useCurrentSession";
import { ActionButton, Notice, PageShell, Select, Textarea, TextInput } from "../../../../general-components";
import { useGuestExport } from "./ExportSession.logic";

const panel = "rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md max-sm:p-4";

export function GuestExport(props: { session: SessionRecord; onClear: (clear: () => void) => () => void }) {
    const viewModel = useGuestExport(props);
    const {
        error,
        notice,
        instructor,
        loading,
        busy,
        setInstructor,
        setError,
        setNotice,
        instructors,
        refresh,
        courses,
        unassigned,
        selected,
        dateText,
        setDates,
        exportClasses,
        backup,
        restore,
    } = viewModel;
    return (
        <PageShell maxWidth="5xl" className="min-w-0">
            <header>
                <h2 className="text-2xl font-semibold text-secondary">Device Exports</h2>
                <p>
                    Guest downloads are prepared in this tab. Save an encrypted ID backup for repeat exports.
                </p>
            </header>
            {error && (
                <Notice tone="danger" role="alert">
                    {error}
                </Notice>
            )}
            {notice && (
                <Notice tone="success" role="status">
                    {notice}
                </Notice>
            )}
            <section className={panel}>
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <label className="flex min-w-0 max-w-full flex-col gap-2 text-sm font-semibold">
                        Instructor
                        <Select
                            className="max-lg:text-base"
                            value={instructor}
                            disabled={loading || busy}
                            onChange={(event) => {
                                setInstructor(event.target.value);
                                setError("");
                                setNotice("");
                            }}
                        >
                            <option value="">Choose an instructor</option>
                            {instructors.map((name) => (
                                <option key={name}>{name}</option>
                            ))}
                        </Select>
                    </label>
                    <ActionButton className="max-lg:min-h-11" disabled={busy || loading} onClick={refresh}>
                        Refresh loaded data
                    </ActionButton>
                </div>
                {loading ? (
                    <p className="mt-4" role="status">
                        Loading classes and saved assignments…
                    </p>
                ) : (
                    <>
                        {!courses.length && (
                            <p className="mt-4">
                                No classes are available for this session.{" "}
                                <Link className="underline" to="/rosters">
                                    Check the loaded rosters.
                                </Link>
                            </p>
                        )}
                        {unassigned.length > 0 && (
                            <p className="mt-4 text-header">
                                {unassigned.length} unassigned classes are excluded{" "}
                                {unassigned.map((course) => course.code).join(", ")}. Assign them in Schematic
                                or Rosters.
                            </p>
                        )}
                        {!!selected.length && (
                            <>
                                <p className="mt-5 font-semibold">
                                    {selected.length} classes ·{" "}
                                    {selected.reduce((count, course) => count + course.students.length, 0)}{" "}
                                    enrolled swimmers
                                </p>
                                <p className="mt-2 text-sm">
                                    Review dates for each class, including holidays and cancellations. Dates
                                    start from the session schedule. Edit them below using YYYY-MM-DD, one per
                                    line. Waitlisted swimmers and contact details are excluded.
                                </p>
                                <div className="mt-4 flex flex-col gap-3">
                                    {selected.map((course) => (
                                        <details
                                            key={course.code}
                                            className="rounded-2xl border border-secondary/20 bg-bg p-4 shadow-sm open:border-secondary/40 open:shadow-md"
                                        >
                                            <summary className="cursor-pointer font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-lg:py-2.5">
                                                {course.startTime} · {course.name} · {course.code} ·{" "}
                                                {course.students.length} swimmers
                                            </summary>
                                            <p className="my-2 text-sm">
                                                {course.location} · {course.level}
                                            </p>
                                            <ul className="mb-3 list-inside list-disc text-sm">
                                                {course.students.map((student, i) => (
                                                    <li key={`${student.id}:${i}`}>
                                                        {student.name} — {student.level || course.level}
                                                    </li>
                                                ))}
                                            </ul>
                                            <label className="flex flex-col gap-2">
                                                Lesson dates for {course.code}
                                                <Textarea
                                                    aria-label={`Lesson dates for ${course.code}`}
                                                    disabled={busy}
                                                    className="min-h-32 font-mono max-lg:text-base"
                                                    value={dateText(course)}
                                                    onChange={(event) => {
                                                        setDates((value) => ({
                                                            ...value,
                                                            [course.code]: event.target.value,
                                                        }));
                                                    }}
                                                />
                                            </label>
                                        </details>
                                    ))}
                                </div>
                            </>
                        )}
                        <ActionButton
                            className="mt-4 max-lg:min-h-11"
                            disabled={!selected.length || busy || loading}
                            onClick={() => void exportClasses()}
                        >
                            {viewModel.exporting ? "Preparing export…" : "Download instructor classes"}
                        </ActionButton>
                    </>
                )}
            </section>
            <section className={panel}>
                <h3 className="text-lg font-semibold">Keep IDs for repeat exports</h3>
                <p className="my-3 text-sm">
                    IDs in this tab clear on reload or sign-out. Save an encrypted backup after exporting. For
                    a repeat guest export, import the original roster, then restore the backup before editing
                    dates. Confirm the original IDs only for the same session. Keep your passphrase
                    separately, as it cannot be recovered. Older unencrypted ID backups can be restored
                    without a passphrase.
                </p>
                <label className="block mb-3">
                    Backup passphrase (at least 12 characters)
                    <TextInput
                        type="password"
                        autoComplete="new-password"
                        value={viewModel.password}
                        disabled={busy || loading}
                        onChange={(event) => viewModel.setPassword(event.target.value)}
                    />
                </label>
                <div className="flex flex-wrap items-center gap-4">
                    <ActionButton
                        className="max-lg:min-h-11"
                        disabled={busy || loading || !courses.length}
                        onClick={backup}
                    >
                        Download ID backup
                    </ActionButton>
                    <label className="flex min-w-0 max-w-full flex-col gap-2 text-sm">
                        Restore ID backup
                        <TextInput
                            className="w-full min-w-0 max-lg:text-base"
                            type="file"
                            accept=".json,application/json"
                            disabled={busy || loading || !courses.length}
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (file) void restore(file);
                            }}
                        />
                    </label>
                </div>
            </section>
        </PageShell>
    );
}

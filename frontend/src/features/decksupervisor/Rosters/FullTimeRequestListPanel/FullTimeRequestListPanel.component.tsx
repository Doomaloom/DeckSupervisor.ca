import {
    type FullTimeRequestListPanelProps,
    useFullTimeRequestListPanelLogic,
} from "./FullTimeRequestListPanel.logic";
import { RequestFields, TrackedRequest } from "./TrackedRequest";

function FullTimeRequestListPanel(props: FullTimeRequestListPanelProps) {
    const viewModel = useFullTimeRequestListPanelLogic(props);
    const {
        uploadInputRef,
        onImportCsv,
        onAutoAssign,
        draft,
        onDraftChange,
        onAddRequest,
        entries,
        nonAccommodatedCount,
        showOnlyNonAccommodated,
        setShowOnlyNonAccommodated,
        visibleEntries,
        onEntryChange,
        onReattemptEntry,
        onDeleteRequest,
    } = viewModel;
    return (
        <div className="flex flex-col gap-6">
            <section className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <input
                    ref={uploadInputRef}
                    className="hidden"
                    type="file"
                    accept=".csv"
                    onChange={(event) => {
                        onImportCsv(event.target.files?.[0] ?? null);
                        event.target.value = "";
                    }}
                />
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                    Request List
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xl font-semibold">Add Student Request</h3>
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className="rounded-2xl border border-secondary/30 bg-bg px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent max-lg:min-h-11"
                            onClick={() => uploadInputRef.current?.click()}
                        >
                            Import CSV
                        </button>
                        <button
                            type="button"
                            className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 max-lg:min-h-11"
                            onClick={onAutoAssign}
                        >
                            Auto Assign Requests
                        </button>
                    </div>
                </div>
                <p className="mt-3 text-sm text-secondary/70">
                    CSV columns: First Name, Last Name, Phone Number, Instructor Name
                </p>
                <div className="mt-5 grid gap-3 md:grid-cols-4">
                    <RequestFields value={draft} onChange={onDraftChange} />
                </div>
                <button
                    type="button"
                    className="mt-4 rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 max-lg:min-h-11"
                    onClick={onAddRequest}
                >
                    Add Request
                </button>
            </section>

            <section className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                            Tracked Requests
                        </p>
                        <h3 className="mt-2 text-xl font-semibold">
                            {entries.length} Request{entries.length === 1 ? "" : "s"}
                        </h3>
                        <p className="mt-1 text-sm text-secondary/70">
                            {nonAccommodatedCount} not accommodated
                        </p>
                    </div>
                    <button
                        type="button"
                        className={`rounded-2xl border px-4 py-2 text-sm font-semibold transition max-lg:min-h-11 ${
                            showOnlyNonAccommodated
                                ? "border-secondary bg-secondary text-accent"
                                : "border-secondary/30 bg-bg text-secondary hover:bg-accent"
                        }`}
                        onClick={() => setShowOnlyNonAccommodated((current) => !current)}
                    >
                        {showOnlyNonAccommodated ? "Show All Requests" : "Show Not Accommodated"}
                    </button>
                </div>

                {entries.length === 0 ? (
                    <p className="mt-4 text-sm text-secondary/70">No requests added yet.</p>
                ) : visibleEntries.length === 0 ? (
                    <p className="mt-4 text-sm text-secondary/70">
                        No non-accommodated requests match the current view.
                    </p>
                ) : (
                    <div className="mt-5 flex flex-col gap-4">
                        {visibleEntries.map((entry) => (
                            <TrackedRequest
                                key={entry.id}
                                entry={entry}
                                onEntryChange={onEntryChange}
                                onReattemptEntry={onReattemptEntry}
                                onDeleteRequest={onDeleteRequest}
                            />
                        ))}
                    </div>
                )}
            </section>
        </div>
    );
}

export default FullTimeRequestListPanel;

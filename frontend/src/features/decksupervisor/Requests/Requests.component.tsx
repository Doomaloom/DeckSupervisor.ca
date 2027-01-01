import { useState } from "react";
import RequestsAssignments from "./RequestsAssignments/RequestsAssignments.component";
import RequestsSummary from "./RequestsSummary";
import RequestsUpload from "./RequestsUpload/RequestsUpload.component";
import { tabButtonClass, useRequestsLogic } from "./Requests.logic";

function RequestsPage() {
    const model = useRequestsLogic();
    const [board, showBoard] = useState(false);
    const editing = model.activeTab === "assignments";
    return (
        <div
            id="requests-page"
            data-component="requests-page"
            className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-4 text-secondary"
        >
            <header className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-2xl font-semibold">Instructor Requests</h1>
                <button
                    className={tabButtonClass(editing)}
                    onClick={() => model.setActiveTab(editing ? "summary" : "assignments")}
                >
                    {editing ? "Back to requests" : "Assignments"}
                </button>
            </header>
            {!editing && (
                <nav aria-label="Instructor requests" className="flex flex-wrap items-center gap-2">
                    {["Requests", "Schematics"].map((name, i) => (
                        <button
                            key={name}
                            aria-pressed={board === Boolean(i)}
                            className={tabButtonClass(board === Boolean(i))}
                            onClick={() => showBoard(Boolean(i))}
                        >
                            {name}
                        </button>
                    ))}
                    {model.analysis && (
                        <span className="ml-auto text-sm">
                            {model.analysis.matchedDayEntries} matched · {model.analysis.unmatched.length}{" "}
                            unmatched or ambiguous
                        </span>
                    )}
                </nav>
            )}
            <details
                open={!model.analysis && !editing}
                className="rounded-card border border-secondary/20 bg-accent"
            >
                <summary className="cursor-pointer p-3 font-semibold">
                    Import files{" "}
                    {model.analysis &&
                        "· " +
                            model.analysis.totalRequests +
                            " requests · " +
                            model.rosterFile?.classes.length +
                            " classes"}
                </summary>
                <RequestsUpload model={model} />
            </details>
            {model.status && (
                <p role="status" className="text-sm">
                    {model.status}
                </p>
            )}
            {model.error && (
                <p role="alert" className="rounded-xl bg-danger/10 p-3 text-danger">
                    {model.error}
                </p>
            )}
            {editing && <RequestsAssignments model={model} />}
            {model.analysis && (
                <div hidden={editing}>
                    <RequestsSummary
                        board={board}
                        showBoard={showBoard}
                        model={{ ...model, analysis: model.analysis }}
                    />
                </div>
            )}
        </div>
    );
}
export default RequestsPage;

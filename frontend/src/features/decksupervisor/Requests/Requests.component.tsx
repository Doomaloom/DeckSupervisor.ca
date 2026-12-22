import RequestsAssignments from "./RequestsAssignments/RequestsAssignments.component";
import RequestsSummary from "./RequestsSummary";
import RequestsUpload from "./RequestsUpload/RequestsUpload.component";

import { tabButtonClass, useRequestsLogic } from "./Requests.logic";

function RequestsPage() {
    const viewModel = useRequestsLogic();
    const { activeTab, setActiveTab } = viewModel;
    return (
        <div
            id="requests-page"
            data-component="requests-page"
            className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        >
            <div className="relative overflow-hidden rounded-card border-2 border-secondary/20 bg-accent p-8 text-secondary shadow-md max-lg:shrink-0">
                <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-secondary/15" />
                <div className="absolute -bottom-12 left-10 h-24 w-24 rounded-full bg-secondary/10" />
                <div className="relative">
                    <p className="text-sm font-semibold uppercase tracking-[0.2em] text-secondary/70">
                        Requests
                    </p>
                    <h2 className="mt-3 text-2xl font-semibold">Instructor Request Summary</h2>
                    <p className="mt-2 max-w-3xl text-secondary/80">
                        Upload the requests CSV and the registered-class roster export, then save event ID to
                        instructor assignments that can autofill future part-time roster imports.
                    </p>
                </div>
            </div>

            <section className="sticky top-4 z-10 rounded-card border-2 border-secondary/20 bg-accent p-4 text-secondary shadow-md max-sm:static">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                            Page View
                        </p>
                        <p className="mt-1 text-sm text-secondary/80">
                            Switch between the request summary and saved instructor assignments.
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className={tabButtonClass(activeTab === "summary")}
                            onClick={() => setActiveTab("summary")}
                        >
                            Summary
                        </button>
                        <button
                            type="button"
                            className={tabButtonClass(activeTab === "assignments")}
                            onClick={() => setActiveTab("assignments")}
                        >
                            Assignments
                        </button>
                    </div>
                </div>
            </section>

            <RequestsUpload model={viewModel} />

            {activeTab === "summary" ? (
                <RequestsSummary model={viewModel} />
            ) : (
                <RequestsAssignments model={viewModel} />
            )}
        </div>
    );
}

export default RequestsPage;

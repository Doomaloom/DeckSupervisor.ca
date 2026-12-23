import InstructorListEditor from "../InstructorListEditor/InstructorListEditor.component";
import SessionFormFields from "../SessionFormFields/SessionFormFields.component";

import type { useNewSessionForm } from "../hooks/useNewSessionForm";

type NewSessionPanelProps = { form: ReturnType<typeof useNewSessionForm> };

function NewSessionPanel({ form }: NewSessionPanelProps) {
    return (
        <div className="w-full max-w-5xl">
            <h2 className="text-2xl font-semibold text-secondary">
                Start New Session
            </h2>
            <form
                className="mt-6 flex flex-col gap-6"
                onSubmit={form.handleSaveSession}
            >
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="flex flex-col gap-4 rounded-card border-2 border-secondary/20 bg-accent p-6 shadow-md">
                        <h3 className="text-base font-semibold text-secondary">
                            Session Dates
                        </h3>
                        <SessionFormFields draft={form.draft} onChange={form.setDraft} />
                    </div>
                    <div className="flex flex-col gap-4 rounded-card border-2 border-secondary/20 bg-accent p-6 shadow-md">
                        <h3 className="text-base font-semibold text-secondary">
                            Instructors on Shift
                        </h3>
                        <InstructorListEditor
                            instructors={form.instructors}
                            onAddInstructor={form.addInstructor}
                            onUpdateInstructor={form.updateInstructor}
                        />
                    </div>
                </div>
                <div className="flex items-center justify-center gap-4">
                    <button
                        type="submit"
                        className="rounded-2xl bg-primary px-6 py-3 text-white transition hover:-translate-y-0.5 hover:bg-secondary"
                    >
                        Save Session
                    </button>
                    {form.saveMessage
                        ? (
                            <span className="font-semibold text-secondary">
                                {form.saveMessage}
                            </span>
                        )
                        : null}
                </div>
            </form>
        </div>
    );
}

export default NewSessionPanel;

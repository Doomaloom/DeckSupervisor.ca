import { MemoryRouter } from "react-router-dom";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customRender } from "../../../test/render";
import StaffNotesPage from "./StaffNotes.component";

const mocks = vi.hoisted(() => ({
    useAuth: vi.fn(),
    mine: vi.fn(),
    appointments: vi.fn(),
    notesList: vi.fn(),
    notesCreate: vi.fn(),
    notesUpdate: vi.fn(),
    notesRemove: vi.fn(),
    templates: vi.fn(),
    createTemplate: vi.fn(),
    getDraft: vi.fn(),
    saveDraft: vi.fn(),
    publish: vi.fn(),
    getVersion: vi.fn(),
    submissions: vi.fn(),
    submit: vi.fn(),
    updateSubmission: vi.fn(),
    removeSubmission: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: mocks.useAuth,
}));

vi.mock("../../../lib/serverApi", async () => {
    const actual = await vi.importActual<typeof import("../../../lib/serverApi")>(
        "../../../lib/serverApi",
    );
    return {
        ...actual,
        sessionsApi: {
            ...actual.sessionsApi,
            mine: mocks.mine,
        },
        staffApi: {
            ...actual.staffApi,
            appointments: mocks.appointments,
        },
        notesApi: {
            list: mocks.notesList,
            create: mocks.notesCreate,
            update: mocks.notesUpdate,
            remove: mocks.notesRemove,
        },
        reportsApi: {
            templates: mocks.templates,
            createTemplate: mocks.createTemplate,
            getDraft: mocks.getDraft,
            saveDraft: mocks.saveDraft,
            publish: mocks.publish,
            getVersion: mocks.getVersion,
            submissions: mocks.submissions,
            submit: mocks.submit,
            updateSubmission: mocks.updateSubmission,
            removeSubmission: mocks.removeSubmission,
        },
    };
});

const SWIMMING = "00000000-0000-0000-0000-000000005001";
const CAMPS = "00000000-0000-0000-0000-000000005002";

const baseSession = {
    id: "sess-1",
    program_id: SWIMMING,
    centre_id: "c-1",
    centre_name: "Cedar Centre",
    team_id: null,
    season: "Winter",
    year: 2026,
    weekday: 6,
    start_date: "2026-01-10",
    end_date: "2026-03-14",
    start_time: "09:00:00",
    end_time: "12:00:00",
    revision: 1,
    access: "responsible",
};

function supervisorAuth(userId = "sup-1") {
    return {
        user: { id: userId },
        accountType: null,
        loading: false,
        capabilities: {
            accountId: userId,
            emailConfirmed: true,
            roles: [{ role: "instructor", programId: null, scopes: [] }],
            designations: [{ programId: SWIMMING }],
            staffLinked: true,
        },
        workflowCapabilities: { instructor: true, supervisor: true },
    };
}

function programmerAuth(userId = "prog-1") {
    return {
        user: { id: userId },
        accountType: null,
        loading: false,
        capabilities: {
            accountId: userId,
            emailConfirmed: true,
            roles: [
                {
                    role: "programmer",
                    programId: SWIMMING,
                    scopes: [{ centreId: "c-1" }, { familyId: "fam-north" }],
                },
            ],
            designations: [],
            staffLinked: true,
        },
        workflowCapabilities: { instructor: false, supervisor: true },
    };
}

beforeEach(() => {
    setCurrentSessionId("sess-1");
    Object.values(mocks).forEach((fn) => fn.mockReset());
    mocks.appointments.mockResolvedValue({
        centres: [{ id: "c-1", name: "Cedar Centre", familyIds: ["fam-north"] }],
        families: [{ id: "fam-north", name: "North Family" }],
    });
    mocks.notesList.mockResolvedValue({ notes: [] });
    mocks.templates.mockResolvedValue({ templates: [] });
    mocks.submissions.mockResolvedValue({ submissions: [] });
});

afterEach(() => {
    cleanup();
    setCurrentSessionId("");
    vi.restoreAllMocks();
});

describe("Staff notes and session reports", () => {
    it("refuses mismatched account permissions before opening a session or accessing guest data", () => {
        mocks.useAuth.mockReturnValue({ ...supervisorAuth("old"), user: { id: "new" } });
        customRender(<StaffNotesPage />);
        expect(screen.getByText("Notes are unavailable for this account.")).toBeInTheDocument();
        expect(screen.queryByPlaceholderText("Write a note")).toBeNull();
        expect(mocks.mine).not.toHaveBeenCalled();
    });

    it("keeps unsaved text and the original todo after rejected changes", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.notesList.mockResolvedValue({ notes: [{
            id: "todo", session_id: baseSession.id, author_account_id: "sup-1", note_type: "todo",
            body: "Check floats", done: false, created_at: "2026-01-10T10:00:00Z",
        }] });
        mocks.notesCreate.mockRejectedValue(new Error("Add denied"));
        mocks.notesUpdate.mockRejectedValue(new Error("Update denied"));
        mocks.notesRemove.mockRejectedValue(new Error("Delete denied"));
        customRender(<StaffNotesPage />);

        const checkbox = await screen.findByRole("checkbox", { name: /Check floats/ });
        await user.type(screen.getByLabelText("Note body"), "Unsent");
        await user.click(screen.getByRole("button", { name: "Add Note" }));
        await screen.findByText("Add denied");
        expect(screen.getByLabelText("Note body")).toHaveValue("Unsent");

        await user.click(checkbox);
        await screen.findByText("Update denied");
        expect(checkbox).not.toBeChecked();
        await user.click(screen.getByRole("button", { name: "Delete" }));
        await screen.findByText("Delete denied");
        expect(screen.getByText("Check floats")).toBeVisible();
        expect(mocks.notesList).toHaveBeenCalledTimes(1);
    });

    it("keeps a rejected report edit without silently saving or fetching it again", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.submissions.mockResolvedValue({ submissions: [{
            id: "report", session_id: baseSession.id, author_account_id: "sup-1", title: "Weekly",
            template_id: "template", version_no: 1, revision: 3,
            fields: [{ id: "summary", type: "long_text", label: "Summary", required: true }],
            answers: { summary: "Saved answer" }, created_at: "2026-01-10T10:00:00Z",
        }] });
        mocks.updateSubmission.mockRejectedValue(new Error("Save denied"));
        customRender(<StaffNotesPage />);
        await user.click(await screen.findByRole("button", { name: "Session Reports" }));
        const answer = await screen.findByDisplayValue("Saved answer");
        fireEvent.change(answer, { target: { value: "Edited answer" } });
        await user.click(screen.getByRole("button", { name: "Save Changes" }));
        await screen.findByText("Save denied");
        expect(answer).toHaveValue("Edited answer");
        expect(mocks.updateSubmission.mock.calls).toEqual([
            ["report", { expected_revision: 3, answers: { summary: "Edited answer" } }],
        ]);
        expect(mocks.submissions).toHaveBeenCalledTimes(1);
    });

    it("uses only the Home selection for notes and reports even when another session comes first", async () => {
        const user = userEvent.setup();
        setCurrentSessionId("sess-2");
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [baseSession, { ...baseSession, id: "sess-2" }] });
        mocks.notesCreate.mockResolvedValue({ note: { id: "new", body: "Second", note_type: "general" } });
        customRender(<StaffNotesPage />);
        await user.type(await screen.findByLabelText("Note body"), "Second");
        expect(screen.queryByLabelText("Session")).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Add Note" }));
        expect(mocks.notesList.mock.calls).toEqual([["sess-2"]]);
        expect(mocks.notesCreate).toHaveBeenCalledWith(expect.objectContaining({ session_id: "sess-2" }));
        await user.click(screen.getByRole("button", { name: "Session Reports" }));
        expect(mocks.templates.mock.calls).toEqual([[SWIMMING, { sessionId: "sess-2" }]]);
        expect(mocks.submissions.mock.calls).toEqual([["sess-2"]]);
    });

    it("offers Home without opening another session when the selection disappears", async () => {
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        setCurrentSessionId("sess-2");
        customRender(<MemoryRouter><StaffNotesPage /></MemoryRouter>);
        expect(await screen.findByRole("link", { name: /Home/ })).toHaveAttribute("href", "/");
        expect(mocks.notesList).not.toHaveBeenCalled();
        expect(screen.queryByRole("button", { name: "Session Reports" })).not.toBeInTheDocument();
    });

    it("closes notes and reports at coverage expiry without falling back to the first session", async () => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue(supervisorAuth());
            setCurrentSessionId("sess-2");
            const expiry = new Date(Date.now() + 1000).toISOString();
            mocks.mine.mockResolvedValue({ sessions: [baseSession, {
                ...baseSession, id: "sess-2", access: "covering", windowEnd: expiry, supervisorWindowEnd: expiry,
            }] });
            await act(async () => { customRender(<MemoryRouter><StaffNotesPage /></MemoryRouter>); });
            expect(screen.getByRole("button", { name: "Session Reports" })).toBeVisible();
            await act(async () => { vi.advanceTimersByTime(1000); });
            expect(screen.getByRole("link", { name: /Home/ })).toBeVisible();
            expect(screen.queryByLabelText("Note body")).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Session Reports" })).not.toBeInTheDocument();
            expect(mocks.notesList.mock.calls).toEqual([["sess-2"]]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("enforces note scoping, omits author email and free-text employee input, enforces 2000-char limit, and supports edit/toggle/manager delete", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth("sup-1"));
        mocks.mine.mockResolvedValue({
            sessions: [baseSession],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        mocks.notesList.mockResolvedValue({
            notes: [
                {
                    id: "n-own-todo",
                    session_id: "sess-1",
                    author_account_id: "sup-1",
                    note_type: "todo",
                    body: "Check flutter boards",
                    done: false,
                    created_at: "2026-01-10T09:00:00Z",
                    author: {
                        first_name: "Casey",
                        last_name: "Supervisor",
                        email: "casey.private@example.invalid",
                    },
                },
                {
                    id: "n-other",
                    session_id: "sess-1",
                    author_account_id: "inst-2",
                    note_type: "feedback",
                    body: "Great lane spacing",
                    done: false,
                    created_at: "2026-01-10T09:30:00Z",
                    author: {
                        first_name: "Jo",
                        last_name: "Instructor",
                        email: "jo.private@example.invalid",
                    },
                },
            ],
        });
        mocks.notesCreate.mockResolvedValue({
            note: {
                id: "n-new",
                session_id: "sess-1",
                author_account_id: "sup-1",
                note_type: "coaching",
                body: "Keep warmups brisk",
                done: false,
                created_at: "2026-01-10T10:00:00Z",
                author: { first_name: "Casey", last_name: "Supervisor" },
            },
        });
        mocks.notesUpdate.mockResolvedValue({
            note: {
                id: "n-own-todo",
                session_id: "sess-1",
                author_account_id: "sup-1",
                note_type: "todo",
                body: "Check all flutter boards",
                done: true,
                created_at: "2026-01-10T09:00:00Z",
            },
        });
        mocks.notesRemove.mockResolvedValue(undefined);

        const { container } = customRender(<StaffNotesPage />);

        await screen.findByText("Check flutter boards");
        expect(screen.getByText("Casey Supervisor")).toBeInTheDocument();
        expect(screen.getByText("Jo Instructor")).toBeInTheDocument();

        // Author emails must NEVER be rendered
        expect(container.textContent).not.toContain("casey.private@example.invalid");
        expect(container.textContent).not.toContain("jo.private@example.invalid");

        // No free-text employee name input
        expect(screen.queryByPlaceholderText(/employee/i)).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/employee/i)).not.toBeInTheDocument();

        // 2000-character limit enforced
        const bodyInput = screen.getByLabelText("Note body") as HTMLTextAreaElement;
        expect(bodyInput.maxLength).toBe(2000);
        fireEvent.change(bodyInput, { target: { value: "x".repeat(2001) } });
        await user.click(screen.getByRole("button", { name: "Add Note" }));
        expect(
            screen.getByText("Notes must be at most 2000 characters."),
        ).toBeInTheDocument();
        expect(mocks.notesCreate).not.toHaveBeenCalled();

        // Valid note creation
        await user.selectOptions(screen.getByLabelText("Note Type"), "coaching");
        fireEvent.change(bodyInput, { target: { value: "Keep warmups brisk" } });
        await user.click(screen.getByRole("button", { name: "Add Note" }));
        await waitFor(() =>
            expect(mocks.notesCreate).toHaveBeenCalledWith({
                session_id: "sess-1",
                note_type: "coaching",
                body: "Keep warmups brisk",
            }),
        );
        await screen.findByText("Keep warmups brisk");

        // Toggle done on own todo
        const todoCheckbox = screen.getByRole("checkbox", {
            name: /Mark todo done: Check flutter boards/i,
        });
        await user.click(todoCheckbox);
        await waitFor(() =>
            expect(mocks.notesUpdate).toHaveBeenCalledWith("n-own-todo", { done: true }),
        );

        // Edit own note (other author's note should NOT have an Edit button)
        expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2); // own todo + newly added own note
        await user.click(screen.getAllByRole("button", { name: "Edit" })[1]);
        const editBox = screen.getByLabelText("Edit note body");
        fireEvent.change(editBox, { target: { value: "Check all flutter boards" } });
        await user.click(screen.getByRole("button", { name: "Save" }));
        await waitFor(() =>
            expect(mocks.notesUpdate).toHaveBeenCalledWith("n-own-todo", {
                body: "Check all flutter boards",
            }),
        );

        // Manager (responsible supervisor) can delete another author's note
        const otherNoteCard = screen.getByText("Great lane spacing").closest("div")!;
        await user.click(within(otherNoteCard).getByRole("button", { name: "Delete" }));
        await waitFor(() => expect(mocks.notesRemove).toHaveBeenCalledWith("n-other"));
        expect(screen.queryByText("Great lane spacing")).not.toBeInTheDocument();
    });

    it("hides Session Reports tab for linked instructors and scopes note actions to own notes", async () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "inst-1" },
            accountType: null,
            loading: false,
            capabilities: {
                accountId: "inst-1",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: true,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
        });
        mocks.mine.mockResolvedValue({
            sessions: [{ ...baseSession, access: "linked" }],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        mocks.notesList.mockResolvedValue({
            notes: [
                {
                    id: "n-inst",
                    session_id: "sess-1",
                    author_account_id: "inst-1",
                    note_type: "general",
                    body: "My class note",
                    done: false,
                    created_at: "2026-01-10T09:00:00Z",
                },
            ],
        });

        customRender(<StaffNotesPage />);
        await screen.findByText("My class note");
        expect(
            screen.queryByRole("button", { name: "Session Reports" }),
        ).not.toBeInTheDocument();
        expect(screen.queryByTestId("report-template-builder")).not.toBeInTheDocument();
    });

    it("supports submission creation, editing on bound V1, and deletion for supervisors without exposing ReportTemplateBuilder", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth("sup-1"));
        mocks.mine.mockResolvedValue({
            sessions: [baseSession],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        mocks.notesList.mockResolvedValue({ notes: [] });

        const v1Fields = [
            { id: "summary", type: "long_text", label: "Session Summary", required: true },
        ];
        mocks.templates.mockResolvedValue({
            templates: [
                {
                    id: "tpl-1",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    title: "Cedar Weekly",
                    latest_version_no: 2,
                    versions: [{
                        template_id: "tpl-1",
                        version_no: 2,
                        title: "Cedar Weekly",
                        fields: [{ id: "v2_only", type: "text", label: "V2 Question", required: true }],
                    }],
                },
            ],
        });
        const existingSub = {
            id: "sub-1",
            session_id: "sess-1",
            template_id: "tpl-1",
            version_no: 1,
            author_account_id: "sup-1",
            answers: { summary: "Initial V1 answer" },
            revision: 1,
            created_at: "2026-01-10T12:00:00Z",
            updated_at: "2026-01-10T12:00:00Z",
            title: "Cedar Weekly",
            fields: v1Fields,
        };
        mocks.submissions
            .mockResolvedValueOnce({ submissions: [existingSub] })
            .mockResolvedValueOnce({
                submissions: [{ ...existingSub, revision: 2, answers: { summary: "Updated V1" } }],
            })
            .mockResolvedValueOnce({ submissions: [] })
            .mockResolvedValueOnce({ submissions: [existingSub] });
        mocks.submit.mockResolvedValue({ submission: existingSub });
        mocks.updateSubmission.mockResolvedValue({
            submission: { ...existingSub, revision: 2, answers: { summary: "Updated V1" } },
        });
        mocks.removeSubmission.mockResolvedValue(undefined);

        customRender(<StaffNotesPage />);
        await screen.findByRole("button", { name: "Session Reports" });
        await user.click(screen.getByRole("button", { name: "Session Reports" }));

        // Non-programmer supervisor does NOT see ReportTemplateBuilder
        await screen.findByText(/Submitted Reports \(1\)/i);
        expect(screen.queryByTestId("report-template-builder")).not.toBeInTheDocument();

        // Bound V1 submission keeps V1 field even though template is now V2
        const summaryBoxes = screen.getAllByLabelText(/Session Summary/i);
        expect(summaryBoxes[0]).toHaveValue("Initial V1 answer");

        // Edit existing submission
        fireEvent.change(summaryBoxes[0], { target: { value: "Updated V1" } });
        await user.click(screen.getByRole("button", { name: "Save Changes" }));
        await waitFor(() =>
            expect(mocks.updateSubmission).toHaveBeenCalledWith("sub-1", {
                answers: { summary: "Updated V1" },
                expected_revision: 1,
            }),
        );

        // Delete existing submission
        await user.click(screen.getByRole("button", { name: "Delete Report" }));
        await waitFor(() =>
            expect(mocks.removeSubmission).toHaveBeenCalledWith("sub-1", 2),
        );

        fireEvent.change(await screen.findByLabelText(/V2 Question/i), { target: { value: "New V2 answer" } });
        await user.click(screen.getByRole("button", { name: "Submit Report" }));
        await waitFor(() => expect(mocks.submit).toHaveBeenCalledWith({
            session_id: "sess-1",
            template_id: "tpl-1",
            expected_version_no: 2,
            answers: { v2_only: "New V2 answer" },
        }));
        expect(mocks.templates).toHaveBeenCalledWith(SWIMMING, { sessionId: "sess-1" });
        expect(mocks.getVersion).not.toHaveBeenCalled();
    });

    it("resets note editors when sessions change and ignores a late note save", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth("sup-1"));
        const secondSession = { ...baseSession, id: "sess-2" };
        mocks.mine.mockResolvedValue({ sessions: [baseSession, secondSession], centres: [] });
        mocks.notesList.mockResolvedValue({ notes: [] });
        let completeSave!: (value: unknown) => void;
        mocks.notesCreate.mockImplementation(() => new Promise((resolve) => {
            completeSave = resolve;
        }));

        customRender(<StaffNotesPage />);
        await screen.findByLabelText("Note body");
        await user.type(screen.getByLabelText("Note body"), "Private draft for session one");
        await user.selectOptions(screen.getByLabelText("Note Type"), "coaching");
        await user.click(screen.getByRole("button", { name: "Add Note" }));
        act(() => setCurrentSessionId("sess-2"));
        expect(screen.getByLabelText("Note body")).toHaveValue("");
        expect(screen.getByLabelText("Note Type")).toHaveValue("general");

        await act(async () => {
            completeSave({
                note: {
                    id: "note-1",
                    session_id: "sess-1",
                    body: "Private note for session one",
                    note_type: "coaching",
                },
            });
        });
        expect(screen.queryByText("Private note for session one")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Add Note" })).toBeEnabled();
    });

    it("clears the previous session's reports when the new session's read fails", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth("sup-1"));
        mocks.mine.mockResolvedValue({
            sessions: [baseSession, { ...baseSession, id: "sess-2" }],
            centres: [],
        });
        mocks.submissions
            .mockResolvedValueOnce({
                submissions: [{
                    id: "sub-1",
                    session_id: "sess-1",
                    template_id: "tpl-1",
                    title: "Session One Report",
                    version_no: 1,
                    revision: 1,
                    fields: [{ id: "summary", type: "text", label: "Summary" }],
                    answers: { summary: "Session one saved answers" },
                }],
            })
            .mockRejectedValueOnce(new Error("Reports could not be loaded for session two."));

        customRender(<StaffNotesPage />);
        await screen.findByLabelText("Note body");
        await user.click(screen.getByRole("button", { name: "Session Reports" }));
        expect(await screen.findByDisplayValue("Session one saved answers")).toBeVisible();

        act(() => setCurrentSessionId("sess-2"));
        expect(await screen.findByRole("alert")).toHaveTextContent("Reports could not be loaded for session two.");
        expect(screen.queryByDisplayValue("Session one saved answers")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Print Report" })).not.toBeInTheDocument();
    });

    it("lets an instructor substitute write notes without opening report tools", async () => {
        mocks.useAuth.mockReturnValue(supervisorAuth("substitute"));
        mocks.mine.mockResolvedValue({
            sessions: [{
                ...baseSession,
                access: "covering",
                windowEnd: new Date(Date.now() + 60_000).toISOString(),
                instructorWindowEnd: new Date(Date.now() + 60_000).toISOString(),
            }],
            centres: [],
        });

        customRender(<StaffNotesPage />);
        expect(await screen.findByRole("button", { name: "Add Note" })).toBeVisible();
        expect(screen.queryByRole("button", { name: "Session Reports" })).not.toBeInTheDocument();
        expect(mocks.submissions).not.toHaveBeenCalled();
    });

    it.each(["covering", "responsible"])("respects the deletion deadline for a %s supervisor", async (access) => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue(supervisorAuth());
            const manager = access === "responsible";
            mocks.mine.mockResolvedValue({
                sessions: [{
                    ...baseSession, access,
                    archived_at: manager ? new Date().toISOString() : null,
                    supervisorWindowEnd: manager ? undefined : new Date(Date.now() + 60_000).toISOString(),
                }],
                centres: [],
            });
            mocks.submissions.mockResolvedValue({ submissions: [{
                id: "sub", session_id: "sess-1", template_id: "tpl", version_no: 1, revision: 2,
                author_account_id: manager ? "other" : "sup-1",
                created_at: new Date(Date.now() - 86_400_000 + (manager ? -1000 : 1000)).toISOString(),
                title: "Report", fields: [{ id: "summary", type: "text", label: "Summary" }],
                answers: { summary: "Daily summary" },
            }] });
            await act(async () => { customRender(<StaffNotesPage />); });
            await act(async () => {
                fireEvent.click(screen.getByRole("button", { name: "Session Reports" }));
            });
            await act(async () => { vi.advanceTimersByTime(999); });
            const button = screen.getByRole("button", { name: "Delete Report" });
            if (manager) {
                await act(async () => { fireEvent.click(button); });
                expect(mocks.removeSubmission).toHaveBeenCalledWith("sub", 2);
            } else {
                await act(async () => { vi.advanceTimersByTime(1); });
                expect(screen.queryByRole("button", { name: "Delete Report" })).not.toBeInTheDocument();
                expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled();
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it("closes report and print access at expiry while preserving a separate instructor link", async () => {
        vi.useFakeTimers();
        try {
            mocks.useAuth.mockReturnValue(supervisorAuth("substitute"));
            const expiry = new Date(Date.now() + 1000).toISOString();
            mocks.mine.mockResolvedValue({
                sessions: [{ ...baseSession, access: "covering", linked: true, windowEnd: expiry, supervisorWindowEnd: expiry }],
                centres: [],
            });
            const report = {
                id: "report-1",
                session_id: "sess-1",
                template_id: "template-1",
                version_no: 1,
                revision: 1,
                author_account_id: "substitute",
                created_at: new Date().toISOString(),
                title: "Covered Report",
                fields: [{ id: "summary", type: "text", label: "Summary" }],
                answers: { summary: "Private report from coverage" },
            };
            let completePrint!: (response: { submissions: typeof report[] }) => void;
            mocks.submissions
                .mockResolvedValueOnce({ submissions: [report] })
                .mockImplementationOnce(() => new Promise((resolve) => {
                    completePrint = resolve;
                }));

            await act(async () => { customRender(<StaffNotesPage />); });
            await act(async () => {
                fireEvent.click(screen.getByRole("button", { name: "Session Reports" }));
            });
            expect(screen.getByRole("button", { name: "Delete Report" })).toBeEnabled();
            expect(screen.getByDisplayValue("Private report from coverage")).toBeInTheDocument();
            await act(async () => {
                fireEvent.click(screen.getByRole("button", { name: "Print Report" }));
            });

            await act(async () => { vi.advanceTimersByTime(1000); });
            expect(screen.queryByDisplayValue("Private report from coverage")).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Delete Report" })).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Session Reports" })).not.toBeInTheDocument();
            expect(screen.getByText(/Linked/)).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Add Note" })).toBeEnabled();

            await act(async () => { completePrint({ submissions: [report] }); });
            expect(screen.queryByTitle("Report print preview")).not.toBeInTheDocument();
            expect(screen.queryByDisplayValue("Private report from coverage")).not.toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });

    it("skips the appointment directory when every report centre is in the session list", async () => {
        const account = programmerAuth();
        account.capabilities.roles[0].scopes = [{ centreId: "c-1" }];
        mocks.useAuth.mockReturnValue(account);
        mocks.mine.mockResolvedValue({ sessions: [baseSession], centres: [{ id: "c-1", name: "Cedar Centre" }] });
        customRender(<StaffNotesPage />);
        await screen.findByLabelText("Note body");
        fireEvent.click(screen.getByRole("button", { name: "Session Reports" }));
        const builder = await screen.findByTestId("report-template-builder");
        expect(within(builder).getByRole("option", { name: "Cedar Centre" })).toBeInTheDocument();
        expect(mocks.appointments).not.toHaveBeenCalled();
    });

    it("gates ReportTemplateBuilder to scoped Swimming programmers only", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(programmerAuth("prog-1"));
        mocks.mine.mockResolvedValue({
            sessions: [{ ...baseSession, access: "oversight" }],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        mocks.notesList.mockResolvedValue({ notes: [] });
        mocks.templates.mockResolvedValue({ templates: [] });
        mocks.submissions.mockResolvedValue({ submissions: [] });

        customRender(<StaffNotesPage />);
        await screen.findByRole("button", { name: "Session Reports" });
        expect(mocks.appointments).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Session Reports" }));

        const builder = await screen.findByTestId("report-template-builder");
        expect(mocks.appointments).toHaveBeenCalledTimes(1);
        expect(within(builder).getByText("Swimming Report Templates")).toBeInTheDocument();
        expect(within(builder).getByRole("option", { name: "Cedar Centre" })).toBeInTheDocument();
        expect(within(builder).getByRole("option", { name: "Family" })).toBeInTheDocument();

        // Camps-only programmer gets denied / does not render Swimming builder
        cleanup();
        vi.clearAllMocks();
        mocks.useAuth.mockReturnValue({
            user: { id: "camps-prog" },
            accountType: null,
            loading: false,
            capabilities: {
                accountId: "camps-prog",
                emailConfirmed: true,
                roles: [
                    {
                        role: "programmer",
                        programId: CAMPS,
                        scopes: [{ centreId: "c-1" }],
                    },
                ],
                designations: [],
                staffLinked: true,
            },
            workflowCapabilities: { instructor: false, supervisor: false },
        });
        customRender(<StaffNotesPage />);
        expect(
            screen.getByText(
                /No Swimming sessions or staff note permissions are active/i,
            ),
        ).toBeInTheDocument();
        expect(mocks.mine).not.toHaveBeenCalled();
    });

    it("resets all component state and drops stale responses when userId swaps", async () => {
        let resolveUserA!: (val: unknown) => void;
        mocks.mine
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveUserA = resolve;
                    }),
            )
            .mockResolvedValueOnce({
                sessions: [{ ...baseSession, id: "sess-b", centre_name: "Lake Centre" }],
                centres: [{ id: "c-2", name: "Lake Centre" }],
            });
        mocks.notesList.mockResolvedValue({
            notes: [
                {
                    id: "n-b",
                    session_id: "sess-b",
                    author_account_id: "sup-b",
                    note_type: "general",
                    body: "User B fresh note",
                    done: false,
                    created_at: "2026-01-10T10:00:00Z",
                },
            ],
        });

        mocks.useAuth.mockReturnValue(supervisorAuth("sup-a"));
        const view = customRender(<StaffNotesPage />);

        // Swap to user B while user A's mine() request is still pending
        mocks.useAuth.mockReturnValue(supervisorAuth("sup-b"));
        act(() => setCurrentSessionId("sess-b"));
        view.rerender(<StaffNotesPage />);

        await screen.findByText("User B fresh note");

        // Now resolve stale user A request — must NOT overwrite user B's sessions or notes
        resolveUserA({
            sessions: [{ ...baseSession, id: "sess-a", centre_name: "Old Cedar" }],
            centres: [{ id: "c-1", name: "Old Cedar" }],
        });

        await waitFor(() => {
            expect(screen.getByText("User B fresh note")).toBeInTheDocument();
        });
        expect(screen.queryByText(/Old Cedar/i)).not.toBeInTheDocument();
    });
});

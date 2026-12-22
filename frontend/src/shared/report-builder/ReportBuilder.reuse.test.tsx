import { validateAnswers } from "./utils";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    ReportSubmissionForm,
    ReportTemplateBuilder,
    type ReportField,
    type ReportSubmission,
    type ReportTemplate,
    type ReportTemplateTransport,
    type ReportTemplateVersion,
} from "./index";

const CAMPS_PROGRAM_ID = "00000000-0000-0000-0000-000000005002";
const SYNTHETIC_PROGRAM_ALPHA = "00000000-0000-0000-0000-000000009001";

function createInMemoryReportServer() {
    const templates = new Map<string, ReportTemplate>();
    const drafts = new Map<string, { revision: number; fields: ReportField[] }>();
    const versions = new Map<string, Map<number, ReportTemplateVersion>>();
    const submissions = new Map<string, ReportSubmission>();
    let seq = 1;

    const transportFor = (allowedProgramIds: Set<string>): ReportTemplateTransport => ({
        listTemplates: async (programId) => ({
            templates: [...templates.values()].filter((t) => t.program_id === programId),
        }),
        createTemplate: async (body) => {
            if (!allowedProgramIds.has(body.program_id)) {
                throw Object.assign(new Error("not allowed"), { status: 403 });
            }
            if (Boolean(body.centre_id) === Boolean(body.family_id)) {
                throw Object.assign(new Error("exactly one scope required"), { status: 400 });
            }
            const id = `tpl-${seq++}`;
            const tpl: ReportTemplate = {
                id,
                program_id: body.program_id,
                centre_id: body.centre_id ?? null,
                family_id: body.family_id ?? null,
                title: body.title,
                latest_version_no: 0,
            };
            templates.set(id, tpl);
            drafts.set(id, { revision: 1, fields: [] });
            versions.set(id, new Map());
            return { template: tpl };
        },
        getDraft: async (templateId) => {
            const draft = drafts.get(templateId);
            if (!draft) throw new Error("not found");
            return { revision: draft.revision, fields: draft.fields };
        },
        saveDraft: async (templateId, expectedRevision, fields) => {
            const draft = drafts.get(templateId);
            if (!draft) throw new Error("not found");
            if (draft.revision !== expectedRevision) {
                throw Object.assign(new Error("stale revision"), { status: 409 });
            }
            const nextRev = draft.revision + 1;
            drafts.set(templateId, { revision: nextRev, fields });
            return { revision: nextRev };
        },
        publish: async (templateId, expectedRevision) => {
            const tpl = templates.get(templateId);
            const draft = drafts.get(templateId);
            if (!tpl || !draft) throw new Error("not found");
            if (draft.revision !== expectedRevision) {
                throw Object.assign(new Error("stale revision"), { status: 409 });
            }
            const nextVer = (tpl.latest_version_no ?? 0) + 1;
            const version: ReportTemplateVersion = {
                template_id: templateId,
                version_no: nextVer,
                title: tpl.title,
                fields: structuredClone(draft.fields),
            };
            versions.get(templateId)!.set(nextVer, version);
            templates.set(templateId, { ...tpl, latest_version_no: nextVer });
            return { version_no: nextVer };
        },
        getVersion: async (templateId, versionNo) => {
            const ver = versions.get(templateId)?.get(versionNo);
            if (!ver) throw new Error("not found");
            return ver;
        },
    });

    const submit = async (
        sessionId: string,
        templateId: string,
        answers: ReportSubmission["answers"],
        authorId: string,
    ): Promise<ReportSubmission> => {
        const tpl = templates.get(templateId);
        if (!tpl || !tpl.latest_version_no) throw new Error("not published");
        const ver = versions.get(templateId)!.get(tpl.latest_version_no)!;
        const sub: ReportSubmission = {
            id: `sub-${seq++}`,
            session_id: sessionId,
            template_id: templateId,
            version_no: ver.version_no,
            author_account_id: authorId,
            answers,
            revision: 1,
            created_at: "2026-07-10T12:00:00Z",
            updated_at: "2026-07-10T12:00:00Z",
            version: structuredClone(ver),
            template_title: tpl.title,
        };
        submissions.set(sub.id, sub);
        return sub;
    };

    return { templates, drafts, versions, submissions, transportFor, submit };
}

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe("X5: Shared Report Builder reuse & version immutability", () => {
    function renderDrafts() {
        const server = createInMemoryReportServer();
        const transport = server.transportFor(new Set([CAMPS_PROGRAM_ID]));
        for (const id of ["A", "B"]) {
            server.templates.set(id, { id, program_id: CAMPS_PROGRAM_ID, title: id });
            server.drafts.set(id, { revision: 1, fields: [{ id: "field", type: "text", label: id + " label" }] });
        }
        const builder = <ReportTemplateBuilder programId={CAMPS_PROGRAM_ID} centres={[]} families={[]} transport={transport} />;
        render(builder);
        return { server, transport, builder };
    }

    it.each(["success", "conflict"])("ignores a late save %s from another draft", async (result) => {
        const { transport } = renderDrafts();
        let settle!: () => void;
        const save = vi.spyOn(transport, "saveDraft").mockImplementationOnce(() =>
            new Promise((resolve, reject) => {
                settle = () => result === "success"
                    ? resolve({ revision: 2 })
                    : reject(Object.assign(new Error("stale"), { status: 409 }));
            }),
        );
        await screen.findByDisplayValue("A label");
        fireEvent.click(screen.getByText("Save Draft"));
        fireEvent.change(screen.getByLabelText("Select Template"), { target: { value: "B" } });
        await screen.findByDisplayValue("B label");
        await act(async () => settle());
        expect(screen.queryByText(/Draft saved|Draft changed elsewhere/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByText("Save Draft"));
        await screen.findByText(/Draft saved/);
        expect(save).toHaveBeenLastCalledWith("B", 1, [expect.objectContaining({ label: "B label" })]);
    });

    it("requires a successful load before saving a different template", async () => {
        const { transport } = renderDrafts();
        await screen.findByDisplayValue("A label");
        vi.spyOn(transport, "getDraft").mockRejectedValueOnce(new Error("Load failed"));
        fireEvent.change(screen.getByLabelText("Select Template"), { target: { value: "B" } });
        await screen.findByText("Load failed");
        expect(screen.getByRole("button", { name: "Save Draft" })).toBeDisabled();
        fireEvent.click(screen.getByText("Reload Draft"));
        await screen.findByDisplayValue("B label");
        expect(screen.getByRole("button", { name: "Save Draft" })).toBeEnabled();
    });

    it("keeps edits made while saving and uses the returned revision", async () => {
        const { transport } = renderDrafts();
        const original = transport.saveDraft;
        let finish!: () => void;
        const save = vi.spyOn(transport, "saveDraft").mockImplementationOnce((...args) =>
            new Promise((resolve) => { finish = () => resolve(original(...args)); }),
        );
        const input = await screen.findByDisplayValue("A label");
        fireEvent.click(screen.getByText("Save Draft"));
        fireEvent.change(input, { target: { value: "New label" } });
        await act(async () => finish());
        expect(screen.getByText(/Draft revision 2 \(unsaved changes\)/)).toBeInTheDocument();
        fireEvent.click(screen.getByText("Save Draft"));
        await screen.findByText(/Draft saved/);
        expect(save).toHaveBeenLastCalledWith("A", 2, [expect.objectContaining({ label: "New label" })]);
    });

    it("keeps an unfinished field through preview and validates it before adding", async () => {
        const { transport } = renderDrafts();
        const save = vi.spyOn(transport, "saveDraft");
        await screen.findByDisplayValue("A label");
        const change = (label: string, value: string) =>
            fireEvent.change(screen.getByLabelText(label), { target: { value } });
        change("Field Label", "Headcount");
        change("Field Type", "number");
        change("Min", "5");
        change("Max", "3");

        fireEvent.click(screen.getByText("Preview Draft"));
        fireEvent.click(screen.getByText("Edit Draft"));
        expect(screen.getByLabelText("Field Label")).toHaveValue("Headcount");
        expect(screen.getByLabelText("Min")).toHaveValue(5);
        fireEvent.click(screen.getByRole("button", { name: "Add Field" }));
        expect(screen.getByText("Minimum value cannot exceed maximum value.")).toBeInTheDocument();
        expect(save).not.toHaveBeenCalled();

        change("Min", "0");
        fireEvent.click(screen.getByRole("button", { name: "Add Field" }));
        fireEvent.click(screen.getByText("Save Draft"));
        await screen.findByText(/Draft saved/);
        expect(save).toHaveBeenCalledWith("A", 1, [
            expect.objectContaining({ label: "A label" }),
            expect.objectContaining({ label: "Headcount", type: "number", min: 0, max: 3 }),
        ]);
    });

    it("preserves typed separators and normalizes choice labels on save and reopen", async () => {
        const user = userEvent.setup();
        const { server, builder } = renderDrafts();
        await screen.findByDisplayValue("A label");
        await user.type(screen.getByLabelText("Field Label"), "Status");
        await user.selectOptions(screen.getByLabelText("Field Type"), "choice");
        await user.click(screen.getByRole("button", { name: "Add Field" }));
        const input = screen.getByLabelText("Choices (comma-separated)");
        await user.type(input, ",  All clear! ");
        expect(input).toHaveValue("Good, Needs attention,  All clear! ");
        await user.click(screen.getByRole("button", { name: "Move field Status up" }));
        await user.click(screen.getByText("Save Draft"));
        await screen.findByText(/Draft saved/);
        expect(server.drafts.get("A")?.fields[0].choices?.map((choice) => choice.label))
            .toEqual(["Good", "Needs attention", "All clear!"]);
        cleanup();
        render(builder);
        await screen.findByDisplayValue("Good, Needs attention, All clear!");
    });

    it("checks required columns for each row and preserves numeric zero", async () => {
        const table: ReportField = {
            id: "staff", type: "table", label: "Staff", columns: [
                { id: "role", type: "text", label: "Role", required: true },
                { id: "count", type: "number", label: "Count", required: true },
                { id: "shift", type: "choice", label: "Shift", required: true, options: ["AM", "PM"] },
                { id: "note", type: "text", label: "Note" },
            ],
        };
        const row = { role: "guard", count: 0, shift: "am" };
        expect(validateAnswers([table], {}).valid).toBe(true);
        expect(validateAnswers([table], { staff: [row, { ...row, role: " \t" }] }).errors.staff)
            .toMatch(/row 2.*Role is required/);
        expect(validateAnswers([table], { staff: [{ ...row, count: JSON.parse("null") }] }).valid).toBe(false);
        const submit = vi.fn();
        render(<ReportSubmissionForm sessionId="s" templateId="A" onSubmit={submit}
            version={{ title: "Test", version_no: 1, fields: [table] }} />);
        fireEvent.click(screen.getByText("Add Row"));
        fireEvent.click(screen.getByText("Submit Report"));
        expect(screen.getByText(/row 1.*Role is required/)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText("Role"), { target: { value: "guard" } });
        fireEvent.change(screen.getByLabelText("Count"), { target: { value: "0" } });
        fireEvent.click(screen.getByText("Submit Report"));
        expect(screen.getByText(/row 1.*Shift is required/)).toBeInTheDocument();
        expect(submit).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText("Shift"), { target: { value: "am" } });
        fireEvent.change(screen.getByLabelText("Note"), { target: { value: " " } });
        await act(async () => { fireEvent.click(screen.getByText("Submit Report")); });
        expect(submit).toHaveBeenCalledWith(expect.objectContaining({ answers: { staff: [row] } }));
    });

    it("publishes V1, preserves V1 on old submissions after successor publishes V2, and handles 409 draft/submission conflicts", async () => {
        const user = userEvent.setup();
        const server = createInMemoryReportServer();
        const transport = server.transportFor(new Set([SYNTHETIC_PROGRAM_ALPHA]));

        // Author 1 creates a family-scoped template, adds 2 fields, reorders, previews, saves, and publishes V1
        const { unmount } = render(
            <ReportTemplateBuilder
                programId={SYNTHETIC_PROGRAM_ALPHA}
                programLabel="After-School"
                centres={[{ id: "centre-1", name: "Cedar Centre" }]}
                families={[{ id: "fam-north", name: "North Family" }]}
                transport={transport}
            />,
        );

        await screen.findByText(/No report templates created/i);
        await user.type(screen.getByLabelText("New Template Title"), "Daily Wrap");
        await user.selectOptions(screen.getByLabelText("Scope Level"), "family");
        await user.selectOptions(screen.getByLabelText("Family"), "fam-north");
        await user.click(screen.getByRole("button", { name: "Create Template" }));

        await screen.findByText(/Draft revision 1/i);

        // Add first field: Short text
        await user.type(screen.getByLabelText("Field Label"), "Site Summary");
        await user.click(screen.getByRole("checkbox", { name: "Required" }));
        await user.click(screen.getByRole("button", { name: "Add Field" }));

        // Add second field: Yes/No
        await user.type(screen.getByLabelText("Field Label"), "Equipment Checked");
        await user.selectOptions(screen.getByLabelText("Field Type"), "yes_no");
        await user.click(screen.getByRole("button", { name: "Add Field" }));

        // Reorder: move Equipment Checked up
        await user.click(
            screen.getByRole("button", { name: "Move field Equipment Checked up" }),
        );

        // Preview draft shows both fields
        await user.click(screen.getByRole("button", { name: "Preview Draft" }));
        expect(screen.getByText(/Draft Preview \(2 fields\)/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/Equipment Checked/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/Site Summary/i)).toBeInTheDocument();

        // Switch back, save draft, publish V1
        await user.click(screen.getByRole("button", { name: "Edit Draft" }));
        await user.click(screen.getByRole("button", { name: "Save Draft" }));
        await screen.findByText(/Draft saved \(revision 2\)/i);

        await user.click(screen.getByRole("button", { name: "Publish Version" }));
        await screen.findByText(/Published version V1/i);

        const tplId = [...server.templates.keys()][0];
        const v1 = server.versions.get(tplId)!.get(1)!;
        expect(v1.fields.map((f) => f.label)).toEqual([
            "Equipment Checked",
            "Site Summary",
        ]);

        // Supervisor submits under V1
        unmount();
        cleanup();
        let v1Submission: ReportSubmission | null = null;
        render(
            <ReportSubmissionForm
                sessionId="sess-1"
                templateId={tplId}
                version={v1}
                onSubmit={async (body) => {
                    v1Submission = await server.submit(
                        body.session_id,
                        body.template_id,
                        body.answers,
                        "sup-1",
                    );
                }}
            />,
        );

        await user.click(screen.getByLabelText(/Equipment Checked/i));
        await user.type(screen.getByLabelText(/Site Summary/i), "All clear");
        await user.click(screen.getByRole("button", { name: "Submit Report" }));
        await waitFor(() => expect(v1Submission).not.toBeNull());
        expect(v1Submission!.version_no).toBe(1);

        // Author 1 leaves; successor programmer loads the same template and publishes V2 with a different question
        cleanup();

        render(
            <ReportTemplateBuilder
                programId={SYNTHETIC_PROGRAM_ALPHA}
                programLabel="After-School"
                centres={[]}
                families={[{ id: "fam-north", name: "North Family" }]}
                transport={transport}
            />,
        );

        await screen.findByText(/Draft revision 2/i);
        // Remove V1 fields in draft and add a new V2 field
        await user.click(
            screen.getByRole("button", { name: "Remove field Equipment Checked" }),
        );
        await user.click(
            screen.getByRole("button", { name: "Remove field Site Summary" }),
        );
        await user.type(screen.getByLabelText("Field Label"), "V2 Attendance Note");
        await user.click(screen.getByRole("checkbox", { name: "Required" }));
        await user.click(screen.getByRole("button", { name: "Add Field" }));

        // Simulate concurrent tab bumping draft revision before successor saves -> 409 conflict & reload
        const currentDraft = server.drafts.get(tplId)!;
        server.drafts.set(tplId, {
            revision: currentDraft.revision + 1,
            fields: currentDraft.fields,
        });
        await user.click(screen.getByRole("button", { name: "Save Draft" }));
        await screen.findByText(/Draft changed elsewhere \(stale revision\)/i);
        await user.click(screen.getByRole("button", { name: "Reload Draft" }));
        await screen.findByText(/Draft revision 3/i);

        // Successor edits at fresh revision 3 and publishes V2
        await user.click(
            screen.getByRole("button", { name: "Remove field Equipment Checked" }),
        );
        await user.click(
            screen.getByRole("button", { name: "Remove field Site Summary" }),
        );
        await user.type(screen.getByLabelText("Field Label"), "V2 Attendance Note");
        await user.click(screen.getByRole("checkbox", { name: "Required" }));
        await user.click(screen.getByRole("button", { name: "Add Field" }));
        await user.click(screen.getByRole("button", { name: "Save Draft" }));
        await screen.findByText(/Draft saved \(revision 4\)/i);
        await user.click(screen.getByRole("button", { name: "Publish Version" }));
        await screen.findByText(/Published version V2/i);

        const v2 = server.versions.get(tplId)!.get(2)!;
        expect(v2.fields.map((f) => f.label)).toEqual(["V2 Attendance Note"]);

        // Re-render the OLD V1 submission: it STILL renders V1 questions ("Equipment Checked", "Site Summary") and NOT V2!
        cleanup();
        const onUpdate = vi
            .fn()
            .mockRejectedValueOnce(Object.assign(new Error("stale"), { status: 409 }))
            .mockResolvedValueOnce({});
        const onReloadConflict = vi.fn();

        render(
            <ReportSubmissionForm
                sessionId="sess-1"
                submission={v1Submission!}
                version={v2}
                onUpdate={onUpdate}
                onReloadConflict={onReloadConflict}
            />,
        );

        expect(screen.getByText(/Version V1/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/Equipment Checked/i)).toBeChecked();
        expect(screen.getByLabelText(/Site Summary/i)).toHaveValue("All clear");
        expect(screen.queryByLabelText(/V2 Attendance Note/i)).not.toBeInTheDocument();

        // Test 409 conflict on submission update
        await user.click(screen.getByRole("button", { name: "Save Changes" }));
        await screen.findByText(/This report changed on the server/i);
        await user.click(screen.getByRole("button", { name: "Reload Report" }));
        expect(onReloadConflict).toHaveBeenCalledTimes(1);

        // Fresh submission binds V2
        cleanup();
        const onSubmitV2 = vi.fn().mockResolvedValue({});
        render(
            <ReportSubmissionForm
                sessionId="sess-1"
                templateId={tplId}
                version={v2}
                onSubmit={onSubmitV2}
            />,
        );
        expect(screen.getByText(/Version V2/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/V2 Attendance Note/i)).toBeInTheDocument();
    });

    it("reuses the exact same engine for synthetic program 'camps' without Swimming coupling and grants nothing to unfamiliar role 'camp_group_leader'", async () => {
        const user = userEvent.setup();
        const server = createInMemoryReportServer();

        // Unfamiliar role "camp_group_leader" has no management scopes on "camps" and no Swimming rights
        const role: string = "camp_group_leader";
        const scopedCentres = role === "programmer" ? [{ id: "pine-camp", name: "Pine Camp" }] : [];
        const scopedFamilies = role === "programmer" ? [{ id: "camp-fam", name: "Outdoor" }] : [];

        // Even if rendered with empty scopes for unfamiliar role, no creation controls appear
        const { unmount } = render(
            <ReportTemplateBuilder
                programId={CAMPS_PROGRAM_ID}
                programLabel="Camps"
                centres={scopedCentres}
                families={scopedFamilies}
                transport={server.transportFor(new Set())}
            />,
        );
        expect(
            screen.getByText(/No centre or family management scope is available/i),
        ).toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "Create Template" }),
        ).not.toBeInTheDocument();
        unmount();

        // Now a Camps programmer builds a Camps template with custom Camps fields (select, textarea, number)
        const campsTransport = server.transportFor(new Set([CAMPS_PROGRAM_ID]));
        const { container } = render(
            <ReportTemplateBuilder
                programId={CAMPS_PROGRAM_ID}
                programLabel="Camps"
                centres={[{ id: "pine-camp", name: "Pine Camp" }]}
                families={[]}
                transport={campsTransport}
            />,
        );

        await screen.findByText("Camps Report Templates");
        await user.type(screen.getByLabelText("New Template Title"), "Cabin & Trail Log");
        await user.click(screen.getByRole("button", { name: "Create Template" }));
        await screen.findByText(/Draft revision 1/i);

        // Add Camps-specific choice field
        await user.type(screen.getByLabelText("Field Label"), "Campfire Readiness");
        await user.selectOptions(screen.getByLabelText("Field Type"), "choice");
        const choicesInput = screen.getByLabelText("Choices (comma-separated, min 2)");
        await user.clear(choicesInput);
        await user.type(choicesInput, "Ready, Wet Wood, Fire Ban");
        await user.click(screen.getByRole("button", { name: "Add Field" }));

        // Add bounded long_text field (max_length 50)
        await user.type(screen.getByLabelText("Field Label"), "Cabin Notes");
        await user.selectOptions(screen.getByLabelText("Field Type"), "long_text");
        const maxLenInput = screen.getByLabelText("Max Length");
        await user.clear(maxLenInput);
        await user.type(maxLenInput, "50");
        await user.click(screen.getByRole("button", { name: "Add Field" }));

        await user.click(screen.getByRole("button", { name: "Save Draft" }));
        await screen.findByText(/Draft saved \(revision 2\)/i);
        await user.click(screen.getByRole("button", { name: "Publish Version" }));
        await screen.findByText(/Published version V1/i);

        // Zero Swimming concepts in rendered builder
        expect(container.textContent).not.toMatch(/swimming|pool|deck|lifeguard|swim/i);

        const campsTplId = [...server.templates.keys()][0];
        const campsV1 = server.versions.get(campsTplId)!.get(1)!;
        const onCampsSubmit = vi.fn().mockResolvedValue({});

        cleanup();
        const formView = render(
            <ReportSubmissionForm
                sessionId="camp-sess-1"
                templateId={campsTplId}
                version={campsV1}
                onSubmit={onCampsSubmit}
            />,
        );

        expect(formView.container.textContent).not.toMatch(
            /swimming|pool|deck|lifeguard|swim/i,
        );

        // Enforce maxLength bound on Cabin Notes (50 chars)
        const cabinInput = screen.getByLabelText("Cabin Notes") as HTMLTextAreaElement;
        expect(cabinInput.maxLength).toBe(50);
        fireEvent.change(cabinInput, { target: { value: "x".repeat(51) } });
        await user.click(screen.getByRole("button", { name: "Submit Report" }));
        expect(
            screen.getByText(/Cabin Notes must be at most 50 characters/i),
        ).toBeInTheDocument();
        expect(onCampsSubmit).not.toHaveBeenCalled();

        // Valid Camps submission succeeds
        await user.selectOptions(
            screen.getByLabelText("Campfire Readiness"),
            "ready",
        );
        fireEvent.change(cabinInput, { target: { value: "Bunks tidy, trails dry." } });
        await user.click(screen.getByRole("button", { name: "Submit Report" }));
        await waitFor(() =>
            expect(onCampsSubmit).toHaveBeenCalledWith({
                session_id: "camp-sess-1",
                template_id: campsTplId,
            expected_version_no: 1,
                answers: {
                    campfire_readiness: "ready",
                    cabin_notes: "Bunks tidy, trails dry.",
                },
            }),
        );
    });
});

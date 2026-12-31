import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, MemoryRouter, Routes, Route } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StartingDraftContext, type StartingDraft } from "./StartingDraft";
import { SessionPage, SessionPrint } from "./SessionSetup";
import type { PrintPageProps } from "../Print/Print.component";
import { useEffect } from "react";

const api = vi.hoisted(() => ({
    search: false, searchInstructorAccounts: vi.fn(),
    account: "manager", selected: "selected", snapshot: vi.fn(), current: vi.fn(), replaceInstructors: vi.fn(), replaceClasses: vi.fn(),
    get: vi.fn(), save: vi.fn(), progress: vi.fn(), patch: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ isGuest: false, user: { id: api.account }, capabilities: { accountId: api.account },
        profile: { id: api.account, instructor_search: api.search }, workflowCapabilities: { supervisor: true } }),
}));
vi.mock("../Schematic/useSelectedSession", () => ({ useSelectedSession: () => api.selected }));
vi.mock("../../../lib/serverApi", async importActual => ({
    ...await importActual<typeof import("../../../lib/serverApi")>(),
    sessionsApi: api, schematicsApi: api,
}));
vi.mock("../../../lib/api/sessions/setup", () => ({
    getSessionSetup: api.snapshot, getSetupProgress: api.progress, updateSetupProgress: api.patch,
}));
vi.mock("../Print/Print.component", () => ({
    default: function Print({ dayOneStatus, onDayOneStatus, onProgressReady }: PrintPageProps) {
        useEffect(() => onProgressReady?.(api.selected, null), [onProgressReady]);
        return <button onClick={() => onDayOneStatus?.("skipped")}>Print · {dayOneStatus}</button>;
    },
}));

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const id = "33333333-3333-4333-8333-333333333333";
const teachers = [
    { id: first, account_id: "linked", display_name: "Avery", active: true, position: 0 },
    { id: second, account_id: null, display_name: "Morgan", active: true, position: 1 },
];
const lesson = { id, code: "001", level: "Swimmer 3", start_time: "16:00:00", end_time: "16:30:00",
    pool_id: "pool", session_instructor_id: first };
const session = {
    session: { id: "selected", revision: 11, weekday: 1, centre_name: "Pool", start_time: "16:00", end_time: "17:00" },
    instructors: teachers, classes: [lesson], access: { mode: "responsible" },
};
const saved = (instructorId?: string) => ({
    session_id: "selected", revision: 7, data: { assignments: [{ instructorId, order: 0, lane: 0, classIds: [id] }] },
});
const progress = { step: null, dayOneStatus: "pending", acceptedRevision: null };

function start(path = "/session?open=1", sidebar = false) {
    return render(<MemoryRouter initialEntries={[path]}>
        {sidebar && <aside><div id="setup-sidebar" /><div id="setup-navigation" /></aside>}
        <Routes>
            <Route path="/manage-sessions" element={<p>Session editor</p>} />
            <Route path="/session" element={<SessionPage guided={false} />} />
            <Route path="/setup" element={<SessionPage guided />} />
            <Route path="/print" element={<SessionPrint />} />
        </Routes>
    </MemoryRouter>);
}

function startDataRouter() {
    const router = createMemoryRouter([
        { path: "/setup", element: <SessionPage guided /> },
        { path: "/rosters", element: <p>Roster page</p> },
        { path: "/print", element: <p>Print page</p> },
        { path: "/", element: <p>Home page</p> },
    ], { initialEntries: ["/", "/setup"] });
    render(<RouterProvider router={router} />);
    return router;
}

describe("session setup", () => {
    afterEach(() => vi.restoreAllMocks());
    beforeEach(() => {
        vi.resetAllMocks();
        api.account = "manager";
        api.search = false;
        api.selected = "selected";
        api.snapshot.mockResolvedValue({ detail: session, progress, record: null });
        api.progress.mockResolvedValue(progress);
        api.patch.mockImplementation(async (_, patch) => ({ ...progress, ...patch }));
        api.get.mockRejectedValue({ status: 404 });
        api.save.mockImplementation(async (_, body) => ({ data: body.data, revision: 1 }));
    });

    it("allows retrying a separate progress read if Print received a bare session", async () => {
        api.progress.mockRejectedValueOnce({ status: 503 });
        start("/print");
        fireEvent.click(await screen.findByText("Retry"));
        await screen.findByText("Print · pending");
        expect(api.progress).toHaveBeenCalledTimes(2);
    });

    it.each(["account", "session"])("discards a pending setup after a %s change", async change => {
        let finish!: (value: unknown) => void;
        api.snapshot.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const page = <MemoryRouter initialEntries={["/setup"]}><SessionPage guided /></MemoryRouter>;
        const view = render(page);
        const [, signal] = api.snapshot.mock.calls[0];
        if (change === "session") api.selected = "new";
        else api.account = "new";
        const detail = { ...session, session: { ...session.session, id: api.selected }, access: { mode: "linked" } };
        api.snapshot.mockResolvedValue({ detail, progress: null, record: null });
        view.rerender(<MemoryRouter initialEntries={["/setup"]}><SessionPage guided={false} /></MemoryRouter>);
        await screen.findByText(/Setup is unavailable/);
        expect(signal.aborted).toBe(true);
        await act(async () => finish({ detail: session, progress, record: saved(first) }));
        expect(screen.getByText(/Setup is unavailable/)).toBeVisible();
        expect(api.snapshot).toHaveBeenCalledTimes(2);
    });

    it("retries a failed load without treating missing progress as a fresh setup", async () => {
        api.snapshot.mockResolvedValueOnce({ detail: session, record: null, progress: null });
        start();
        fireEvent.click(await screen.findByText("Retry"));
        await screen.findByText("001");
        expect(api.snapshot).toHaveBeenCalledTimes(2);
    });

    it("keeps the reviewed layout open if a revision changed before acceptance", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress, record: saved() });
        api.patch.mockRejectedValue({ status: 409 });
        start();
        fireEvent.click(await screen.findByText("Mark complete anyway"));
        await screen.findByText(/Could not confirm/);
        expect(api.patch).toHaveBeenCalledTimes(1);
        expect(api.current).not.toHaveBeenCalled();
        expect(screen.queryByText("Print · pending")).toBeNull();
    });

    it("keeps the imported slot when selecting a match and drops late suggestions after clearing", async () => {
        api.search = true;
        const blank = { ...session, instructors: [{ ...teachers[0], display_name: "", account_id: null }] };
        api.snapshot.mockResolvedValue({ detail: blank, progress, record: null });
        api.replaceInstructors.mockResolvedValue({ instructors: [teachers[0]], revision: 12 });
        const result = { accounts: [{ id: "linked", display_name: "Avery" }] };
        let resolve!: (result: unknown) => void;
        api.searchInstructorAccounts.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue(result);
        start();
        const field = await screen.findByRole("combobox");
        fireEvent.change(field, { target: { value: "Av" } });
        await waitFor(() => expect(api.searchInstructorAccounts).toHaveBeenCalledOnce());
        fireEvent.change(field, { target: { value: "" } });
        await act(async () => resolve(result));
        expect(screen.queryByRole("option", { name: "Avery" })).toBeNull();
        fireEvent.change(field, { target: { value: "Aver" } });
        fireEvent.click(await screen.findByRole("option", { name: "Avery" }));
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [
            { id: first, display_name: "Avery", position: 0, link_account_id: "linked" },
        ], 11, "schematic");
    });

    it.each([false, true])("keeps the pending link visible when search turns off (remove before saving: %s)", async remove => {
        api.search = true;
        const blank = { ...session, instructors: [{ ...teachers[0], display_name: "", account_id: null }] };
        api.snapshot.mockResolvedValue({ detail: blank, progress, record: null });
        api.searchInstructorAccounts.mockResolvedValue({ accounts: [{ id: "linked", display_name: "Avery Lee" }] });
        api.replaceInstructors.mockResolvedValue({ instructors: [
            { ...teachers[0], display_name: "Avery Lee", account_id: remove ? null : "linked" },
        ], revision: 12 });
        const page = () => <MemoryRouter initialEntries={["/setup"]}><SessionPage guided /></MemoryRouter>;
        const view = render(page());
        fireEvent.change(await screen.findByRole("combobox"), { target: { value: "AvERy   L" } });
        const option = await screen.findByRole("option", { name: "Avery Lee" });
        expect(option.querySelector("strong")).toHaveTextContent("Avery L");
        fireEvent.click(option);
        api.search = false;
        view.rerender(page());
        const field = screen.getByRole("textbox", { name: "Instructor 1" });
        expect(field).toHaveAccessibleDescription(/Account selected/);
        const clear = screen.getByRole("button", { name: /Remove link before saving/ });
        if (remove) {
            fireEvent.click(clear);
            expect(field).toHaveFocus();
            expect(clear).not.toBeInTheDocument();
        }
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [
            { id: first, display_name: "Avery Lee", position: 0, ...(!remove && { link_account_id: "linked" }) },
        ], 11, "schematic");
    });

    it("blocks a duplicate saved link until the original row is removed, then allows moving it", async () => {
        api.search = true;
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, step: "instructors" }, record: null });
        api.searchInstructorAccounts.mockResolvedValue({ accounts: [{ id: "linked", display_name: "Avery" }] });
        api.replaceInstructors
            .mockRejectedValueOnce(Object.assign(new Error('{"error":"conflict"}'), { status: 409 }))
            .mockResolvedValueOnce({ instructors: [{ ...teachers[1], display_name: "Avery", account_id: "linked" }], revision: 12 });
        start("/setup");
        const secondName = await screen.findByLabelText("Instructor 2");
        fireEvent.change(secondName, { target: { value: "Av" } });
        fireEvent.click(await screen.findByRole("option", { name: "Avery" }));
        expect(screen.getByRole("alert")).toHaveTextContent("Instructors 1 and 2 share an account");
        expect(screen.getByText("Save for later")).toBeDisabled();
        expect(screen.getByText("Save and continue")).toBeDisabled();
        expect(api.replaceInstructors).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Remove instructor 1" }));
        fireEvent.click(screen.getByText("Save for later"));
        await screen.findByText(/already linked in this session/);
        expect(screen.queryByText("Reload")).toBeNull();
        fireEvent.click(screen.getByText("Save for later"));
        await screen.findByText(/Progress saved/);
        expect(api.replaceInstructors).toHaveBeenLastCalledWith("selected", [
            { id: second, display_name: "Avery", position: 0, link_account_id: "linked" },
        ], 11, "instructors");
    });

    it("retains blank slot IDs, ignores inactive rows and opens print only after saving the schematic", async () => {
        const blank = { ...session, instructors: [
            { ...teachers[0], active: false }, { ...teachers[0], display_name: "", account_id: null },
        ] };
        api.snapshot.mockResolvedValue({ detail: blank, progress, record: null });
        api.replaceInstructors.mockResolvedValue({ instructors: [teachers[0]], revision: 12 });
        start(undefined, true);
        const input = await screen.findByRole("textbox");
        expect(within(screen.getByRole("complementary")).getByRole("button", { name: /Build the schematic/ })).toBeDisabled();
        const rail = within(screen.getByRole("complementary"));
        expect(rail.getByRole("link", { name: "Go to Rosters" })).toHaveAttribute("href", "/rosters");
        expect(rail.getByRole("link", { name: "Exit setup" })).toHaveAttribute("href", "/manage-sessions");
        expect(rail.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
        fireEvent.change(input, { target: { value: " Avery " } });
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [{ id: first, display_name: "Avery", position: 0 }], 11, "schematic");
        expect(api.patch).toHaveBeenCalledWith("selected", { step: "schematic" });
        fireEvent.click(screen.getByText("Save Schedule"));
        fireEvent.click(await screen.findByText("Print · pending"));
        await screen.findByText("Print · skipped");
        expect(api.patch).toHaveBeenLastCalledWith("selected", { dayOneStatus: "skipped" });
        expect(api.replaceClasses).not.toHaveBeenCalled();
    });

    it.each([false, true])("submits confirmed names once and preserves partial schematic columns (linked = %s)", async linked => {
        const slots = teachers.map(row => ({ ...row, display_name: "", account_id: null }));
        const draft: { current: StartingDraft | null } = { current: {
            accountId: "manager", sessionId: "selected", sessionRevision: 11, slotIds: slots.map(row => row.id),
            names: ["Coach A", ""], saveForLater: false,
            links: linked ? [{ id: "account", display_name: "Avery Lee", detail: "North" }, null] : undefined,
        } };
        api.snapshot.mockResolvedValue({ detail: { ...session, instructors: slots }, progress, record: null });
        api.replaceInstructors.mockResolvedValue({ instructors: [teachers[0], slots[1]], revision: 12 });
        render(<MemoryRouter initialEntries={["/setup"]}>
            <StartingDraftContext.Provider value={draft}><SessionPage guided /></StartingDraftContext.Provider>
        </MemoryRouter>);
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenCalledTimes(1);
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [
            { id: first, display_name: "Coach A", position: 0, ...(linked && { link_account_id: "account" }) },
            { id: second, display_name: "", position: 1 },
        ], 11, "schematic");
        expect(draft.current).toBeNull();
    });

    it.each([false, true])("retries a partial import and edits it after returning from the schedule (search enabled = %s)", async search => {
        api.search = search;
        const slots = teachers.map(row => ({ ...row, display_name: "", account_id: null }));
        const draft: { current: StartingDraft | null } = { current: {
            accountId: "manager", sessionId: "selected", sessionRevision: 11, slotIds: [first, second],
            names: ["Coach A", ""], saveForLater: false,
        } };
        api.snapshot.mockResolvedValue({ detail: { ...session, instructors: slots }, progress, record: null });
        api.replaceInstructors.mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({ instructors: [{ ...slots[0], display_name: "Coach A" }, slots[1]], revision: 12 })
            .mockResolvedValueOnce({ instructors: [{ ...slots[0], display_name: "Taylor" }, slots[1]], revision: 13 });
        render(<MemoryRouter initialEntries={["/setup"]}>
            <StartingDraftContext.Provider value={draft}><SessionPage guided /></StartingDraftContext.Provider>
        </MemoryRouter>);
        await screen.findByText(/Could not save instructors/);
        expect(api.replaceInstructors).toHaveBeenCalledOnce();
        expect(screen.getByLabelText("Instructor 1")).toHaveValue("Coach A");
        expect(screen.getByLabelText("Instructor 2")).not.toBeRequired();
        fireEvent.click(screen.getByText(/Add another instructor/));
        fireEvent.change(screen.getByLabelText("Instructor 3"), { target: { value: "   " } });
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenNthCalledWith(2, "selected", [
            { id: first, display_name: "Coach A", position: 0 },
            { id: second, display_name: "", position: 1 },
        ], 11, "schematic");

        fireEvent.click(screen.getByRole("button", { name: /Add instructors/ }));
        const firstName = await screen.findByLabelText("Instructor 1");
        expect(firstName).toBeRequired();
        expect(screen.getByLabelText("Instructor 2")).not.toBeRequired();
        fireEvent.change(firstName, { target: { value: " Taylor " } });
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenNthCalledWith(3, "selected", [
            { id: first, display_name: "Taylor", position: 0 },
            { id: second, display_name: "", position: 1 },
        ], 12, "schematic");
    });

    it.each(["blank slots", "class assignment", "saved name"])("rejects a draft after a change to the %s before setup opens", async change => {
        const draft: { current: StartingDraft | null } = { current: {
            accountId: "manager", sessionId: "selected", sessionRevision: 11,
            slotIds: [first, change === "blank slots" ? "another-slot" : second],
            names: ["Coach A", "Coach Morgan"], saveForLater: false,
        } };
        const slots = teachers.map(row => ({ ...row, display_name: "", account_id: null }));
        if (change === "saved name") slots[0].display_name = "Already saved";
        api.snapshot.mockResolvedValue({ detail: { ...session,
            instructors: slots,
            ...(change === "class assignment" && {
                session: { ...session.session, revision: 12 },
                classes: [{ ...lesson, session_instructor_id: second }],
            }),
        }, progress, record: null });
        render(<MemoryRouter initialEntries={["/setup"]}>
            <StartingDraftContext.Provider value={draft}><SessionPage guided /></StartingDraftContext.Provider>
        </MemoryRouter>);
        expect(await screen.findByRole("alert")).toHaveTextContent(/instructor list changed/i);
        expect(screen.getAllByRole("textbox").map(field => (field as HTMLInputElement).value)).toEqual(slots.map(slot => slot.display_name));
        expect(api.replaceInstructors).not.toHaveBeenCalled();
        expect(draft.current).toBeNull();
    });

    it("removes an imported slot, keeps its class and reopens with only the remaining instructor", async () => {
        const slots = teachers.map(row => ({ ...row, display_name: "", account_id: null }));
        const instructors = [{ ...slots[0], active: false }, { ...teachers[1], position: 0 }];
        api.snapshot.mockResolvedValue({ detail: { ...session, instructors: slots }, progress, record: null });
        api.replaceInstructors.mockResolvedValue({ instructors, revision: 12 });
        const view = start("/setup");
        fireEvent.click(await screen.findByRole("button", { name: "Remove instructor 1" }));
        expect(screen.queryByRole("button", { name: /add class|save classes/i })).toBeNull();
        expect(screen.queryByRole("button", { name: /Remove instructor/ })).toBeNull();
        fireEvent.change(screen.getByRole("textbox"), { target: { value: "Morgan" } });
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [
            { id: second, display_name: "Morgan", position: 0 },
        ], 11, "schematic");
        expect(api.replaceClasses).not.toHaveBeenCalled();
        view.unmount();
        api.snapshot.mockResolvedValue({ detail: { ...session, instructors }, progress: { ...progress, step: "instructors" }, record: null });
        start("/setup");
        expect(await screen.findByRole("textbox")).toHaveValue("Morgan");
    });

    it("saves partial names against existing slots and remembers the instructor step", async () => {
        const slots = teachers.map(row => ({ ...row, account_id: null, display_name: "" }));
        api.snapshot.mockResolvedValue({ detail: { ...session, instructors: slots }, progress, record: null });
        api.replaceInstructors.mockResolvedValue({
            instructors: [teachers[0], slots[1]], revision: 12, progress: { ...progress, step: "instructors" },
        });
        start("/setup");
        const inputs = await screen.findAllByRole("textbox");
        fireEvent.change(inputs[0], { target: { value: "   " } });
        expect(screen.getByText("Save and continue")).toBeDisabled();
        expect(screen.getByText("Save for later")).toBeDisabled();
        fireEvent.change(inputs[0], { target: { value: "Avery" } });
        fireEvent.click(screen.getByText("Save for later"));
        await screen.findByText(/Progress saved/);
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [
            { id: first, display_name: "Avery", position: 0 },
            { id: second, display_name: "", position: 1 },
        ], 11, "instructors");
        expect(api.patch).not.toHaveBeenCalled();

        api.replaceInstructors.mockResolvedValue({
            instructors: [teachers[0], slots[1]], revision: 13, progress: { ...progress, step: "schematic" },
        });
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenLastCalledWith("selected", [
            { id: first, display_name: "Avery", position: 0 },
            { id: second, display_name: "", position: 1 },
        ], 12, "schematic");
    });

    it.each(["Avery", "Morgan"])("requires the saved or linked name %s until the row is explicitly removed", async name => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, step: "instructors" }, record: null });
        start("/setup");
        const input = await screen.findByDisplayValue(name);
        expect(input).toBeRequired();
        fireEvent.change(input, { target: { value: "  " } });
        expect(screen.getByRole("alert")).toHaveTextContent(/saved or linked instructor/);
        expect(screen.getByText("Save and continue")).toBeDisabled();
        expect(screen.getByText("Save for later")).toBeDisabled();
        fireEvent.submit(input.closest("form")!);
        expect(api.replaceInstructors).not.toHaveBeenCalled();
        fireEvent.click(screen.getByLabelText(name === "Avery" ? "Remove instructor 1" : "Remove instructor 2"));
        expect(screen.getByText(/Saving will remove/)).toHaveTextContent(name);
        expect(screen.getByText("Save and continue")).toBeEnabled();
    });

    it("keeps the saved instructor list if saving the next setup step fails", async () => {
        const blank = { ...teachers[0], account_id: null, display_name: "" };
        api.snapshot.mockResolvedValue({ detail: { ...session, instructors: [blank] }, progress, record: null });
        api.replaceInstructors.mockResolvedValue({ instructors: [teachers[0]], revision: 12 });
        api.patch.mockRejectedValueOnce({ status: 503 });
        start("/setup");
        fireEvent.change(await screen.findByRole("textbox"), { target: { value: " Avery " } });
        fireEvent.click(screen.getByText("Save and continue"));

        expect(await screen.findByRole("alert")).toHaveTextContent("Instructors saved. Could not save your place.");
        expect(screen.getByRole("textbox")).toHaveValue("Avery");
        expect(api.replaceInstructors).toHaveBeenCalledOnce();
        expect(api.patch).toHaveBeenCalledWith("selected", { step: "schematic" });
        expect(screen.queryByText("Save Schedule")).toBeNull();
    });

    it("opens a configured session directly even with an old saved step", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, step: "instructors" }, record: saved(first) });
        start();
        await screen.findByText("Session editor");
        expect(api.snapshot).toHaveBeenCalledTimes(1);
        expect(api.patch).not.toHaveBeenCalled();
    });

    it("returns to a deliberately revisited task without changing links", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, step: "instructors" }, record: null });
        start();
        expect(await screen.findByDisplayValue("Avery")).toBeInTheDocument();
        expect(screen.getByText(/Linked account/)).toBeVisible();
        expect(api.snapshot).toHaveBeenCalledTimes(1);
        expect(api.current).not.toHaveBeenCalled();
        expect(api.get).not.toHaveBeenCalled();
        expect(api.progress).not.toHaveBeenCalled();
        expect(api.replaceInstructors).not.toHaveBeenCalled();
    });

    it("warns on gaps and accepts only the reviewed schematic revision", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, acceptedRevision: 6 }, record: saved() });
        start();
        fireEvent.click(await screen.findByText("Mark complete anyway"));
        await screen.findByText("Print · pending");
        expect(api.current).not.toHaveBeenCalled();
        expect(api.patch).toHaveBeenCalledWith("selected", { step: null, acceptedRevision: 7, expectedSessionRevision: 11 });
        expect(api.save).not.toHaveBeenCalled();
        expect(api.replaceClasses).not.toHaveBeenCalled();
    });

    it("respects current acceptance without making a printing choice", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, acceptedRevision: 7 }, record: saved() });
        start();
        await screen.findByText("Session editor");
        expect(api.snapshot).toHaveBeenCalledTimes(1);
        expect(screen.queryByText("Print · pending")).toBeNull();
        expect(api.patch).not.toHaveBeenCalled();
    });

    it("rejects both writes on conflict and preserves unchanged classes, codes, times and pool", async () => {
        const other = { ...lesson, id: "44444444-4444-4444-8444-444444444444", code: "002",
            start_time: "16:30", end_time: "17:00", session_instructor_id: second };
        api.snapshot.mockResolvedValue({ detail: { ...session, classes: [lesson, other] }, progress, record: null });
        api.save.mockRejectedValue({ status: 409 });
        start("/setup?session=wrong");
        await screen.findByText("001");
        fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: second } });
        expect(screen.getAllByRole("combobox")[0]).toHaveValue(second);
        fireEvent.click(screen.getByText("Save Schedule"));
        await screen.findByText(/No changes were saved/);
        const { id: _id, ...row } = lesson;
        const { id: _otherId, ...unchanged } = other;
        expect(api.save).toHaveBeenCalledWith("selected", {
            data: expect.anything(), expected_revision: 0, expected_session_revision: 11,
            classes: [{ ...row, session_instructor_id: second }, unchanged],
        });
        expect(api.replaceClasses).not.toHaveBeenCalled();
        expect(screen.queryByText("Print · pending")).toBeNull();
        expect(screen.getByText("Save Schedule")).toBeDisabled();
        expect(api.snapshot).toHaveBeenCalledWith("selected", expect.any(AbortSignal));
    });

    it("guards instructor row edits, failed drafts, task changes and Back", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, step: "instructors" }, record: null });
        api.replaceInstructors.mockRejectedValue(new Error("offline"));
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        const router = startDataRouter();
        fireEvent.click(await screen.findByText(/Add another instructor/));
        const schematic = screen.getByRole("button", { name: /Build the schematic/ });
        fireEvent.click(schematic);
        expect(confirm).toHaveBeenCalledOnce();
        expect(api.patch).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Remove instructor 3" }));
        const unload = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(false);
        fireEvent.change(screen.getByDisplayValue("Morgan"), { target: { value: "Taylor" } });
        fireEvent.click(screen.getByText("Save for later"));
        await screen.findByText(/Could not save instructors/);
        await act(async () => { await router.navigate(-1); });
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(screen.getByDisplayValue("Taylor")).toBeVisible();
        confirm.mockReturnValue(true);
        fireEvent.click(schematic);
        await screen.findByText("001");
        expect(api.patch).toHaveBeenCalledWith("selected", { step: "schematic" });
    });

    it("guards dirty board links and blocks departure during atomic save, then opens print", async () => {
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        let finish!: () => void;
        api.save.mockImplementationOnce((_, body) => new Promise(resolve => {
            finish = () => resolve({ data: body.data, revision: 1, session_revision: 12,
                classes: [{ ...lesson, session_instructor_id: second }] });
        }));
        const router = startDataRouter();
        await screen.findByText("001");
        fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: second } });
        expect(screen.getAllByRole("combobox")[0]).toHaveValue(second);
        fireEvent.click(screen.getByText("Go to Rosters"));
        expect(confirm).toHaveBeenCalledOnce();
        fireEvent.click(screen.getByRole("button", { name: /Add instructors/ }));
        expect(api.patch).not.toHaveBeenCalled();
        expect(confirm).toHaveBeenCalledTimes(2);
        fireEvent.click(screen.getByText("Save Schedule"));
        fireEvent.click(screen.getByText("Go to Rosters"));
        await act(async () => { await router.navigate(-1); });
        expect(router.state.location.pathname).toBe("/setup");
        expect(screen.getByRole("button", { name: /Add instructors/ })).toBeDisabled();
        await act(async () => finish());
        await screen.findByText("Print page");
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(api.save).toHaveBeenCalledOnce();
        expect(api.replaceClasses).not.toHaveBeenCalled();
    });

    it("clears the departure warning after saving an instructor draft", async () => {
        api.snapshot.mockResolvedValue({ detail: session, progress: { ...progress, step: "instructors" }, record: null });
        api.replaceInstructors.mockResolvedValue({ instructors: teachers, revision: 12 });
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        startDataRouter();
        fireEvent.change(await screen.findByDisplayValue("Morgan"), { target: { value: "Taylor" } });
        const unload = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(true);
        fireEvent.click(screen.getByText("Save for later"));
        await screen.findByText(/Progress saved/);
        fireEvent.click(screen.getByText("Go to Rosters"));
        await screen.findByText("Roster page");
        expect(confirm).not.toHaveBeenCalled();
    });

    it("allows an explicit discard on a route link", async () => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        startDataRouter();
        fireEvent.change(await screen.findByRole("combobox"), { target: { value: second } });
        fireEvent.click(screen.getByText("Go to Rosters"));
        await screen.findByText("Roster page");
        expect(api.save).not.toHaveBeenCalled();
    });

    it("leaves printing pending when exiting the print centre", async () => {
        const view = start("/print");
        await waitFor(() => expect(screen.getByText("Print · pending")).toBeVisible());
        view.unmount();
        expect(api.patch).not.toHaveBeenCalled();
    });
});

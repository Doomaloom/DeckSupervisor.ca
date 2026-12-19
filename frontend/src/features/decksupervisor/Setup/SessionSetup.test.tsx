import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GuidedSetup, SessionOverview, SessionPrint } from "./SessionSetup";
import type { PrintProps } from "../Print/Library";

const api = vi.hoisted(() => ({
    current: vi.fn(), replaceInstructors: vi.fn(), replaceClasses: vi.fn(),
    get: vi.fn(), save: vi.fn(), progress: vi.fn(), patch: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ isGuest: false, user: { id: "manager" }, capabilities: { accountId: "manager" },
        workflowCapabilities: { supervisor: true } }),
}));
vi.mock("../Schematic/useSelectedSession", () => ({ useSelectedSession: () => "selected" }));
vi.mock("../../../lib/serverApi", async importActual => ({
    ...await importActual<typeof import("../../../lib/serverApi")>(),
    sessionsApi: api, schematicsV2Api: api,
}));
vi.mock("../../../lib/api/sessions/setup", () => ({
    getSetupProgress: api.progress, updateSetupProgress: api.patch,
}));
vi.mock("../Print/Print.component", () => ({
    default: ({ dayOneStatus, onDayOneStatus }: PrintProps) =>
        <button onClick={() => onDayOneStatus?.("skipped")}>Print · {dayOneStatus}</button>,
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
    revision: 7, data: { assignments: [{ instructorId, order: 0, lane: 0, classIds: [id] }] },
});
const progress = { step: null, dayOneStatus: "pending", acceptedRevision: null };

function start(path = "/session?open=1", sidebar = false) {
    return render(<MemoryRouter initialEntries={[path]}>
        {sidebar && <aside id="setup-sidebar" />}
        <Routes>
            <Route path="/session" element={<SessionOverview />} />
            <Route path="/setup" element={<GuidedSetup />} />
            <Route path="/print" element={<SessionPrint />} />
        </Routes>
    </MemoryRouter>);
}

describe("session setup", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        api.current.mockResolvedValue(session);
        api.progress.mockResolvedValue(progress);
        api.patch.mockImplementation(async (_, patch) => ({ ...progress, ...patch }));
        api.get.mockRejectedValue({ status: 404 });
        api.save.mockImplementation(async (_, body) => ({ data: body.data, revision: 1 }));
    });

    it("retains blank slot IDs, ignores inactive rows and opens print only after saving the schematic", async () => {
        const blank = { ...session, instructors: [
            { ...teachers[0], active: false }, { ...teachers[0], display_name: "", account_id: null },
        ] };
        api.current.mockResolvedValueOnce(blank).mockResolvedValueOnce(blank);
        api.replaceInstructors.mockResolvedValue({ instructors: [teachers[0]], revision: 12 });
        start(undefined, true);
        const input = await screen.findByRole("textbox");
        expect(within(screen.getByRole("complementary")).getByRole("button", { name: /Build the schematic/ })).toBeDisabled();
        fireEvent.change(input, { target: { value: " Avery " } });
        fireEvent.click(screen.getByText("Save and continue"));
        await screen.findByText("001");
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [{ id: first, display_name: "Avery", position: 0 }], 11);
        expect(api.patch).toHaveBeenCalledWith("selected", { step: "schematic" });
        fireEvent.click(screen.getByText("Save Schedule"));
        fireEvent.click(await screen.findByText("Print · pending"));
        await screen.findByText("Print · skipped");
        expect(api.patch).toHaveBeenLastCalledWith("selected", { dayOneStatus: "skipped" });
        expect(api.replaceClasses).not.toHaveBeenCalled();
    });

    it("saves partial names against existing slots and remembers the instructor step", async () => {
        const slots = teachers.map(row => ({ ...row, account_id: null, display_name: "" }));
        api.current.mockResolvedValue({ ...session, instructors: slots });
        api.replaceInstructors.mockResolvedValue({ instructors: [teachers[0], slots[1]], revision: 12 });
        start("/setup");
        const inputs = await screen.findAllByRole("textbox");
        fireEvent.change(inputs[0], { target: { value: "Avery" } });
        fireEvent.click(screen.getByText("Save for later"));
        await screen.findByText(/Progress saved/);
        expect(api.replaceInstructors).toHaveBeenCalledWith("selected", [
            { id: first, display_name: "Avery", position: 0 },
            { id: second, display_name: "", position: 1 },
        ], 11);
        expect(api.patch).toHaveBeenCalledWith("selected", { step: "instructors" });
    });

    it("opens a configured session directly even with an old saved step", async () => {
        api.get.mockResolvedValue(saved(first));
        api.progress.mockResolvedValue({ ...progress, step: "instructors" });
        start();
        await screen.findByText("Setup complete");
        expect(api.patch).not.toHaveBeenCalled();
    });

    it("returns to a deliberately revisited task without changing links", async () => {
        api.progress.mockResolvedValue({ ...progress, step: "instructors" });
        start();
        expect(await screen.findByDisplayValue("Avery")).toBeInTheDocument();
        expect(screen.getByText(/Linked account/)).toBeVisible();
        expect(api.replaceInstructors).not.toHaveBeenCalled();
    });

    it("warns on gaps and accepts only the reviewed schematic revision", async () => {
        api.get.mockResolvedValue(saved());
        api.progress.mockResolvedValue({ ...progress, acceptedRevision: 6 });
        start();
        fireEvent.click(await screen.findByText("Mark complete anyway"));
        await screen.findByText("Print · pending");
        expect(api.patch).toHaveBeenCalledWith("selected", { step: null, acceptedRevision: 7, expectedSessionRevision: 11 });
        expect(api.save).not.toHaveBeenCalled();
        expect(api.replaceClasses).not.toHaveBeenCalled();
    });

    it("respects current acceptance without making a printing choice", async () => {
        api.get.mockResolvedValue(saved());
        api.progress.mockResolvedValue({ ...progress, acceptedRevision: 7 });
        start();
        await screen.findByText("Setup complete");
        expect(screen.getByText("Day 1 printing · Pending")).toBeInTheDocument();
        expect(api.patch).not.toHaveBeenCalled();
    });

    it("reports partial saves and preserves unchanged classes, codes, times and pool", async () => {
        const other = { ...lesson, id: "44444444-4444-4444-8444-444444444444", code: "002",
            start_time: "16:30", end_time: "17:00", session_instructor_id: second };
        api.current.mockResolvedValue({ ...session, classes: [lesson, other] });
        api.replaceClasses.mockRejectedValue({ status: 409 });
        start("/setup?session=wrong");
        await screen.findByText("001");
        fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: second } });
        await screen.findByText(/001 → Morgan/);
        fireEvent.click(screen.getByText("Save Schedule"));
        await screen.findByText(/teaching assignments could not be confirmed/);
        const { id: _id, ...row } = lesson;
        const { id: _otherId, ...unchanged } = other;
        expect(api.replaceClasses).toHaveBeenCalledWith("selected", [{ ...row, session_instructor_id: second }, unchanged], 11);
        expect(screen.queryByText("Print · pending")).toBeNull();
        expect(screen.getByText("Save Schedule")).toBeDisabled();
        expect(api.current).toHaveBeenCalledWith("selected");
    });

    it("leaves printing pending when exiting the print centre", async () => {
        const view = start("/print");
        await waitFor(() => expect(screen.getByText("Print · pending")).toBeVisible());
        view.unmount();
        expect(api.patch).not.toHaveBeenCalled();
    });
});

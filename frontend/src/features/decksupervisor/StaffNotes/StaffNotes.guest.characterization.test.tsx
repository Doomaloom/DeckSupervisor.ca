import { getStoredItem, setStoredItem } from "../../../lib/storage/browserStorage";
// Characterization tests: pin CURRENT guest staff-note behaviour (memory-only drafts,
// storage keys, no network writes) and the report-export payload, before StaffNotes is split.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../lib/storage/storageScope";
import StaffNotesPage from "./StaffNotes.component";

const mocks = vi.hoisted(() => ({
    fetchSessionNotes: vi.fn(),
    fetchSessionReports: vi.fn(),
    createSessionNote: vi.fn(),
    updateSessionNote: vi.fn(),
    deleteSessionNote: vi.fn(),
    createSessionReport: vi.fn(),
    updateSessionReport: vi.fn(),
    deleteSessionReport: vi.fn(),
    notice: vi.fn(),
    pdf: vi.fn(),
    auth: {
        accountType: "part_time",
        isGuest: true,
        user: null as { id: string } | null,
    },
    session: {
        sessionId: null as string | null,
        session: {
            session_day: "Mo",
            location: "Pool",
            session_season: "Fall",
            session_year: 2026,
            start_date: "2026-09-14",
        },
        access: { mode: "owner" },
    },
    instructors: ["QA Instructor"],
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock(
    "../../../app/hooks/useCurrentSession",
    () => ({ useCurrentSession: () => mocks.session }),
);
vi.mock(
    "../../../app/hooks/useCurrentTeam",
    () => ({ useCurrentTeam: () => ({ currentTeamId: null }) }),
);
vi.mock(
    "../../../app/hooks/useCurrentTerm",
    () => ({ useCurrentTerm: () => ({ currentTerm: null }) }),
);
vi.mock(
    "../Print/hooks/useSessionInstructors",
    () => ({ useSessionInstructors: () => mocks.instructors }),
);
vi.mock(
    "../../../lib/storage/sessionStorage",
    () => ({ getCurrentSessionId: () => "guest-sess" }),
);
vi.mock("../../../lib/serverApi", () => mocks);
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.notice }));
vi.mock(
    "../../../shared/pdf",
    () => ({ generateSessionReportPdf: mocks.pdf }),
);

const memory = new Map<string, string>();
const originalLocalStorage = Object.getOwnPropertyDescriptor(window, "localStorage");
const stubStorage = {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
    clear: () => memory.clear(),
};

const networkWrites = () =>
    [
        mocks.createSessionNote,
        mocks.updateSessionNote,
        mocks.deleteSessionNote,
        mocks.createSessionReport,
        mocks.updateSessionReport,
        mocks.deleteSessionReport,
        mocks.fetchSessionNotes,
        mocks.fetchSessionReports,
    ].reduce((sum, fn) => sum + fn.mock.calls.length, 0);

const key = (tab: string) => `cob:guest:notes::guest-sess::${tab}`;
const stored = (tab: string) => JSON.parse(getStoredItem(key(tab)) ?? "null");

beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "localStorage", { configurable: true, value: stubStorage });
    memory.clear();
    setStorageScope("guest");
    mocks.auth.isGuest = true;
    mocks.auth.user = null;
    mocks.session.sessionId = null;
    mocks.session.access.mode = "owner";
});
afterEach(() => {
    memory.clear();
    if (originalLocalStorage) Object.defineProperty(window, "localStorage", originalLocalStorage);
});

describe("guest staff notes", () => {
    it("adds and deletes notes in memory under the scoped key with no network call", async () => {
        render(<StaffNotesPage />);
        fireEvent.change(screen.getByPlaceholderText("Write a note"), {
            target: { value: "  Guest note  " },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
        await screen.findByText("Guest note");
        expect(memory.size).toBe(0);
        const rows = stored("general");
        expect(rows).toHaveLength(1);
        expect(Object.keys(rows[0]).sort()).toEqual(["createdAt", "id", "text"]);
        expect(rows[0].text).toBe("Guest note");
        expect(screen.getByPlaceholderText("Write a note")).toHaveValue("");
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        await waitFor(() => expect(screen.queryByText("Guest note")).toBeNull());
        expect(stored("general")).toEqual([]);
        expect(networkWrites()).toBe(0);
    });

    it("stores employee notes per tab and clears the employee selection after adding", async () => {
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Employee Coaching" }));
        fireEvent.change(screen.getByRole("combobox"), {
            target: { value: "QA Instructor" },
        });
        fireEvent.change(screen.getByPlaceholderText("Write a note"), {
            target: { value: "Coach me" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
        await screen.findByText("Coach me");
        expect(stored("coaching")[0]).toMatchObject({
            text: "Coach me",
            employeeName: "QA Instructor",
        });
        expect(stored("general")).toBeNull();
        expect(screen.getByRole("combobox")).toHaveValue("");
        expect(networkWrites()).toBe(0);
    });

    it("adds, toggles and deletes todos in memory with no network call", async () => {
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Todo" }));
        fireEvent.change(screen.getByPlaceholderText("Add a todo item"), {
            target: { value: "Buy floats" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add Todo" }));
        await screen.findByText("Buy floats");
        expect(stored("todo")[0]).toMatchObject({ text: "Buy floats", done: false });
        fireEvent.click(screen.getByRole("checkbox"));
        await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
        expect(stored("todo")[0].done).toBe(true);
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        await waitFor(() => expect(screen.queryByText("Buy floats")).toBeNull());
        expect(stored("todo")).toEqual([]);
        expect(networkWrites()).toBe(0);
    });

    it("loads stored notes again after remount and does not see another scope's notes", async () => {
        setStoredItem(
            key("general"),
            JSON.stringify([{ id: "n1", createdAt: "2026-09-01T10:00:00Z", text: "Kept" }]),
        );
        stubStorage.setItem(
            "cob:someone:notes::guest-sess::general",
            JSON.stringify([{ id: "n2", createdAt: "2026-09-01T10:00:00Z", text: "Other" }]),
        );
        render(<StaffNotesPage />);
        await screen.findByText("Kept");
        expect(screen.queryByText("Other")).toBeNull();
        expect(networkWrites()).toBe(0);
    });

    it("creates, normalizes, autosaves and deletes guest reports locally without the network", async () => {
        const created = "2026-09-01T10:00:00.000Z";
        setStoredItem(
            key("report"),
            JSON.stringify([
                { id: "old", title: "", reportData: {}, createdAt: created },
                {
                    id: "new",
                    title: "Newer",
                    reportData: {},
                    createdAt: created,
                    updatedAt: "2026-09-05T10:00:00.000Z",
                    authorName: "Me",
                },
            ]),
        );
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        const title = await screen.findByRole("textbox", { name: "Report Title" });
        // sorted newest first, first one selected, defaults filled in
        expect(title).toHaveValue("Newer");
        expect(screen.getByText(/Session:\s*Monday Fall 2026 \| Pool/)).toBeInTheDocument();
        const select = screen.getAllByRole("combobox")[0] as HTMLSelectElement;
        expect(Array.from(select.options).map((o) => o.value)).toEqual(["new", "old"]);
        expect(select.options[1].textContent).toMatch(/^Untitled report - /);

        fireEvent.change(title, { target: { value: "Edited locally" } });
        await screen.findByText(/^Saved in memory at /, {}, { timeout: 2500 });
        const afterSave = stored("report");
        expect(afterSave.map((r: { id: string }) => r.id)).toEqual(["new", "old"]);
        expect(afterSave[0].title).toBe("Edited locally");
        expect(afterSave[0].authorName).toBe("Me");

        fireEvent.click(screen.getByRole("button", { name: "Create New Report" }));
        await waitFor(() => expect(stored("report")).toHaveLength(3));
        const withNew = stored("report");
        expect(withNew[0].title).toMatch(/^Report - /);
        expect(withNew[0].authorName).toBe("Guest");
        expect(withNew[0].sessionContext).toBe("Monday Fall 2026 | Pool");
        await screen.findByText("Saved in memory");

        vi.spyOn(window, "confirm").mockReturnValue(true);
        fireEvent.click(screen.getByRole("button", { name: "Delete Report" }));
        await waitFor(() => expect(stored("report")).toHaveLength(2));
        expect(networkWrites()).toBe(0);
    });
});

describe("report export payload", () => {
    it("builds the PDF payload from the saved draft with trimmed and filtered staff entries", async () => {
        mocks.auth.isGuest = false;
        mocks.auth.user = { id: "owner" };
        mocks.session.sessionId = "session-a";
        mocks.fetchSessionNotes.mockResolvedValue({ notes: [] });
        mocks.fetchSessionReports.mockResolvedValue({
            reports: [{
                id: "report-a",
                session_id: "session-a",
                created_by: "owner",
                created_at: "2026-09-19T12:00:00Z",
                updated_at: "2026-09-20T12:00:00Z",
                title: "Fall report",
                report_data: {
                    staff: {
                        performance: [
                            { instructor: " Pat ", text: "Good" },
                            { instructor: " ", text: " " },
                        ],
                        strengthWeakness: [{
                            instructor: " Pat ",
                            text: "strengths:calm| loud |weaknesses:late",
                        }],
                        successionPlans: [{ instructor: "Sam", text: "" }],
                        instructorCovers: [
                            { instructor: " A ", coveredBy: " B ", details: "d" },
                            { instructor: "", coveredBy: "", details: " " },
                        ],
                    },
                },
                author: { first_name: "QA", last_name: "Owner", email: "" },
            }],
        });
        const blob = new Blob(["x"]);
        mocks.pdf.mockResolvedValue({ blob, filename: "report.pdf" });
        const createUrl = vi.fn(() => "blob:x");
        const revokeUrl = vi.fn();
        Object.assign(window.URL, {
            createObjectURL: createUrl,
            revokeObjectURL: revokeUrl,
        });
        render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        await screen.findByRole("textbox", { name: "Report Title" });
        fireEvent.click(screen.getByRole("button", { name: "Export Report" }));
        await waitFor(() => expect(mocks.pdf).toHaveBeenCalledTimes(1));
        const payload = mocks.pdf.mock.calls[0][0];
        expect(payload.title).toBe("Fall report");
        expect(payload.sessionContext).toBe("Monday Fall 2026 | Pool");
        expect(payload.authorName).toBe("QA Owner");
        expect(payload.createdAt).toBe("2026-09-19T12:00:00Z");
        expect(payload.updatedAt).toBe("2026-09-20T12:00:00Z");
        expect(payload.staff.performance).toEqual([
            { instructor: "QA Instructor", text: "" },
            { instructor: "Pat", text: "Good" },
        ]);
        expect(payload.staff.successionPlans).toEqual([{ instructor: "Sam", text: "" }]);
        expect(payload.staff.instructorCovers).toEqual([
            { instructor: "A", coveredBy: "B", details: "d" },
        ]);
        expect(payload.staff.strengthWeakness).toEqual([
            { instructor: "QA Instructor", strengths: [], weaknesses: [] },
            { instructor: "Pat", strengths: ["calm", "loud"], weaknesses: ["late"] },
        ]);
        expect(Object.keys(payload).sort()).toEqual([
            "authorName",
            "createdAt",
            "lessonStructure",
            "parentCustomerFeedback",
            "projectsInitiatives",
            "safetyFacility",
            "sessionContext",
            "staff",
            "title",
            "updatedAt",
        ]);
        await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith("blob:x"));
        expect(createUrl).toHaveBeenCalledWith(blob);
    });
});

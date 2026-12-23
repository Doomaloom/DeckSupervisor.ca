import { getStoredItem, setStoredItem } from "../../../lib/storage/browserStorage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { gate } from "../../../test/fakeBackend";
import StaffNotesPage from "./StaffNotes.component";

const mocks = vi.hoisted(() => ({
    notice: vi.fn(),
    pdf: vi.fn(),
    auth: {
        isGuest: true,
        user: null as { id: string } | null,
    },
    session: {
        sessionId: "guest-sess",
        session: {
            id: "guest-sess",
            session_day: "Mo",
            location: "Pool",
            session_season: "Fall",
            session_year: 2026,
            start_date: "2026-09-14",
        },
    },
    instructors: ["QA Instructor"],
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock(
    "../../../app/hooks/useCurrentSession",
    () => ({ useCurrentSession: () => mocks.session }),
);
vi.mock(
    "../Print/hooks/useSessionInstructors",
    () => ({ useSessionInstructors: () => mocks.instructors }),
);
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

const key = (tab: string) => `cob:guest:notes::guest-sess::${tab}`;
const stored = (tab: string) => JSON.parse(getStoredItem(key(tab)) ?? "null");

beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "localStorage", { configurable: true, value: stubStorage });
    memory.clear();
    setStorageScope("guest");
    mocks.auth.isGuest = true;
    mocks.auth.user = null;
    mocks.session.sessionId = "guest-sess";
    mocks.session.session.id = "guest-sess";
    vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    memory.clear();
    if (originalLocalStorage) Object.defineProperty(window, "localStorage", originalLocalStorage);
});

describe("guest staff notes", () => {
    it("disables new entries without a session", () => {
        mocks.session.sessionId = "";
        render(<StaffNotesPage />);
        expect(screen.getByText("Select a session to add notes.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Add Note" })).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Todo" }));
        expect(screen.getByRole("button", { name: "Add Todo" })).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        expect(screen.getByRole("button", { name: "Create New Report" })).toBeDisabled();
    });

    it("clears entries and unsent text when the session changes", () => {
        setStoredItem(key("general"), JSON.stringify([{ id: "a", createdAt: "2026-09-01", text: "Private note" }]));
        const view = render(<StaffNotesPage />);
        expect(screen.getByText("Private note")).toBeInTheDocument();
        fireEvent.change(screen.getByPlaceholderText("Write a note"), { target: { value: "Unsent" } });
        mocks.session.sessionId = "another-session";
        view.rerender(<StaffNotesPage />);
        expect(screen.queryByText("Private note")).toBeNull();
        expect(screen.getByPlaceholderText("Write a note")).toHaveValue("");
    });

    it("never falls back to guest notes while an account waits for permissions", () => {
        mocks.auth.user = { id: "account" };
        mocks.auth.isGuest = false;
        render(<StaffNotesPage />);
        expect(screen.getByText("Notes are unavailable for this account.")).toBeInTheDocument();
        expect(screen.queryByPlaceholderText("Write a note")).toBeNull();
    });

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
        expect(screen.getByText(/^Saved in memory at /)).toBeVisible();
        const afterSave = stored("report");
        expect(afterSave.map((r: { id: string }) => r.id)).toEqual(["new", "old"]);
        expect(afterSave[0].title).toBe("Edited locally");
        expect(afterSave[0].authorName).toBe("Me");

        fireEvent.click(screen.getByRole("button", { name: "Todo" }));
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        expect(screen.getByLabelText("Report Title")).toHaveValue("Edited locally");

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
    });
});

describe("report export payload", () => {
    it("drops a pending download after the guest signs in", async () => {
        const pending = gate<{ filename: string; blob: Blob }>();
        mocks.pdf.mockReturnValueOnce(pending.promise);
        const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        const view = render(<StaffNotesPage />);
        fireEvent.click(screen.getByRole("button", { name: "Report" }));
        fireEvent.click(screen.getByRole("button", { name: "Create New Report" }));
        fireEvent.click(screen.getByRole("button", { name: "Export Report" }));
        await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());

        mocks.auth.user = { id: "account" };
        mocks.auth.isGuest = false;
        view.rerender(<StaffNotesPage />);
        await act(async () => { pending.release({ filename: "guest.pdf", blob: new Blob(["x"]) }); });
        expect(click).not.toHaveBeenCalled();
        expect(mocks.notice).not.toHaveBeenCalled();
    });

    it("builds the PDF payload from the saved draft with trimmed and filtered staff entries", async () => {
        setStoredItem(key("report"), JSON.stringify([{
            id: "report-a",
            createdAt: "2026-09-19T12:00:00Z",
            updatedAt: "2026-09-20T12:00:00Z",
            title: "Fall report",
            reportData: {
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
            authorName: "QA Owner",
        }]));
        vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        const blob = new Blob(["x"]);
        mocks.pdf.mockResolvedValue({ blob, filename: "report.pdf" });
        const createUrl = vi.fn(() => "blob:x");
        const revokeUrl = vi.fn();
        vi.stubGlobal("URL", class extends URL {
            static createObjectURL = createUrl;
            static revokeObjectURL = revokeUrl;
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

import { installLocalStorage } from "../../../test/storage";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rosterFile, summaryFile } from "./__fixtures__/plannerImportFixtures";
import SessionPlanning from "./SessionPlanning.component";
import { useSessionPlanningLogic } from "./SessionPlanning.logic";

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        user: { id: "sup-1" },
        profile: { id: "sup-1" },
        capabilities: { accountId: "sup-1", emailConfirmed: true, roles: [], designations: [] },
        workflowCapabilities: { supervisor: true, instructor: false },
    }),
}));

const fetchMock = vi.fn();
beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock.mockReset());
    sessionStorage.clear();
    installLocalStorage();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
});

const mountLogic = () => renderHook(useSessionPlanningLogic, { wrapper: MemoryRouter });

describe("local planner imports", () => {
    it("loads both files locally, appends parser warnings and forgets the dataset on unmount", async () => {
        sessionStorage.setItem("cob:sup-1:sessionPlannerDataset", "{bad");
        localStorage.setItem("sessionPlannerDataset", "old");
        const read = vi.spyOn(Object.getPrototypeOf(sessionStorage), "getItem");
        const write = vi.spyOn(Object.getPrototypeOf(sessionStorage), "setItem");
        const { result, unmount } = mountLogic();
        expect(result.current.dataset).toBeNull();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile("91003"), false));
        expect(result.current.dataset?.classes).toHaveLength(3);
        expect(result.current.error).toBe("");
        expect(result.current.statusMessage).toBe(
            "Loaded 3 classes and 2 participants. 2 activity-summary classes have no roster participants. " +
            "1 roster classes were not present in the activity summary and were included from the roster.",
        );
        expect(result.current.shouldShowPlanner).toBe(true);
        unmount();
        expect(mountLogic().result.current.dataset).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
    });

    it("ignores an earlier file read if a later import finishes first", async () => {
        const { result } = mountLogic();
        const delayed = summaryFile();
        let finish!: (value: string) => void;
        delayed.text = () => new Promise(resolve => { finish = resolve; });
        let pending!: Promise<void>;
        act(() => { pending = result.current.handlePlannerImport(delayed, rosterFile(), false); });
        expect(result.current.statusMessage).toBe("Analyzing activity summary and roster...");
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        const current = result.current.dataset;
        finish("invalid");
        await act(async () => pending);
        expect(result.current.dataset).toBe(current);
        expect(result.current.error).toBe("");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("keeps the loaded roster on invalid headers or unreadable files", async () => {
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        const existing = result.current.dataset;
        const invalid = new File(["wrong header"], "invalid.csv");
        await act(async () => result.current.handlePlannerImport(invalid, rosterFile(), false));
        expect(result.current.error).toMatch(/activity summary CSV header/);
        expect(result.current.statusMessage).toBe("");
        expect(result.current.dataset).toBe(existing);
        invalid.text = async () => { throw new Error("The file is unavailable."); };
        await act(async () => result.current.handlePlannerImport(summaryFile(), invalid, false));
        expect(result.current.error).toBe("The file is unavailable.");
        expect(result.current.dataset).toBe(existing);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([true, false])("preserves local calls, moves and the active call only for merges (merge=%s)", async (merge) => {
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        const [first, second] = result.current.dataset!.participants;
        await act(async () => result.current.setCallRecord(first.id, { status: "reached", notes: "fake note" }));
        await act(async () => result.current.setClassMove(first.classKey, { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }));
        await act(async () => result.current.startCall(second.id));
        await act(async () => result.current.handlePlannerImport(summaryFile("91003"), rosterFile("91003"), merge));
        const updated = result.current.dataset!;
        expect(updated.classes).toHaveLength(merge ? 3 : 2);
        expect(updated.sourceFileName).toBe("activity.csv, roster.csv");
        if (merge) {
            expect(updated.callRecords[first.id]).toMatchObject({ status: "reached", notes: "fake note" });
            expect(updated.classes.find(c => c.classKey === first.classKey)).toMatchObject({
                plannedMoveType: "new_time", plannedMoveTime: "6:00 PM",
            });
            expect(result.current.activeCallRecord).toMatchObject({ participantId: second.id, status: "called" });
        } else {
            expect(updated.callRecords[first.id]).toBeUndefined();
            expect(updated.classes.every(c => c.plannedMoveType === "")).toBe(true);
            expect(result.current.activeCallRecord).toBeFalsy();
        }
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe("planner import form", () => {
    async function chooseFiles(container: HTMLElement, user: ReturnType<typeof userEvent.setup>, which: "both" | "activity" | "roster") {
        const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"][accept=".csv"]');
        if (which !== "roster") await user.upload(inputs[0], summaryFile());
        if (which !== "activity") await user.upload(inputs[1], rosterFile());
    }

    it("the Load button stays disabled until both files are chosen, and no request is made", async () => {
        const user = userEvent.setup();
        const { container } = render(<MemoryRouter><SessionPlanning /></MemoryRouter>);
        const button = screen.getByRole("button", { name: "Load Planner" });
        expect(button).toBeDisabled();
        await chooseFiles(container, user, "activity");
        expect(button).toBeDisabled();
        await user.click(button);
        expect(fetchMock).not.toHaveBeenCalled();
        await chooseFiles(container, user, "roster");
        expect(button).toBeEnabled();
        expect(screen.getByText("activity.csv")).toBeVisible();
        expect(screen.getByText("roster.csv")).toBeVisible();
    });

    it("the Load button is also disabled with only the roster chosen", async () => {
        const user = userEvent.setup();
        const { container } = render(<MemoryRouter><SessionPlanning /></MemoryRouter>);
        await chooseFiles(container, user, "roster");
        expect(screen.getByRole("button", { name: "Load Planner" })).toBeDisabled();
    });

    it("import success shows the status line, the loaded file names, and the replace/add buttons", async () => {
        const user = userEvent.setup();
        const { container } = render(<MemoryRouter><SessionPlanning /></MemoryRouter>);
        await chooseFiles(container, user, "both");
        await user.click(screen.getByRole("button", { name: "Load Planner" }));

        expect(await screen.findByText(/Loaded 2 classes and 2 participants\./)).toBeVisible();
        expect(screen.getByText("activity.csv, roster.csv")).toBeVisible();
        expect(screen.getByRole("button", { name: "Replace Planner Data" })).toBeVisible();
        expect(screen.getByRole("button", { name: "Add to Planner" })).toBeVisible();
        expect(screen.queryByText("Upload the matching activity summary and roster CSVs to start planning.")).toBeNull();
    });

    it("an empty roster shows a parser error and keeps the import prompt", async () => {
        const user = userEvent.setup();
        const { container } = render(<MemoryRouter><SessionPlanning /></MemoryRouter>);
        await chooseFiles(container, user, "activity");
        const files = container.querySelectorAll<HTMLInputElement>('input[type="file"][accept=".csv"]');
        await user.upload(files[1], new File([], "empty.csv", { type: "text/csv" }));
        await user.click(screen.getByRole("button", { name: "Load Planner" }));
        expect(await screen.findByText("the roster CSV is empty")).toBeVisible();
        await waitFor(() => expect(screen.getByText("Upload the matching activity summary and roster CSVs to start planning.")).toBeVisible());
    });
});

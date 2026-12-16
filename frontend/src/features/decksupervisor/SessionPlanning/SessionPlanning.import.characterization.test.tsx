import { getStoredItem } from "../../../lib/storage/browserStorage";
// Characterization tests: pin CURRENT frontend behaviour of the two-file planner import (real serverApi, mocked fetch).
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSessionPlannerAnalyze } from "../../../lib/serverApi";
import { setStorageScope } from "../../../lib/storage/storageScope";
import SessionPlanning from "./SessionPlanning.component";
import { useSessionPlanningLogic } from "./SessionPlanning.logic";
import {
    BACKEND_BAD_HEADER_BODY,
    BACKEND_MISSING_ACTIVITY_BODY,
    BACKEND_MISSING_ROSTER_BODY,
    CLASS_PRIVATE,
    CLASS_SPLASH_1,
    CLASS_SPLASH_2,
    emptyClassesResponse,
    importResponse,
    PARTICIPANT_ONE,
    PARTICIPANT_TWO,
} from "./__fixtures__/plannerImportFixtures";

const SCOPED_DATASET_KEY = "cob:guest:sessionPlannerDataset";
let storageValues: Map<string, string>;
const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const textResponse = (body: string, status: number) => new Response(body, { status });
const summaryFile = () => new File(["fake summary"], "activity.csv", { type: "text/csv" });
const rosterFile = () => new File(["fake roster"], "roster.csv", { type: "text/csv" });

beforeEach(() => {
    storageValues = new Map();
    vi.stubGlobal("sessionStorage", {
        getItem: (key: string) => storageValues.get(key) ?? null,
        setItem: (key: string, value: string) => void storageValues.set(key, value),
        removeItem: (key: string) => void storageValues.delete(key),
    });
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    setStorageScope("guest");
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("fetchSessionPlannerAnalyze request", () => {
    it("POSTs multipart to /api/session-planner/analyze with credentials, fields activity_summary_file then roster_file, and no explicit headers", async () => {
        fetchMock.mockImplementation(async () => jsonResponse(importResponse));
        const activity = summaryFile();
        const roster = rosterFile();
        const result = await fetchSessionPlannerAnalyze(activity, roster);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/session-planner/analyze");
        expect(init.method).toBe("POST");
        expect(init.credentials).toBe("include");
        expect(init.headers).toBeUndefined();
        const body = init.body as FormData;
        expect(body).toBeInstanceOf(FormData);
        expect(Array.from(body.keys())).toEqual(["activity_summary_file", "roster_file"]);
        expect((body.get("activity_summary_file") as File).name).toBe("activity.csv");
        expect((body.get("roster_file") as File).name).toBe("roster.csv");
        expect(result).toEqual(importResponse);
    });

    it("throws Error(body text) for any non-2xx, verbatim (backend bad-header and missing-file bodies), regardless of status", async () => {
        fetchMock.mockResolvedValueOnce(textResponse(BACKEND_BAD_HEADER_BODY, 400));
        await expect(fetchSessionPlannerAnalyze(summaryFile(), rosterFile())).rejects.toThrow(
            'Failed to analyze session planner CSVs: the activity summary CSV column 1 is "Group Name"; expected exactly "GroupName"',
        );
        fetchMock.mockResolvedValueOnce(textResponse(BACKEND_MISSING_ROSTER_BODY, 400));
        await expect(fetchSessionPlannerAnalyze(summaryFile(), rosterFile())).rejects.toThrow("No roster file uploaded");
        fetchMock.mockResolvedValueOnce(textResponse(BACKEND_MISSING_ACTIVITY_BODY, 400));
        await expect(fetchSessionPlannerAnalyze(summaryFile(), rosterFile())).rejects.toThrow("No activity summary file uploaded");
        fetchMock.mockResolvedValueOnce(textResponse("upstream down", 502));
        await expect(fetchSessionPlannerAnalyze(summaryFile(), rosterFile())).rejects.toThrow("upstream down");
        fetchMock.mockResolvedValueOnce(textResponse("", 500));
        await expect(fetchSessionPlannerAnalyze(summaryFile(), rosterFile())).rejects.toThrow(
            "Failed to analyze session planner CSVs",
        );
    });

    it("does not check the file arguments itself: it always sends both fields, so missing-file errors come from the server", async () => {
        fetchMock.mockImplementation(async () => textResponse(BACKEND_MISSING_ROSTER_BODY, 400));
        await expect(fetchSessionPlannerAnalyze(summaryFile(), undefined as never)).rejects.toThrow("No roster file uploaded");
        const body = (fetchMock.mock.calls[0][1] as RequestInit).body as FormData;
        expect(Array.from(body.keys())).toEqual(["activity_summary_file", "roster_file"]);
        // FormData stringifies a missing file argument.
        expect(body.get("roster_file")).toBe("undefined");
    });

    it("a network failure rejects with the fetch error unchanged", async () => {
        const failure = new TypeError("Failed to fetch");
        fetchMock.mockRejectedValue(failure);
        await expect(fetchSessionPlannerAnalyze(summaryFile(), rosterFile())).rejects.toBe(failure);
    });
});

function wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter>{children}</MemoryRouter>;
}
function mountLogic() {
    return renderHook(() => useSessionPlanningLogic(), { wrapper });
}

describe("useSessionPlanningLogic.handlePlannerImport", () => {
    it("success: dataset is the server dataset, held in scoped memory, status summarises counts and appends warnings, error cleared", async () => {
        fetchMock.mockImplementation(async () => jsonResponse(importResponse));
        const { result } = mountLogic();
        expect(result.current.dataset).toBeNull();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));

        expect(result.current.dataset).toEqual(importResponse.dataset);
        expect(result.current.error).toBe("");
        expect(result.current.statusMessage).toBe(
            "Loaded 3 classes and 2 participants. 1 activity-summary classes have no roster participants. 1 roster classes were not present in the activity summary and were included from the roster.",
        );
        expect(result.current.isInfoPanelOpen).toBe(true);
        expect(result.current.shouldShowPlanner).toBe(true);
        expect(storageValues.has(SCOPED_DATASET_KEY)).toBe(false);
        expect(JSON.parse(getStoredItem(SCOPED_DATASET_KEY)!)).toEqual(importResponse.dataset);
    });

    it("sets 'Analyzing...' while the request is in flight", async () => {
        let resolveFetch: (value: Response) => void = () => {};
        fetchMock.mockReturnValue(new Promise<Response>((resolve) => { resolveFetch = resolve; }));
        const { result } = mountLogic();
        let pending: Promise<void> = Promise.resolve();
        act(() => { pending = result.current.handlePlannerImport(summaryFile(), rosterFile(), false); });
        expect(result.current.statusMessage).toBe("Analyzing activity summary and roster...");
        await act(async () => { resolveFetch(jsonResponse(importResponse)); await pending; });
        expect(result.current.statusMessage).toContain("Loaded 3 classes and 2 participants.");
    });

    it("empty-classes response: loads classes with no participants and shows only the activity-only warning", async () => {
        fetchMock.mockImplementation(async () => jsonResponse(emptyClassesResponse));
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        expect(result.current.dataset?.classes.map((c) => c.classKey)).toEqual([CLASS_SPLASH_2]);
        expect(result.current.dataset?.participants).toEqual([]);
        expect(result.current.statusMessage).toBe(
            "Loaded 1 classes and 0 participants. 1 activity-summary classes have no roster participants.",
        );
    });

    it("server rejection: error is the raw body text (trailing newline kept), status cleared, existing dataset untouched", async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse(importResponse));
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        fetchMock.mockResolvedValueOnce(textResponse(BACKEND_BAD_HEADER_BODY, 400));
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));

        expect(result.current.error).toBe(BACKEND_BAD_HEADER_BODY);
        expect(result.current.statusMessage).toBe("");
        expect(result.current.dataset).toEqual(importResponse.dataset);
    });

    it("network failure surfaces the thrown message; a non-Error rejection falls back to the generic text", async () => {
        const { result } = mountLogic();
        fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        expect(result.current.error).toBe("Failed to fetch");
        fetchMock.mockRejectedValueOnce("boom");
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        expect(result.current.error).toBe("Failed to import the session planner CSVs.");
        expect(result.current.dataset).toBeNull();
    });

    it("a 200 response that is not JSON surfaces the JSON parse error message", async () => {
        fetchMock.mockImplementation(async () => textResponse("<html>not json</html>", 200));
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        expect(result.current.error).toMatch(/JSON/);
        expect(result.current.dataset).toBeNull();
        expect(storageValues.has(SCOPED_DATASET_KEY)).toBe(false);
    });

    // characterization: current behaviour, see report
    it("a 200 response with a dataset but no meta sets the dataset first, then fails on meta: error shown, dataset kept", async () => {
        fetchMock.mockImplementation(async () => jsonResponse({ success: true, dataset: importResponse.dataset }));
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        expect(result.current.dataset).toEqual(importResponse.dataset);
        expect(result.current.error).toMatch(/classCount/);
        expect(result.current.statusMessage).toBe("");
    });

    it("replace (mergeWithCurrent=false) discards local call records and planned moves and closes the active call", async () => {
        fetchMock.mockImplementation(async () => jsonResponse(importResponse));
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        await act(async () => result.current.setCallRecord(PARTICIPANT_ONE, { status: "reached", notes: "fake note" }));
        await act(async () => result.current.setClassMove(CLASS_SPLASH_1, { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }));
        expect(result.current.dataset?.callRecords[PARTICIPANT_ONE].status).toBe("reached");
        await act(async () => result.current.startCall(PARTICIPANT_TWO));
        expect(result.current.activeCallRecord).toMatchObject({ participantId: PARTICIPANT_TWO, status: "called" });

        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        expect(result.current.dataset).toEqual(importResponse.dataset);
        expect(result.current.dataset?.callRecords[PARTICIPANT_ONE].notes).toBe("");
        expect(result.current.dataset?.classes.find((c) => c.classKey === CLASS_SPLASH_1)?.plannedMoveType).toBe("");
        expect(result.current.activeCallRecord).toBeNull();
    });

    it("merge (mergeWithCurrent=true) keeps local call records and planned moves, takes the server's new classes, and keeps the active call", async () => {
        fetchMock.mockImplementation(async () => jsonResponse(importResponse));
        const { result } = mountLogic();
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
        await act(async () => result.current.setCallRecord(PARTICIPANT_ONE, { status: "reached", notes: "fake note" }));
        await act(async () => result.current.setClassMove(CLASS_SPLASH_1, { plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" }));
        await act(async () => result.current.startCall(PARTICIPANT_TWO));

        fetchMock.mockImplementation(async () => jsonResponse(emptyClassesResponse));
        await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), true));

        expect(result.current.dataset?.callRecords[PARTICIPANT_ONE]).toMatchObject({ status: "reached", notes: "fake note" });
        const moved = result.current.dataset?.classes.find((c) => c.classKey === CLASS_SPLASH_1);
        expect(moved).toMatchObject({ plannedMoveType: "new_time", plannedMoveTime: "6:00 PM" });
        expect(result.current.dataset?.classes.map((c) => c.classKey).sort()).toEqual([CLASS_SPLASH_1, CLASS_SPLASH_2, CLASS_PRIVATE].sort());
        expect(result.current.dataset?.sourceFileName).toBe("activity.csv, roster.csv");
        expect(result.current.activeCallRecord).toMatchObject({ participantId: PARTICIPANT_TWO, status: "called" });
        expect(result.current.statusMessage).toBe(
            "Loaded 1 classes and 0 participants. 1 activity-summary classes have no roster participants.",
        );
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
        fetchMock.mockImplementation(async () => jsonResponse(importResponse));
        const user = userEvent.setup();
        const { container } = render(<MemoryRouter><SessionPlanning /></MemoryRouter>);
        await chooseFiles(container, user, "both");
        await user.click(screen.getByRole("button", { name: "Load Planner" }));

        expect(await screen.findByText(/Loaded 3 classes and 2 participants\./)).toBeVisible();
        expect(screen.getByText("activity.csv, roster.csv")).toBeVisible();
        expect(screen.getByRole("button", { name: "Replace Planner Data" })).toBeVisible();
        expect(screen.getByRole("button", { name: "Add to Planner" })).toBeVisible();
        expect(screen.queryByText("Upload the matching activity summary and roster CSVs to start planning.")).toBeNull();
    });

    it("import failure shows the raw backend text in the page and keeps the empty-state prompt", async () => {
        fetchMock.mockImplementation(async () => textResponse("Failed to analyze session planner CSVs: the roster CSV is empty", 400));
        const user = userEvent.setup();
        const { container } = render(<MemoryRouter><SessionPlanning /></MemoryRouter>);
        await chooseFiles(container, user, "both");
        await user.click(screen.getByRole("button", { name: "Load Planner" }));
        expect(await screen.findByText("Failed to analyze session planner CSVs: the roster CSV is empty")).toBeVisible();
        await waitFor(() => expect(screen.getByText("Upload the matching activity summary and roster CSVs to start planning.")).toBeVisible());
    });
});

import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rosterFile, summaryFile } from "./__fixtures__/plannerImportFixtures";
import SessionPlanning from "./SessionPlanning.component";
import { useSessionPlanningLogic } from "./SessionPlanning.logic";

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => auth.current }));

const capabilities = { accountId: "user-1", emailConfirmed: true, roles: [], designations: [] };
const fetchMock = vi.fn();

beforeEach(() => {
    auth.current = {
        user: { id: "user-1" },
        profile: { id: "user-1" },
        capabilities,
        workflowCapabilities: { supervisor: true, instructor: false },
    };
    vi.stubGlobal("fetch", fetchMock.mockReset());
    sessionStorage.clear();
});

afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
});

it("explains the shared planner join state for a signed-in deep link", () => {
    render(<MemoryRouter initialEntries={["/?share=missing"]}><SessionPlanning /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: /Session Planning/i })).toBeVisible();
    expect(screen.getByText("Join the shared planner to start collaborating.")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
    ["a guest", { isGuest: true, user: null, profile: null, capabilities: undefined }],
    ["a loading account", { loading: true }],
    ["a missing profile", { profile: null }],
    ["a stale profile", { profile: { id: "other" } }],
    ["missing capabilities", { capabilities: undefined }],
    ["stale capabilities", { capabilities: { ...capabilities, accountId: "other" } }],
    ["an unconfirmed email", { capabilities: { ...capabilities, emailConfirmed: false } }],
    ["incomplete permissions", { capabilities: { ...capabilities, roles: null } }],
])("blocks joining, restoring and creating rooms for %s", async (_, state) => {
    auth.current = { ...auth.current, ...state };
    sessionStorage.setItem("plannerShareParticipant:ROOM", "old-id");
    const { result } = renderHook(useSessionPlanningLogic, {
        wrapper: ({ children }) => <MemoryRouter initialEntries={["/?share=room"]}>{children}</MemoryRouter>,
    });
    expect(result.current.canShare).toBe(false);
    expect(result.current.canManageCallRecords).toBe(false);
    await act(async () => result.current.joinSharedPlanner());
    await act(async () => result.current.leaveSharedPlannerSession());
    await act(async () => result.current.handlePlannerImport(summaryFile(), rosterFile(), false));
    expect(result.current.dataset?.participants).toHaveLength(2);
    const classKey = result.current.dataset!.classes[0].classKey;
    await act(async () => result.current.setClassStatus(classKey, "pending_cancellation"));
    expect(result.current.dataset?.classes[0].planningStatus).toBe("pending_cancellation");
    await act(async () => result.current.startSharing());
    expect(fetchMock).not.toHaveBeenCalled();
});

it("lets guests return to local planning from a shared link without sending either CSV", async () => {
    auth.current = { user: null, profile: null, isGuest: true };
    const user = userEvent.setup();
    const { container } = render(
        <MemoryRouter initialEntries={["/?share=missing"]}><SessionPlanning /></MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: "Join Shared Planner" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open a local planner" }));
    const files = container.querySelectorAll<HTMLInputElement>('input[type="file"][accept=".csv"]');
    await user.upload(files[0], summaryFile());
    await user.upload(files[1], rosterFile());
    await user.click(screen.getByRole("button", { name: "Load Planner" }));
    expect(await screen.findByText(/Loaded 2 classes and 2 participants/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start Sharing" })).toBeNull();
    expect(screen.queryByLabelText(/Callback phone/)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
});

it("hides a room and stops edits when capabilities no longer match the current user", async () => {
    sessionStorage.setItem("plannerShareParticipant:ROOM", "old-id");
    fetchMock.mockResolvedValueOnce(Response.json({
        version: 2,
        dataset: { sessions: [], classes: [], participants: [], callRecords: {}, sourceFileName: "private.csv" },
        participants: [],
        hostParticipantId: "old-id",
    }));
    const { result, rerender } = renderHook(useSessionPlanningLogic, {
        wrapper: ({ children }) => <MemoryRouter initialEntries={["/?share=room"]}>{children}</MemoryRouter>,
    });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.dataset?.sourceFileName).toBe("private.csv");
    auth.current = { ...auth.current, capabilities: { ...capabilities, accountId: "other" } };
    rerender();
    expect(result.current.dataset).toBeNull();
    expect(result.current.shareSession).toBeNull();
    expect(sessionStorage.getItem("plannerShareParticipant:ROOM")).toBeNull();
    await act(async () => result.current.setClassStatus("A", "cancelled"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

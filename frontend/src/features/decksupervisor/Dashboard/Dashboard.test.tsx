import { MemoryRouter, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DayProvider } from "../../../app/providers/DayContext";
import { getCurrentSessionId, saveSessions } from "../../../lib/storage/sessionStorage";
import { getSelectedDay } from "../../../lib/storage/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { customRender, screen } from "../../../test/render";
import DashboardPage from "./Dashboard.component";

const mocks = vi.hoisted(() => ({ useAuth: vi.fn(), requestCsvFile: vi.fn(), fetch: vi.fn() }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: mocks.useAuth }));
vi.mock("../../../app/csv-import/CsvImportFlowContext", () => ({
    useCsvImportFlow: () => ({ requestCsvFile: mocks.requestCsvFile }),
}));

function renderHome() {
    return customRender(
        <MemoryRouter>
            <DayProvider>
                <Routes>
                    <Route path="/" element={<DashboardPage />} />
                    <Route path="/manage-sessions" element={<div>Guest editor</div>} />
                </Routes>
            </DayProvider>
        </MemoryRouter>,
    );
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
    sessionStorage.clear();
    setStorageScope("guest");
    saveSessions([]);
    mocks.useAuth.mockReturnValue({ isGuest: true, user: null, loading: false });
});

afterEach(() => vi.unstubAllGlobals());

it("opens the guest CSV chooser without loading any account resources", async () => {
    const user = userEvent.setup();
    renderHome();
    expect(screen.queryByRole("button", { name: /New Session/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Upload CSV and Choose Session" }));
    expect(mocks.requestCsvFile).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).not.toHaveBeenCalled();
});

it("selects an existing guest session and its day before navigating", async () => {
    saveSessions([{
        id: "guest-1", sessionDay: "Tu", sessionSeason: "Winter", sessionYear: 2026,
        startDate: "2026-01-06", endDate: "2026-03-03", location: "Pool", instructors: [],
    }]);
    const user = userEvent.setup();
    renderHome();
    await user.click(screen.getByRole("button", { name: "Select Existing Session" }));
    await user.click(screen.getByRole("button", { name: /Tuesday.*Winter 2026/ }));
    expect(screen.getByText("Guest editor")).toBeVisible();
    expect(getCurrentSessionId()).toBe("guest-1");
    expect(getSelectedDay()).toBe("Tu");
    expect(mocks.fetch).not.toHaveBeenCalled();
});

it("skips stale storage when the guest route opens during an account switch", async () => {
    setStorageScope("previous-account");
    const read = vi.spyOn(Object.getPrototypeOf(sessionStorage), "getItem");
    const user = userEvent.setup();
    renderHome();
    await user.click(screen.getByRole("button", { name: "Select Existing Session" }));
    expect(screen.getByText("No existing sessions.")).toBeVisible();
    expect(read).not.toHaveBeenCalledWith("cob:previous-account:sessions");
    expect(mocks.fetch).not.toHaveBeenCalled();
    read.mockRestore();
});

it.each([
    { loading: true },
    { capabilities: undefined },
    { profile: { id: "stale" } },
    { capabilities: { accountId: "stale", roles: [], designations: [] } },
    { isGuest: true },
])("blocks signed-in Home until account data agrees (%o)", (state) => {
    mocks.useAuth.mockReturnValue({
        user: { id: "user-1" }, isGuest: false, profile: { id: "user-1" },
        capabilities: { accountId: "user-1", roles: [], designations: [], emailConfirmed: true },
        ...state,
    });
    renderHome();
    expect(screen.getByRole(state.loading ? "status" : "alert")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start New Session" })).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
});

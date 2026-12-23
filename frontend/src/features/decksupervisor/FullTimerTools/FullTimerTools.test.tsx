import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FullTimerTools from "./FullTimerTools.component";
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        user: { id: "supervisor" },
        capabilities: { accountId: "supervisor", emailConfirmed: true },
        workflowCapabilities: { supervisor: true },
    }),
}));
const mocks = vi.hoisted(() => ({ setCurrentTeamId: vi.fn(), clearCurrentTerm: vi.fn(), setCurrentTermKey: vi.fn(), showAppNotice: vi.fn() }));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ teams: [{ id: "team", name: "Aquatics" }], currentTeamId: "", currentTeam: null, loading: false, setCurrentTeamId: mocks.setCurrentTeamId }) }));
vi.mock("../../../app/hooks/useCurrentTerm", async (importOriginal) => ({ ...await importOriginal<object>(), useCurrentTerm: () => ({ currentTermKey: "", setCurrentTermKey: mocks.setCurrentTermKey, clearCurrentTerm: mocks.clearCurrentTerm }) }));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());
it("changes team scope and clears the previous term", async () => { render(<FullTimerTools />); await userEvent.setup().selectOptions(screen.getByLabelText("Team"), "team"); expect(mocks.setCurrentTeamId).toHaveBeenCalledWith("team"); expect(mocks.clearCurrentTerm).toHaveBeenCalled(); });
it("requires a CSV and reports generation failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => { });
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, text: async () => "Offline" });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    const { container } = render(<FullTimerTools />);
    await user.click(screen.getByRole("button", { name: "Generate Workbook" }));
    expect(mocks.showAppNotice).toHaveBeenCalledWith("Please upload the schematic maker CSV file.", "error");
    await user.upload(container.querySelector('input[type="file"]')!, new File(["GroupName,ID,MainFacility,Day,Starts,Ends,Max,RegTotal\nSplash,123,Pool,Mo,09:00,09:30,6,4"], "schematic.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: "Generate Workbook" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/schematic-maker", expect.objectContaining({ method: "POST", body: expect.any(String), headers: { "Content-Type": "application/json" } }));
    expect(mocks.showAppNotice).toHaveBeenCalledWith(expect.stringContaining("Unable to generate"), "error");
});

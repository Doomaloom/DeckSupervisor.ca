import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RostersPage from "./Rosters.component";

const mocks = vi.hoisted(() => ({ locked: false, useLogic: vi.fn() }));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => ({ isLocked: mocks.locked, pendingEditsSummary: { count: 0 } }),
}));
vi.mock("./Rosters.logic", () => ({ useRostersLogic: mocks.useLogic }));
vi.mock("./RosterList/RosterList.component", () => ({ default: () => <div>Private swimmer</div> }));
vi.mock("./RosterFiltersBar/RosterFiltersBar.component", () => ({ default: () => null }));
vi.mock("./HandoffPanel", () => ({ default: () => <div>Private handoff</div> }));

describe("roster lock boundary", () => {
    it("unmounts roster names and review details immediately on lock and starts fresh on unlock", () => {
        mocks.locked = false;
        mocks.useLogic.mockReturnValue({
            view: "partTime", signedIn: true,
            workspace: { isLocked: false, accountId: "account", pendingEditsSummary: { count: 0 } },
            sessionId: "session", selectedDay: "Sa", showHandoffPanel: true,
            enrolmentReviewItems: [{ classId: "class", matchKey: "key", code: "101", reason: "duplicate", candidateNames: ["Private review name"] }],
            rosters: [], filteredRosters: [], instructorOptions: [], levelOptions: [], customRosters: [], handoffClasses: [],
        });
        const { rerender } = render(<MemoryRouter><RostersPage /></MemoryRouter>);
        expect(screen.getByText("Private swimmer")).toBeInTheDocument();
        expect(screen.getByText(/Private review name/)).toBeInTheDocument();
        expect(screen.getByText("Private handoff")).toBeInTheDocument();
        mocks.locked = true;
        rerender(<MemoryRouter><RostersPage /></MemoryRouter>);
        expect(screen.queryByText("Private swimmer")).toBeNull();
        expect(screen.queryByText(/Private review name/)).toBeNull();
        expect(screen.queryByText("Private handoff")).toBeNull();
        expect(screen.getByText("Rosters are currently unavailable.")).toBeVisible();
        expect(screen.queryByRole("button", { name: /unlock/i })).toBeNull();
        mocks.locked = false;
        mocks.useLogic.mockClear();
        rerender(<MemoryRouter><RostersPage /></MemoryRouter>);
        expect(mocks.useLogic).toHaveBeenCalled();
    });
});

import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT handling of the ?share= and ?popout=1 query parameters.
// ?share= is read by usePlannerShareSession (planner page); ?popout=1 is read by usePlannerShareSession
// (isPopout) and by Layout (chrome-less shell). Neither is consumed on read.
import { usePlannerShareSession } from "../../../features/decksupervisor/SessionPlanning/hooks/usePlannerShareSession";
import Layout from "../../layout/Layout";

const mocks = vi.hoisted(() => ({
    fetchPlannerShare: vi.fn(),
    auth: {} as Record<string, unknown>,
}));
vi.mock("../../../lib/serverApi", () => ({
    fetchPlannerShare: mocks.fetchPlannerShare,
    createPlannerShare: vi.fn(),
    joinPlannerShare: vi.fn(),
    leavePlannerShare: vi.fn(),
    closePlannerShare: vi.fn(),
    updatePlannerShareDetails: vi.fn(),
    fetchSchematic: vi.fn(),
}));
vi.mock("../../providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../providers/DayContext", () => ({ useDay: () => ({ selectedDay: "" }) }));
vi.mock("../../csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: vi.fn() }) }));
vi.mock("../../hooks/useCurrentSession", () => ({ useCurrentSession: () => ({ loading: false, session: null }) }));
vi.mock("../../hooks/useCurrentTeam", () => ({ useCurrentTeam: () => ({ currentTeam: null, loading: false }) }));
vi.mock("../../hooks/useCurrentTerm", () => ({ useCurrentTerm: () => ({ currentTerm: null }) }));
vi.mock("../../../lib/api/rosters/customRosters", () => ({ resolveCustomRosters: vi.fn() }));
vi.mock("../../../lib/cache/migrations/legacyInstructorPdfCacheCleanup", () => ({ cleanupLegacyInstructorPdfCache: vi.fn() }));
vi.mock("../../../features/decksupervisor/Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: vi.fn() }));

beforeEach(() => {
    sessionStorage.clear();
    mocks.fetchPlannerShare.mockReset();
    mocks.auth = {
        accountType: "full_time", completeProfile: vi.fn(), isGuest: false, needsProfile: false, profile: null, signOut: vi.fn(), user: { id: "u" },
    };
});
afterEach(() => {
    vi.useRealTimers();
});

const setDataset = vi.fn();
const setError = vi.fn();
const loadLocalDataset = vi.fn(() => null);
function useHarness() {
    const location = useLocation();
    const navigate = useNavigate();
    const share = usePlannerShareSession({ location, navigate, dataset: null, setDataset, setError, loadLocalDataset });
    return { share, location };
}
const renderAt = (url: string) =>
    renderHook(useHarness, { wrapper: ({ children }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter> });

describe("?share= and ?popout= as read by the planner share hook", () => {
    it("reads the share code trimmed and upper-cased", () => {
        expect(renderAt("/session-planning?share=%20ab12c%20").result.current.share.shareCode).toBe("AB12C");
    });
    it("has no share code (and nothing is fetched) when the parameter is absent or empty", () => {
        expect(renderAt("/session-planning").result.current.share.shareCode).toBe("");
        expect(renderAt("/session-planning?share=").result.current.share.shareCode).toBe("");
        expect(mocks.fetchPlannerShare).not.toHaveBeenCalled();
    });
    it("is popout only for the exact value 1", () => {
        expect(renderAt("/session-planning?popout=1").result.current.share.isPopout).toBe(true);
        for (const v of ["0", "true", "", "01"]) {
            expect(renderAt(`/session-planning?popout=${v}`).result.current.share.isPopout).toBe(false);
        }
        expect(renderAt("/session-planning").result.current.share.isPopout).toBe(false);
    });
    it("share and popout are independent: popout does not need a share code and vice versa", () => {
        const a = renderAt("/session-planning?popout=1").result.current.share;
        expect([a.isPopout, a.shareCode]).toEqual([true, ""]);
        const b = renderAt("/session-planning?share=zz").result.current.share;
        expect([b.isPopout, b.shareCode]).toEqual([false, "ZZ"]);
    });
    it("a share code alone does not join: nothing is fetched until a participant id is stored for that code", () => {
        renderAt("/session-planning?share=abc");
        expect(mocks.fetchPlannerShare).not.toHaveBeenCalled();
    });
    it("a stored participant id for the upper-cased code triggers one immediate fetch with that code", async () => {
        sessionStorage.setItem("plannerShareParticipant:ABC", "p-1");
        mocks.fetchPlannerShare.mockReturnValue(new Promise(() => {}));
        renderAt("/session-planning?share=abc");
        await waitFor(() => expect(mocks.fetchPlannerShare).toHaveBeenCalledWith("ABC", "p-1"));
    });
    it("a failed fetch forgets the stored participant but leaves ?share= in the URL (not consumed)", async () => {
        sessionStorage.setItem("plannerShareParticipant:ABC", "p-1");
        mocks.fetchPlannerShare.mockRejectedValue(new Error("gone"));
        const { result } = renderAt("/session-planning?share=abc&popout=1");
        await waitFor(() => expect(setError).toHaveBeenCalledWith("gone"));
        expect(sessionStorage.getItem("plannerShareParticipant:ABC")).toBeNull();
        expect(result.current.location.search).toBe("?share=abc&popout=1");
        expect(result.current.share.shareCode).toBe("ABC");
    });
    it("syncQueryParams replaces (not pushes) the share parameter and preserves popout and the path", () => {
        const { result } = renderAt("/session-planning?popout=1&share=abc");
        act(() => result.current.share.syncQueryParams(""));
        expect(result.current.location.pathname).toBe("/session-planning");
        expect(result.current.location.search).toBe("?popout=1");
        act(() => result.current.share.syncQueryParams("NEW1"));
        expect(result.current.location.search).toBe("?popout=1&share=NEW1");
        expect(result.current.share.shareCode).toBe("NEW1");
    });
    it("syncQueryParams with an empty code on a bare share URL leaves an empty search string", () => {
        const { result } = renderAt("/session-planning?share=abc");
        act(() => result.current.share.syncQueryParams(""));
        expect(result.current.location.search).toBe("");
    });
});

describe("?popout=1 as read by Layout", () => {
    const renderLayout = (url: string) =>
        render(
            <MemoryRouter initialEntries={[url]}>
                <Layout><p>page body</p></Layout>
            </MemoryRouter>,
        );
    it("renders the chrome-less popout shell only for /session-planning?popout=1", () => {
        const { container } = renderLayout("/session-planning?popout=1");
        expect(container.querySelector("#layout-popout-shell")).not.toBeNull();
        expect(container.querySelector("#layout-sidebar")).toBeNull();
        expect(screen.getByText("page body")).toBeVisible();
    });
    it("is the popout shell even with extra parameters, e.g. share", () => {
        const { container } = renderLayout("/session-planning?share=abc&popout=1");
        expect(container.querySelector("#layout-popout-shell")).not.toBeNull();
    });
    it.each(["/session-planning", "/session-planning?popout=0", "/session-planning?popout=true", "/rosters?popout=1", "/?popout=1"])(
        "renders the full shell for %s",
        (url) => {
            const { container } = renderLayout(url);
            expect(container.querySelector("#layout-shell")).not.toBeNull();
            expect(container.querySelector("#layout-popout-shell")).toBeNull();
            expect(container.querySelector("#layout-sidebar")).not.toBeNull();
        },
    );
    // characterization: current behaviour, see report
    it("the popout match is exact on the pathname: a trailing slash drops back to the full shell", () => {
        const { container } = renderLayout("/session-planning/?popout=1");
        expect(container.querySelector("#layout-shell")).not.toBeNull();
    });
});

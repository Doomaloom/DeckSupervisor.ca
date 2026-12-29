import { act, renderHook, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import FullTimerTools from "./FullTimerTools.component";
import { useFullTimerToolsLogic, parseSchematicMakerCsv } from "./FullTimerTools.logic";

const mocks = vi.hoisted(() => ({
    auth: {
        user: { id: "sup-1" },
        capabilities: {
            accountId: "sup-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            staffLinked: true,
        } as AccountCapabilities,
        workflowCapabilities: { instructor: false, supervisor: true },
    },
    currentTeamId: "",
    currentTermKey: "",
    loadTeamSessions: vi.fn(),
    setCurrentTeamId: vi.fn(),
    clearCurrentTerm: vi.fn(),
    setCurrentTermKey: vi.fn(),
    showAppNotice: vi.fn(),
}));

vi.mock("../../../state/api/sessions/sessionsLoader", async importOriginal => ({
    ...await importOriginal<object>(),
    loadTeamSessions: mocks.loadTeamSessions,
}));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => mocks.auth,
}));
vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => ({
        teams: [{ id: "team-1", name: "Aquatics" }],
        currentTeamId: mocks.currentTeamId,
        currentTeam: null,
        loading: false,
        setCurrentTeamId: mocks.setCurrentTeamId,
    }),
}));
vi.mock("../../../app/hooks/useCurrentTerm", async (importOriginal) => ({
    ...await importOriginal<object>(),
    useCurrentTerm: () => ({
        currentTermKey: mocks.currentTermKey,
        setCurrentTermKey: mocks.setCurrentTermKey,
        clearCurrentTerm: mocks.clearCurrentTerm,
    }),
}));
vi.mock("../../../lib/browser/appNotice", () => ({
    showAppNotice: mocks.showAppNotice,
}));

const SAMPLE_CSV = [
    "GroupName,ID,MainFacility,Day,Starts,Ends,Max,Min,RegTotal,PercentFilled,Instructor",
    "Splash 1,91001,Centennial Pool,Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,6,1,4,67%,Coach Secret",
    "Kicks 2,91002,Centennial Pool,Tu,2026-09-15 05:00 PM,2026-12-08 05:45 PM,8,2,6,75%,Coach Other",
].join("\n");

beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentTeamId = "";
    mocks.currentTermKey = "";
    mocks.auth = {
        user: { id: "sup-1" },
        capabilities: {
            accountId: "sup-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: SWIMMING }],
            staffLinked: true,
        },
        workflowCapabilities: { instructor: false, supervisor: true },
    };
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("FullTimerTools term reconciliation", () => {
    const sessions = ["winter", "fall"].map(season => ({ season, year: 2026 }));

    it("preserves a valid second term while loading and after a failed team read", async () => {
        mocks.currentTeamId = "team-1";
        mocks.currentTermKey = "fall-2026";
        let finish!: () => void;
        mocks.loadTeamSessions.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ sessions }); }));
        const { result, rerender } = renderHook(useFullTimerToolsLogic);
        expect(mocks.clearCurrentTerm).not.toHaveBeenCalled();
        await act(async () => finish());
        expect(result.current.selectedTerm?.key).toBe("fall-2026");
        vi.spyOn(console, "error").mockImplementation(() => {});
        mocks.loadTeamSessions.mockRejectedValueOnce(new Error("offline"));
        mocks.currentTeamId = "team-2";
        rerender();
        await waitFor(() => expect(result.current.sessionsLoading).toBe(false));
        expect(mocks.clearCurrentTerm).not.toHaveBeenCalled();
        expect(mocks.setCurrentTermKey).not.toHaveBeenCalled();
    });

    it.each(["success", "failure"])("ignores stale %s and clears only on confirmed empty results", async outcome => {
        mocks.currentTeamId = "team-1";
        let finish!: () => void;
        mocks.loadTeamSessions.mockReturnValueOnce(new Promise((resolve, reject) => {
            finish = () => outcome === "success" ? resolve({ sessions: [] }) : reject(new Error("obsolete"));
        }));
        const { result, rerender } = renderHook(useFullTimerToolsLogic);
        mocks.currentTeamId = "team-2";
        mocks.loadTeamSessions.mockResolvedValueOnce({ sessions });
        rerender();
        await waitFor(() => expect(mocks.setCurrentTermKey).toHaveBeenCalledWith("winter-2026"));
        await act(async () => finish());
        expect(result.current.sessionTermYears).toEqual([2026]);
        expect(mocks.clearCurrentTerm).not.toHaveBeenCalled();
        mocks.currentTeamId = "team-3";
        mocks.loadTeamSessions.mockResolvedValueOnce({ sessions: [] });
        rerender();
        await waitFor(() => expect(mocks.clearCurrentTerm).toHaveBeenCalledOnce());
    });
});

describe("FullTimerTools JSON schematic-maker", () => {
    it("extracts strictly allow-listed fields with zero instructor/PII columns", () => {
        const parsed = parseSchematicMakerCsv(SAMPLE_CSV);
        expect(parsed).toEqual([
            {
                code: "91001",
                label: "Splash 1",
                location: "Centennial Pool",
                start: "2026-09-14 04:00 PM",
                end: "2026-12-07 04:30 PM",
                capacity: 6,
                registered: 4,
            },
            {
                code: "91002",
                label: "Kicks 2",
                location: "Centennial Pool",
                start: "2026-09-15 05:00 PM",
                end: "2026-12-08 05:45 PM",
                capacity: 8,
                registered: 6,
            },
        ]);
        expect(JSON.stringify(parsed)).not.toContain("Coach Secret");
        expect(JSON.stringify(parsed)).not.toContain("Coach Other");
    });

    it("rejects a malformed row without sending it to the server", () => {
        const malformed = SAMPLE_CSV.split("\n")[0] + "\nSwimmer 1,,,,,";
        expect(() => parseSchematicMakerCsv(malformed)).toThrow("Invalid column count in row 2.");
    });

    it("rejects malformed quoting and row widths before any request", async () => {
        const header = "GroupName,ID,MainFacility,Day,Starts,Ends,Instructor";
        const malformed = header + '\nSwimmer 1,SW101,Cedar Pool,Sa,2040-01-01 09:00 AM,"2040-03-31 09:30 AM,PRIVACYNAME';
        expect(() => parseSchematicMakerCsv(malformed)).toThrow("Malformed schematic CSV quoting.");
        expect(() => parseSchematicMakerCsv(header + "\nSwimmer 1,SW101,Cedar Pool,Sa,09:00,09:30")).toThrow("Invalid column count in row 2.");
        expect(() => parseSchematicMakerCsv(header + "\nSwimmer 1,SW101,Cedar Pool,Sa,09:00,09:30,A,extra")).toThrow("Invalid column count in row 2.");
        const valid = header + '\n"Swimmer, ""One""",SW101,Cedar Pool,Sa,09:00,09:30,PRIVATE';
        expect(parseSchematicMakerCsv(valid)[0].label).toBe('Swimmer, "One"');
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        const user = userEvent.setup();
        const { container } = render(<FullTimerTools />);
        await user.upload(container.querySelector('input[type="file"]')!, new File([malformed], "bad.csv", {type:"text/csv"}));
        await user.click(screen.getByRole("button", {name:"Generate Workbook"}));
        await waitFor(() => expect(mocks.showAppNotice).toHaveBeenCalledWith(expect.stringContaining("Unable to generate"), "error"));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects CSVs missing the class code column (ID/code/CourseCode) client-side without calling fetch", async () => {
        const missingIdCsv = [
            "GroupName,MainFacility,Day,Starts,Ends,Max,RegTotal",
            "Splash 1,Centennial Pool,Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,6,4",
        ].join("\n");

        expect(() => parseSchematicMakerCsv(missingIdCsv)).toThrow(
            "Missing required columns: ID",
        );

        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(console, "error").mockImplementation(() => {});

        const user = userEvent.setup();
        const { container } = render(<FullTimerTools />);
        await user.upload(
            container.querySelector('input[type="file"]')!,
            new File([missingIdCsv], "missing-id.csv", { type: "text/csv" }),
        );
        await user.click(screen.getByRole("button", { name: "Generate Workbook" }));

        await waitFor(() =>
            expect(mocks.showAppNotice).toHaveBeenCalledWith(
                expect.stringContaining("Unable to generate"),
                "error",
            ),
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("shows a safe retry notice when the workbook service fails", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("PRIVATE SERVER DETAILS", { status: 500 }));
        vi.stubGlobal("fetch", fetchMock);
        const download = vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:sheet");
        const { result } = renderHook(useFullTimerToolsLogic);
        act(() => result.current.setSelectedFile(new File([SAMPLE_CSV], "classes.csv")));
        await act(() => result.current.handleGenerate());
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(download).not.toHaveBeenCalled();
        expect(mocks.showAppNotice).toHaveBeenCalledWith(
            "Unable to generate the schematic maker output. Please try again.", "error",
        );
        expect(result.current.isGenerating).toBe(false);
    });

    it("posts JSON to /api/schematic-maker (no FormData, no /api/analyzeCSV) for supervisors and programmers", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(new Blob(["xlsx"], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), {
                status: 200,
                headers: {
                    "Content-Disposition": 'attachment; filename="fall-2026.xlsx"',
                },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);
        vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:sheet");
        vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
        vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

        const user = userEvent.setup();
        const { container } = render(<FullTimerTools />);
        await user.upload(
            container.querySelector('input[type="file"]')!,
            new File([SAMPLE_CSV], "classes.csv", { type: "text/csv" }),
        );
        await user.click(screen.getByRole("button", { name: "Generate Workbook" }));

        await waitFor(() =>
            expect(screen.getByText(/fall-2026\.xlsx/)).toBeInTheDocument(),
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/schematic-maker");
        expect(init.method).toBe("POST");
        expect(init.credentials).toBe("include");
        expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
        expect(typeof init.body).toBe("string");
        const sent = JSON.parse(init.body as string);
        expect(sent.classes).toHaveLength(2);
        expect(sent.classes[0]).toEqual({
            code: "91001",
            label: "Splash 1",
            location: "Centennial Pool",
            start: "2026-09-14 04:00 PM",
            end: "2026-12-07 04:30 PM",
            capacity: 6,
            registered: 4,
        });
        expect(JSON.stringify(sent)).not.toContain("Coach Secret");
    });

    it("denies access to plain Instructors when capabilities are defined", () => {
        mocks.auth = {
            user: { id: "inst-1" },
            capabilities: {
                accountId: "inst-1",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: true,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
        };

        render(<FullTimerTools />);
        expect(
            screen.getByText(/Full-Timer Tools are restricted to supervisors and swimming programmers/i),
        ).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Generate Workbook" })).toBeNull();
    });
});

it.each(["replacement", "account change", "unmount"])("cancels a pending workbook on %s", async action => {
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
        new Promise<Response>(resolve => { finish = resolve; }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const download = vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:sheet");
    const { result, rerender, unmount } = renderHook(useFullTimerToolsLogic);
    act(() => result.current.setSelectedFile(new File([SAMPLE_CSV], "original.csv")));
    let pending!: Promise<void>;
    act(() => { pending = result.current.handleGenerate(); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    if (action === "replacement") {
        act(() => result.current.setSelectedFile(new File([SAMPLE_CSV], "other.csv")));
    } else if (action === "account change") {
        mocks.auth.user.id = mocks.auth.capabilities.accountId = "sup-2";
        rerender();
        expect(result.current.selectedFile).toBeNull();
    } else {
        unmount();
    }
    expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => {
        finish(new Response("obsolete"));
        await pending;
    });
    expect(download).not.toHaveBeenCalled();
    expect(mocks.showAppNotice).not.toHaveBeenCalled();
});

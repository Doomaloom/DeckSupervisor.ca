// Characterization tests: pin FullTimerTools multipart boundary (no manual Content-Type) and binary spreadsheet download headers.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FullTimerTools from "./FullTimerTools.component";

const mocks = vi.hoisted(() => ({
    setCurrentTeamId: vi.fn(),
    clearCurrentTerm: vi.fn(),
    setCurrentTermKey: vi.fn(),
    showAppNotice: vi.fn(),
}));

vi.mock("../../../app/hooks/useCurrentTeam", () => ({
    useCurrentTeam: () => ({
        teams: [{ id: "team-1", name: "Aquatics" }],
        currentTeamId: "team-1",
        currentTeam: { id: "team-1", name: "Aquatics" },
        loading: false,
        setCurrentTeamId: mocks.setCurrentTeamId,
    }),
}));
vi.mock("../../../app/hooks/useCurrentTerm", async (importOriginal) => ({
    ...await importOriginal<object>(),
    useCurrentTerm: () => ({
        currentTermKey: "",
        setCurrentTermKey: mocks.setCurrentTermKey,
        clearCurrentTerm: mocks.clearCurrentTerm,
    }),
}));
vi.mock("../../../state/api/sessions/sessionsLoader", () => ({
    isSupersededRead: () => false,
    loadTeamSessions: vi.fn().mockResolvedValue({ sessions: [] }),
}));
vi.mock("../../../state/api/sessions/sessionsScope", () => ({
    useSessionGeneration: () => 0,
    useSessionLoaderScope: () => () => ({ generation: 0, userId: "" }),
}));
vi.mock("../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("FullTimerTools binary spreadsheet download", () => {
    it("POSTs FormData with csv_file and no manual Content-Type header, extracts quoted Content-Disposition filename, downloads blob and revokes object URL", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response("xlsx", {
                status: 200,
                headers: {
                    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "Content-Disposition": 'attachment; filename="fall-2026-schematics.xlsx"',
                },
            }),
        );
        vi.stubGlobal("fetch", fetchMock);

        const createObjectURL = vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:xlsx-1");
        const revokeObjectURL = vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

        const user = userEvent.setup();
        const { container } = render(<FullTimerTools />);
        const file = new File(["code,name\n100,Splash 1"], "master.csv", { type: "text/csv" });
        await user.upload(container.querySelector('input[type="file"]')!, file);
        await user.click(screen.getByRole("button", { name: "Generate Workbook" }));

        await waitFor(() => expect(screen.getByText(/fall-2026-schematics\.xlsx/)).toBeInTheDocument());

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("/api/schematic-maker");
        expect(init.method).toBe("POST");
        expect(init.headers).toBeUndefined();
        const body = init.body as FormData;
        expect(body).toBeInstanceOf(FormData);
        expect(Array.from(body.keys())).toEqual(["csv_file"]);
        expect((body.get("csv_file") as File).name).toBe("master.csv");

        expect(createObjectURL).toHaveBeenCalledTimes(1);
        expect((createObjectURL.mock.calls[0][0] as Blob).size).toBe(4);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        const anchor = clickSpy.mock.instances[0] as HTMLAnchorElement;
        expect(anchor.download).toBe("fall-2026-schematics.xlsx");
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:xlsx-1");
        expect(mocks.showAppNotice).not.toHaveBeenCalled();
    });

    it("falls back to schematic-maker-output.zip when Content-Disposition has no filename", async () => {
        const blob = new Blob(["zip"], { type: "application/zip" });
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(new Response(blob, { status: 200 })),
        );
        vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:zip-1");
        vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

        const user = userEvent.setup();
        const { container } = render(<FullTimerTools />);
        await user.upload(container.querySelector('input[type="file"]')!, new File(["csv"], "master.csv", { type: "text/csv" }));
        await user.click(screen.getByRole("button", { name: "Generate Workbook" }));

        await waitFor(() => expect(screen.getByText(/schematic-maker-output\.zip/)).toBeInTheDocument());
        expect((clickSpy.mock.instances[0] as HTMLAnchorElement).download).toBe("schematic-maker-output.zip");
    });
});

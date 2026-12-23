import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import {
    PrivateWorkspaceProvider,
    usePrivateWorkspace,
} from "../../../app/providers/PrivateWorkspaceContext";
import { setExtractedClassesForSession } from "../../../lib/storage/extractedClassesStorage";
import { saveSessions, setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStudentsForDay } from "../../../lib/storage/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { classes, session, students } from "../../../test/deviceExportFixtures";
import { installLocalStorage } from "../../../test/storage";
import DeviceExportPage from "./DeviceExport.component";
import { clearExportRegistries } from "./services/exportStorage";

const guest = vi.hoisted(() => ({ isGuest: true, user: null, loading: false }));
const download = vi.hoisted(() => vi.fn());
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => guest }));
vi.mock("./services/exportStorage", async (original) => ({
    ...(await original<typeof import("./services/exportStorage")>()),
    downloadJSON: download,
}));

afterEach(() => {
    vi.unstubAllGlobals();
});

it("exports and restores a guest roster in the unlocked local workspace without any HTTP traffic", async () => {
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("confirm", () => true);
    vi.stubGlobal("fetch", vi.fn());
    installLocalStorage();
    window.sessionStorage.clear();
    setStorageScope("guest");
    clearExportRegistries();

    let workspace!: ReturnType<typeof usePrivateWorkspace>;
    function Probe() {
        workspace = usePrivateWorkspace();
        return null;
    }
    const user = userEvent.setup();
    render(
        <MemoryRouter>
            <PrivateWorkspaceProvider accountId={null} isGuest autoUnlock persistence="memory">
                <Probe />
                <DeviceExportPage />
            </PrivateWorkspaceProvider>
        </MemoryRouter>,
    );
    await screen.findByText(/Select a session and load/);
    const loadGuestData = (id: string) => {
        saveSessions([
            {
                id,
                sessionDay: session.session_day,
                sessionSeason: session.session_season!,
                sessionYear: session.session_year,
                startDate: session.start_date!,
                endDate: session.end_date!,
                location: session.location,
                sourceLocations: session.source_locations,
                instructors: [],
            },
        ]);
        setExtractedClassesForSession(id, classes);
        setStudentsForDay(session.session_day, students, id);
        setCurrentSessionId(id);
    };
    act(() => loadGuestData(session.id));
    await screen.findByRole("option", { name: "Alex" });
    await user.selectOptions(screen.getByRole("combobox"), "Alex");
    const exportButton = () => screen.getByRole("button", { name: "Download instructor classes" });
    await user.click(exportButton());
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    const pkg = download.mock.calls[0][0];
    expect(pkg).toMatchObject({ kind: "rec-tablet-classes", schemaVersion: 1, instructor: "Alex" });
    expect(JSON.stringify(pkg)).not.toMatch(/phone|555-|Waiting/);

    const password = "synthetic guest backup";
    fireEvent.change(screen.getByLabelText(/Backup passphrase/), { target: { value: password } });
    await user.click(screen.getByRole("button", { name: "Download ID backup" }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    const backup = download.mock.calls[1][0];
    expect(backup).toMatchObject({ kind: "rec-tablet-encrypted-ids", schemaVersion: 2 });
    expect(JSON.stringify(backup)).not.toContain(pkg.datasetId);

    act(() => {
        clearExportRegistries();
        loadGuestData("reimport");
    });
    await screen.findByRole("option", { name: "Alex" });
    fireEvent.change(screen.getByLabelText(/Backup passphrase/), { target: { value: password } });
    const file = new File([JSON.stringify(backup)], "id-backup.json");
    fireEvent.change(screen.getByLabelText("Restore ID backup"), { target: { files: [file] } });
    await screen.findByText("Export IDs restored for this session.");
    await user.selectOptions(screen.getByRole("combobox"), "Alex");
    await user.click(exportButton());
    await waitFor(() => expect(download).toHaveBeenCalledTimes(3));
    expect(download.mock.calls[2][0]).toEqual(pkg);
    act(() => workspace.lockNow());
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});

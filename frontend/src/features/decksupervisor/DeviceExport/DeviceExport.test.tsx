import { clearExportRegistries } from "./services/exportStorage";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../test/storage";
import DeviceExportPage from "./DeviceExport.component";
import { classes, session, students } from "../../../test/deviceExportFixtures";
import type { ExportCourse } from "./services/exportPackage";
import { buildCourses } from "./services/exportPackage";
import { loadRegistry } from "./services/exportStorage";
import { loadExportCourses } from "./services/loadExportCourses";
const mocks = vi.hoisted(() => ({
    current: vi.fn(),
    download: vi.fn(),
    workspace: {
        workspace: {},
        accountId: null,
        state: "unlocked",
        isGuest: true,
        isLocked: false,
        onClear: () => () => {},
    },
}));
vi.mock("../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: mocks.current }));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ isGuest: true, user: null, loading: false }),
}));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => mocks.workspace,
}));
vi.mock("./services/loadExportCourses", () => ({ loadExportCourses: vi.fn() }));
vi.mock("./services/exportStorage", async (orig) => ({
    ...(await orig<typeof import("./services/exportStorage")>()),
    downloadJSON: mocks.download,
}));

const show = () =>
    render(
        <MemoryRouter>
            <DeviceExportPage />
        </MemoryRouter>,
    );
beforeEach(() => {
    clearExportRegistries();
    vi.stubGlobal("confirm", () => true);
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("fetch", vi.fn());
    installLocalStorage();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setStorageScope("guest");
    setCurrentSessionId(session.id);
    mocks.workspace.isLocked = false;
    mocks.current.mockReturnValue({
        access: { mode: "guest" },
        session,
        sessionId: session.id,
        loading: false,
    });
    mocks.download.mockReset();
    vi.mocked(loadExportCourses)
        .mockReset()
        .mockResolvedValue(buildCourses(session, classes, students));
});

it("downloads only the chosen instructor with edited dates without a review confirmation", async () => {
    const user = userEvent.setup();
    show();
    await user.selectOptions(await screen.findByRole("combobox"), "Alex");
    const download = screen.getByRole("button", {
        name: "Download instructor classes",
    });
    expect(download).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Lesson dates for 004201"), {
        target: { value: "2026-09-04\n2026-09-18" },
    });
    await user.click(download);
    await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1));
    expect(mocks.download.mock.calls[0][0].courses[0].lessonDates).toEqual(["2026-09-04", "2026-09-18"]);
    expect(mocks.download.mock.calls[0][0].courses).toHaveLength(2);
    expect(loadRegistry(session.id)?.dates?.["004201"]).toEqual(["2026-09-04", "2026-09-18"]);
    await user.type(screen.getByLabelText(/Backup passphrase/), "example password");
    await user.click(screen.getByRole("button", { name: "Download ID backup" }));
    await waitFor(() => expect(mocks.download.mock.calls[1]?.[0].kind).toBe("rec-tablet-encrypted-ids"));
    await user.selectOptions(screen.getByRole("combobox"), "Sam");
    expect(download).toBeEnabled();
    expect(screen.queryByRole("button", { name: /create codes/i })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});
it("clears old instructor choices and suppresses old async results when session changes", async () => {
    let finish!: (value: ExportCourse[]) => void;
    vi.mocked(loadExportCourses).mockReturnValueOnce(
        new Promise((resolve) => {
            finish = resolve;
        }),
    );
    const view = show();
    const next = { ...session, id: "other-session", session_day: "Mo" };
    mocks.current.mockReturnValue({
        access: { mode: "guest" },
        session: next,
        sessionId: next.id,
        loading: false,
    });
    setCurrentSessionId(next.id);
    vi.mocked(loadExportCourses).mockResolvedValue([]);
    view.rerender(
        <MemoryRouter>
            <DeviceExportPage />
        </MemoryRouter>,
    );
    finish(buildCourses(session, classes, students));
    await screen.findByText(/No classes are available/);
    expect(screen.queryByRole("option", { name: "Alex" })).not.toBeInTheDocument();
    expect(mocks.download).not.toHaveBeenCalled();
});
it("does not create new guest IDs when the user chooses to restore a backup", async () => {
    vi.stubGlobal("confirm", () => false);
    const user = userEvent.setup();
    show();
    await user.selectOptions(await screen.findByRole("combobox"), "Alex");
    await user.click(screen.getByRole("button", { name: "Download instructor classes" }));
    expect(mocks.download).not.toHaveBeenCalled();
    expect(loadRegistry(session.id)).toBeNull();
});
it("shows a retryable error instead of enabling exports with a failed load", async () => {
    vi.mocked(loadExportCourses).mockRejectedValue(new Error("Unable to load saved assignments"));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load saved assignments");
    expect(screen.getByRole("button", { name: "Download instructor classes" })).toBeDisabled();
    vi.mocked(loadExportCourses).mockResolvedValue(buildCourses(session, classes, students));
    await userEvent.click(screen.getByRole("button", { name: "Refresh loaded data" }));
    await screen.findByRole("option", { name: "Alex" });
});
it("requires a selected session and never uses a stale session record", () => {
    mocks.current.mockReturnValue({
        access: { mode: "guest" },
        session: null,
        sessionId: "",
        loading: false,
    });
    const view = show();
    expect(screen.getByText(/Select a session and load/)).toBeInTheDocument();
    expect(loadExportCourses).not.toHaveBeenCalled();
    mocks.current.mockReturnValue({
        access: { mode: "guest" },
        session,
        sessionId: "new-session",
        loading: false,
    });
    view.rerender(
        <MemoryRouter>
            <DeviceExportPage />
        </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading selected session");
    expect(loadExportCourses).not.toHaveBeenCalled();
});

it("clears guest files and selections immediately if the workspace locks", async () => {
    const page = show();
    await screen.findByRole("option", { name: "Alex" });
    fireEvent.change(screen.getByLabelText(/Backup passphrase/), { target: { value: "guest test phrase" } });
    mocks.workspace.isLocked = true;
    page.rerender(
        <MemoryRouter>
            <DeviceExportPage />
        </MemoryRouter>,
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByLabelText(/Backup passphrase/)).toBeNull();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
});

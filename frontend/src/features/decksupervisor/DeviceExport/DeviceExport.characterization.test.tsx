// Characterization tests: pin DeviceExport backup/restore, enrollment registration before publication, and session-switch cleanup.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { installLocalStorage } from "../../../test/storage";
import { classes, session, students } from "../../../test/deviceExportFixtures";
import DeviceExportPage from "./DeviceExport.component";
import { buildCourses, newRegistry } from "./services/exportPackage";
import { loadRegistry, saveRegistry } from "./services/exportStorage";
import { loadExportCourses } from "./services/loadExportCourses";

const mocks = vi.hoisted(() => ({
    isGuest: false,
    recover: vi.fn(),
    register: vi.fn(),
    assertRegistered: vi.fn(),
    current: vi.fn(),
    download: vi.fn(),
    createShare: vi.fn(),
    heartbeatShare: vi.fn(),
    closeShare: vi.fn(),
}));

vi.mock("../../../app/useCurrentSession", () => ({ useCurrentSession: mocks.current }));
vi.mock("../../../app/AuthContext", () => ({ useAuth: () => ({ isGuest: mocks.isGuest, user: mocks.isGuest ? null : { id: "user-1" } }) }));
vi.mock("./services/loadExportCourses", () => ({ loadExportCourses: vi.fn() }));
vi.mock("./services/exportStorage", async (orig) => ({
    ...await orig<typeof import("./services/exportStorage")>(),
    downloadJSON: mocks.download,
}));
vi.mock("../../../lib/serverApi", async (orig) => ({
    ...await orig<typeof import("../../../lib/serverApi")>(),
    createDeviceShare: mocks.createShare,
    fetchDeviceLessonPlans: vi.fn().mockResolvedValue({ plans: [] }),
    heartbeatDeviceShare: mocks.heartbeatShare,
    closeDeviceShare: mocks.closeShare,
}));
vi.mock("./services/resultRegistry", () => ({
    recoverRegistry: mocks.recover,
    registerResults: mocks.register,
    assertRegisteredRoster: mocks.assertRegistered,
}));

const show = () =>
    render(
        <MemoryRouter>
            <DeviceExportPage />
        </MemoryRouter>,
    );

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setStorageScope("user-1");
    setCurrentSessionId(session.id);
    mocks.isGuest = false;
    mocks.current.mockReturnValue({ session, sessionId: session.id, loading: false });
    mocks.recover.mockReset().mockResolvedValue(newRegistry(session.id));
    mocks.register.mockReset().mockResolvedValue({});
    mocks.assertRegistered.mockReset().mockResolvedValue(undefined);
    mocks.download.mockReset();
    mocks.createShare.mockReset().mockResolvedValue({
        id: "share-1",
        hostToken: "host-token",
        expiresAt: "2026-09-22T12:00:00Z",
        codes: [{ instructor: "Alex", code: "001234" }],
    });
    mocks.heartbeatShare.mockReset().mockResolvedValue({ expiresAt: "2026-09-22T12:01:00Z" });
    mocks.closeShare.mockReset().mockResolvedValue(undefined);
    vi.mocked(loadExportCourses).mockReset().mockResolvedValue(buildCourses(session, classes, students));
});

describe("DeviceExport backup/restore and publication guards", () => {
    it("backup errors when no registry exists; after download, backup exports rec-tablet-ids-<session>.json; restore hydrates registry and dates", async () => {
        const user = userEvent.setup();
        show();
        await screen.findByRole("option", { name: "Alex" });

        await user.click(screen.getByRole("button", { name: "Download ID backup" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Export classes first");
        expect(mocks.download).not.toHaveBeenCalled();

        const seeded = {
            ...newRegistry(session.id),
            dates: { "004201": ["2026-09-04", "2026-09-11"] },
        };
        saveRegistry(seeded);

        await user.click(screen.getByRole("button", { name: "Download ID backup" }));
        expect(mocks.download).toHaveBeenCalledWith(seeded, `rec-tablet-ids-${session.id}.json`);
        expect(screen.getByRole("status")).toHaveTextContent("Downloaded export ID backup");

        // Restore with an updated backup updates stored registry & dates input
        const fp = "a".repeat(64);
        const restoredPayload = {
            ...seeded,
            people: { [fp]: { sourceId: "sw-1", courseId: `session:${session.id}:course:004201`, name: "Harrold" } },
            dates: { "004201": ["2026-09-18"] },
        };
        const file = new File([JSON.stringify(restoredPayload)], "backup.json", { type: "application/json" });
        Object.defineProperty(file, "text", { value: async () => JSON.stringify(restoredPayload) });
        const restoreInput = screen.getByLabelText("Restore ID backup") as HTMLInputElement;
        fireEvent.change(restoreInput, { target: { files: [file] } });

        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Export IDs restored"));
        expect(loadRegistry(session.id)?.people[fp]?.sourceId).toBe("sw-1");
        await user.selectOptions(screen.getByRole("combobox"), "Alex");
        expect(screen.getByLabelText("Lesson dates for 004201")).toHaveValue("2026-09-18");
    });

    it("rejects oversized or wrong-session backup files without modifying local storage", async () => {
        show();
        await screen.findByRole("option", { name: "Alex" });
        const restoreInput = screen.getByLabelText("Restore ID backup") as HTMLInputElement;

        const bigFile = new File(["x"], "big.json", { type: "application/json" });
        Object.defineProperty(bigFile, "size", { value: 10 * 1024 * 1024 + 1 });
        fireEvent.change(restoreInput, { target: { files: [bigFile] } });
        expect(await screen.findByRole("alert")).toHaveTextContent("ID backup is too large.");

        const wrongSession = { ...newRegistry("other-session") };
        const badFile = new File([JSON.stringify(wrongSession)], "wrong.json", { type: "application/json" });
        Object.defineProperty(badFile, "text", { value: async () => JSON.stringify(wrongSession) });
        fireEvent.change(restoreInput, { target: { files: [badFile] } });
        expect(await screen.findByRole("alert")).toHaveTextContent("Choose an export ID backup for this selected session.");
        expect(loadRegistry(session.id)).toBeNull();
    });

    it("enforces assertRegisteredRoster and registerResults before downloadJSON and before createDeviceShare", async () => {
        const user = userEvent.setup();
        show();
        await user.selectOptions(await screen.findByRole("combobox"), "Alex");

        await user.click(screen.getByRole("button", { name: "Download instructor classes" }));
        await waitFor(() => expect(mocks.download).toHaveBeenCalledTimes(1));
        expect(mocks.assertRegistered.mock.invocationCallOrder[0]).toBeLessThan(mocks.register.mock.invocationCallOrder[0]);
        expect(mocks.register.mock.invocationCallOrder[0]).toBeLessThan(mocks.download.mock.invocationCallOrder[0]);

        mocks.assertRegistered.mockRejectedValueOnce(new Error("Review Harrold in Results"));
        await user.click(screen.getByRole("button", { name: "Start Session and Create Codes" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Review Harrold in Results");
        expect(mocks.createShare).not.toHaveBeenCalled();
    });

    it("closes a newly created share immediately if the session changes while createDeviceShare is in flight", async () => {
        let resolveShare!: (val: { id: string; hostToken: string; expiresAt: string; codes: Array<{ instructor: string; code: string }> }) => void;
        mocks.createShare.mockImplementationOnce(
            () => new Promise((resolve) => { resolveShare = resolve; }),
        );
        const user = userEvent.setup();
        const view = show();
        const start = await screen.findByRole("button", { name: "Start Session and Create Codes" });
        await user.click(start);
        await waitFor(() => expect(mocks.createShare).toHaveBeenCalledTimes(1));

        const nextSession = { ...session, id: "other-session" };
        mocks.current.mockReturnValue({ session: nextSession, sessionId: nextSession.id, loading: false });
        setCurrentSessionId(nextSession.id);
        view.rerender(
            <MemoryRouter>
                <DeviceExportPage />
            </MemoryRouter>,
        );

        resolveShare({
            id: "orphaned-share",
            hostToken: "orphan-token",
            expiresAt: "2026-09-22T12:00:00Z",
            codes: [{ instructor: "Alex", code: "111222" }],
        });

        await waitFor(() => expect(mocks.closeShare).toHaveBeenCalledWith("orphaned-share", "orphan-token"));
        expect(screen.queryByText("111222")).not.toBeInTheDocument();
    });
});

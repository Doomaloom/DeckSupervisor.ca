import { clearExportRegistries } from "./services/exportStorage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
        await user.type(screen.getByLabelText(/Backup passphrase/), "example password");

        await user.click(screen.getByRole("button", { name: "Download ID backup" }));
        await waitFor(() =>
            expect(mocks.download).toHaveBeenCalledWith(
                expect.objectContaining({ kind: "rec-tablet-encrypted-ids" }),
                `rec-tablet-ids-${session.id}.json`,
            ),
        );
        expect(screen.getByRole("status")).toHaveTextContent("Downloaded export ID backup");

        // Restore with an updated backup updates stored registry & dates input
        const fp = "a".repeat(64);
        const restoredPayload = {
            ...seeded,
            people: {
                [fp]: { sourceId: "sw-1", courseId: `session:${session.id}:course:004201`, name: "Harrold" },
            },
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

    it("clears the passphrase and ignores backup and restore completions after a lock", async () => {
        const page = show();
        await screen.findByRole("option", { name: "Alex" });
        const original = newRegistry(session.id);
        saveRegistry(original);
        const password = screen.getByLabelText(/Backup passphrase/);
        fireEvent.change(password, { target: { value: "a long test passphrase" } });
        const backup = await import("./services/registryBackup");
        const encrypt = vi.spyOn(backup, "encryptRegistry");
        fireEvent.click(screen.getByRole("button", { name: "Download ID backup" }));
        await waitFor(() => expect(encrypt).toHaveBeenCalled());
        act(clearExportRegistries);
        await act(async () => {
            await encrypt.mock.results[0].value;
        });
        encrypt.mockRestore();
        expect(password).toHaveValue("");
        expect(mocks.download).not.toHaveBeenCalled();
        expect(screen.queryByRole("option", { name: "Alex" })).toBeNull();

        page.unmount();
        show();
        await screen.findByRole("option", { name: "Alex" });
        let resolve!: (text: string) => void;
        const pending = new Promise<string>((done) => {
            resolve = done;
        });
        const file = { size: 100, text: () => pending };
        fireEvent.change(screen.getByLabelText("Restore ID backup"), { target: { files: [file] } });
        act(clearExportRegistries);
        await act(async () => {
            resolve(JSON.stringify(original));
            await pending;
        });
        expect(loadRegistry(session.id)).toBeNull();
    });

    it("rejects oversized or wrong-session backup files without modifying local storage", async () => {
        show();
        await screen.findByRole("option", { name: "Alex" });
        const restoreInput = screen.getByLabelText("Restore ID backup") as HTMLInputElement;

        const bigFile = new File(["x"], "big.json", { type: "application/json" });
        Object.defineProperty(bigFile, "size", { value: 15 * 1024 * 1024 });
        fireEvent.change(restoreInput, { target: { files: [bigFile] } });
        expect(await screen.findByRole("alert")).toHaveTextContent("ID backup is too large.");

        const wrongSession = { ...newRegistry("other-session") };
        const badFile = new File([JSON.stringify(wrongSession)], "wrong.json", { type: "application/json" });
        Object.defineProperty(badFile, "text", { value: async () => JSON.stringify(wrongSession) });
        fireEvent.change(restoreInput, { target: { files: [badFile] } });
        expect(await screen.findByRole("alert")).toHaveTextContent(
            "The backup does not match this guest session.",
        );
        expect(loadRegistry(session.id)).toBeNull();
    });

    it("rejects an account backup even if the current guest session has the same ID", async () => {
        show();
        await screen.findByRole("option", { name: "Alex" });
        const account = { ...newRegistry(session.id), accountBackup: true };
        const file = { size: 100, text: async () => JSON.stringify(account) };
        fireEvent.change(screen.getByLabelText("Restore ID backup"), { target: { files: [file] } });
        expect(await screen.findByRole("alert")).toHaveTextContent("guest ID backup");
        expect(loadRegistry(session.id)).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });
});

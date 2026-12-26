import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "../../../app/providers/PrivateWorkspaceContext";
import { handoffsApi, sessionsApi } from "../../../lib/serverApi";
import { MemoryKeyProvider } from "../../../platform/private-workspace";
import { ControlledClock } from "../../../platform/private-workspace/testing/controlledClock";
import { FakeIndexedDbBackend } from "../../../platform/private-workspace/testing/fakeIndexedDb";
import HandoffPanel, {
    decryptHandoffPayload,
    encryptHandoffPayload,
} from "./HandoffPanel";
import { handoffClassesToStudents, loadRostersFromWorkspace } from "./rosterSync";

vi.mock("../../../lib/serverApi", () => ({
    fetchAccountData: vi.fn(),
    sessionsApi: {
        lookupLinkAccount: vi.fn(),
    },
    workspaceKeysApi: {
        issue: vi.fn(),
        release: vi.fn(),
        revoke: vi.fn(),
    },
    handoffsApi: {
        prepare: vi.fn(),
        storeContent: vi.fn(),
        claim: vi.fn(),
        readContent: vi.fn(),
        cancel: vi.fn(),
        status: vi.fn(),
    },
}));

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000a1";
const ACCOUNT_B = "00000000-0000-4000-8000-0000000000b2";
const SESSION_ID = "00000000-0000-4000-8000-000000001001";
const CLASS_ID = "00000000-0000-4000-8000-000000003001";
const HANDOFF_ID = "00000000-0000-4000-8000-000000004001";

function randomKeyBase64() {
    const buf = new ArrayBuffer(32);
    const bytes = new Uint8Array(buf);
    webcrypto.getRandomValues(bytes);
    let raw = "";
    for (const b of bytes) raw += String.fromCharCode(b);
    return btoa(raw);
}

describe("HandoffPanel", () => {
    let clock: ControlledClock;
    let idb: FakeIndexedDbBackend;

    beforeEach(() => {
        clock = new ControlledClock(1_760_000_000_000);
        idb = new FakeIndexedDbBackend();
        vi.clearAllMocks();
        if (!globalThis.crypto?.subtle) {
            vi.stubGlobal("crypto", webcrypto);
        }
    });

    it("encrypts and decrypts handoff payload symmetrically with AES-256-GCM", async () => {
        const key = randomKeyBase64();
        const payload = {
            version: 1 as const,
            session_id: SESSION_ID,
            classes: [
                {
                    class_id: CLASS_ID,
                    code: "101",
                    level: "Swimmer 1",
                    students: [{ enrolment_id: "e1", name: "Alice Smith", level: "Swimmer 1" }],
                },
            ],
        };
        const ciphertext = await encryptHandoffPayload(key, HANDOFF_ID, payload);
        expect(ciphertext).not.toContain("Alice Smith");
        const opened = await decryptHandoffPayload(key, HANDOFF_ID, ciphertext);
        expect(opened).toEqual(payload);
    });

    it("prepares an encrypted handoff, displays one-time ref & countdown, supports cancel, and clears ref on lock", async () => {
        const user = userEvent.setup();
        const contentKey = randomKeyBase64();
        const refHex = "a".repeat(64);
        const memKeys = new MemoryKeyProvider(
            () => clock.wallNow(),
            (bytes) => webcrypto.getRandomValues(bytes),
        );

        vi.mocked(sessionsApi.lookupLinkAccount).mockResolvedValue({
            account: { id: ACCOUNT_B, display_name: "Substitute Pat" },
        });
        vi.mocked(handoffsApi.prepare).mockResolvedValue({
            handoff_id: HANDOFF_ID,
            ref: refHex,
            content_key: contentKey,
            expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
        });
        vi.mocked(handoffsApi.storeContent).mockResolvedValue(undefined);
        vi.mocked(handoffsApi.cancel).mockResolvedValue(undefined);

        let lockTrigger!: () => void;
        function Controls() {
            const ws = usePrivateWorkspace();
            lockTrigger = () => ws.lockNow("manual");
            return null;
        }

        render(
            <PrivateWorkspaceProvider
                accountId={ACCOUNT_A}
                isGuest={false}
                keyProvider={memKeys}
                autoUnlock={true}
                env={{
                    clock,
                    crypto: webcrypto as unknown as Crypto,
                    indexedDB: idb.factory(),
                    createChannel: null,
                    locks: null,
                }}
            >
                <Controls />
                <HandoffPanel
                    sessionId={SESSION_ID}
                    classes={[
                        {
                            class_id: CLASS_ID,
                            code: "101",
                            level: "Private Lesson",
                            students: [
                                { enrolment_id: "e1", name: "Secret Swimmer", level: "Splash 2A", phone: "private contact", medical: "private medical" },
                                { enrolment_id: "e2", name: "Sibling", level: "Splash 1", manual: true, booking_id: "e1", phone: "private" },
                                { name: "Waitlisted", level: "Swimmer 1", waitlist: true },
                            ] as unknown as import("./HandoffPanel").HandoffRosterClass["students"],
                        },
                    ]}
                />
            </PrivateWorkspaceProvider>,
        );

        await waitFor(() =>
            expect(screen.getByRole("button", { name: "Prepare Handoff" })).not.toBeDisabled()
        );

        await user.type(screen.getByLabelText("Recipient Email"), "pat@example.com");
        await user.click(screen.getByRole("button", { name: "Lookup" }));
        expect(await screen.findByText(/Substitute Pat/)).toBeVisible();
        await user.type(screen.getByLabelText("Recipient Account ID"), "x");
        expect(screen.queryByText(/Substitute Pat/)).toBeNull();
        await user.click(screen.getByRole("button", { name: "Lookup" }));
        expect(await screen.findByText(/Substitute Pat/)).toBeVisible();
        await user.type(screen.getByLabelText("Recipient Email"), "x");
        expect(screen.getByLabelText("Recipient Account ID")).toHaveValue("");
        expect(screen.queryByText(/Substitute Pat/)).toBeNull();
        await user.click(screen.getByRole("button", { name: "Lookup" }));
        expect(await screen.findByText(/Substitute Pat/)).toBeVisible();

        await user.click(screen.getByRole("checkbox"));
        expect(screen.getByLabelText("Handoff preview")).toHaveTextContent("Secret Swimmer");
        expect(screen.getByLabelText("Handoff preview")).not.toHaveTextContent("Waitlisted");
        await user.click(screen.getByRole("button", { name: "Prepare Handoff" }));

        expect(await screen.findByTestId("handoff-ref-code")).toHaveTextContent(refHex);
        expect(screen.getByTestId("handoff-countdown")).toHaveTextContent(/Expires in \d{2}:\d{2}/);

        // Uploaded ciphertext must NOT contain plaintext swimmer name
        const uploadedCiphertext = vi.mocked(handoffsApi.storeContent).mock.calls[0][1];
        expect(uploadedCiphertext).not.toContain("Secret Swimmer");
        const decrypted = await decryptHandoffPayload(contentKey, HANDOFF_ID, uploadedCiphertext);
        expect(decrypted.classes[0].students).toEqual([
            { enrolment_id: "e1", name: "Secret Swimmer", level: "Splash 2A" },
            { enrolment_id: "e2", name: "Sibling", level: "Splash 1", manual: true, booking_id: "e1" },
        ]);
        expect(handoffClassesToStudents(decrypted.classes)).toMatchObject([
            { id: "e1", service_name: "Private Lesson", level: "Splash 2A" },
            { id: "e2", service_name: "Private Lesson", level: "Splash 1", manual: true, booking_id: "e1" },
        ]);

        // Lock clears the displayed one-time ref immediately
        act(() => {
            lockTrigger();
        });
        expect(screen.queryByTestId("handoff-ref-code")).toBeNull();
    });

    it("clears a ready reference and recipient when the session changes", async () => {
        const user = userEvent.setup();
        const memKeys = new MemoryKeyProvider(() => clock.wallNow(), (bytes) => webcrypto.getRandomValues(bytes));
        vi.mocked(sessionsApi.lookupLinkAccount).mockResolvedValue({ account: { id: ACCOUNT_B, display_name: "Recipient" } });
        vi.mocked(handoffsApi.prepare).mockResolvedValue({ handoff_id: HANDOFF_ID, ref: "a".repeat(64), content_key: randomKeyBase64(), expires_at: new Date(Date.now() + 60000).toISOString() });
        vi.mocked(handoffsApi.storeContent).mockResolvedValue(undefined);
        const roster = [{ class_id: CLASS_ID, code: "101", level: "Swimmer 1", students: [{ name: "Private", level: "Swimmer 1" }] }];
        const wrapper = ({ children }: { children: React.ReactNode }) => <PrivateWorkspaceProvider accountId={ACCOUNT_A} isGuest={false} keyProvider={memKeys} autoUnlock env={{ clock, crypto: webcrypto as unknown as Crypto, indexedDB: idb.factory(), createChannel: null, locks: null }}>{children}</PrivateWorkspaceProvider>;
        const { rerender } = render(<HandoffPanel sessionId={SESSION_ID} classes={roster} />, { wrapper });
        await waitFor(() => expect(screen.getByRole("button", { name: "Lookup" })).toBeDisabled());
        await user.type(screen.getByLabelText("Recipient Email"), "pat@example.com");
        await user.click(screen.getByRole("button", { name: "Lookup" }));
        await screen.findByText(/Recipient:/);
        await user.click(screen.getByRole("checkbox"));
        await user.click(screen.getByRole("button", { name: "Prepare Handoff" }));
        await screen.findByTestId("handoff-ref-code");
        rerender(<HandoffPanel sessionId="00000000-0000-4000-8000-000000001002" classes={[]} />);
        await waitFor(() => expect(screen.queryByTestId("handoff-ref-code")).toBeNull());
        expect(screen.getByLabelText("Recipient Account ID")).toHaveValue("");
        expect(screen.getByLabelText("Recipient Email")).toHaveValue("");
    });

    it("ignores a recipient lookup returned after lock", async () => {
        const user = userEvent.setup();
        const memKeys = new MemoryKeyProvider(() => clock.wallNow(), (bytes) => webcrypto.getRandomValues(bytes));
        let finish!: (value: Awaited<ReturnType<typeof sessionsApi.lookupLinkAccount>>) => void;
        vi.mocked(sessionsApi.lookupLinkAccount).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
        let wsCtx!: ReturnType<typeof usePrivateWorkspace>;
        function Capture() { wsCtx = usePrivateWorkspace(); return null; }
        render(<PrivateWorkspaceProvider accountId={ACCOUNT_A} isGuest={false} keyProvider={memKeys} autoUnlock env={{ clock, crypto: webcrypto as unknown as Crypto, indexedDB: idb.factory(), createChannel: null, locks: null }}>
            <Capture /><HandoffPanel sessionId={SESSION_ID} classes={[]} />
        </PrivateWorkspaceProvider>);
        await waitFor(() => expect(screen.getByLabelText("Recipient Email")).not.toBeDisabled());
        await user.type(screen.getByLabelText("Recipient Email"), "pat@example.com");
        await user.click(screen.getByRole("button", { name: "Lookup" }));
        act(() => wsCtx.lockNow());
        await act(async () => { finish({ account: { id: ACCOUNT_B, display_name: "Late Recipient" } }); });
        expect(screen.queryByText(/Late Recipient/)).toBeNull();
        expect(screen.getByLabelText("Recipient Account ID")).toHaveValue("");
    });

    it("does not upload or display a preparation returned after lock", async () => {
        const user = userEvent.setup();
        const memKeys = new MemoryKeyProvider(() => clock.wallNow(), (bytes) => webcrypto.getRandomValues(bytes));
        let finish!: (value: Awaited<ReturnType<typeof handoffsApi.prepare>>) => void;
        vi.mocked(handoffsApi.prepare).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
        let wsCtx!: ReturnType<typeof usePrivateWorkspace>;
        function Capture() { wsCtx = usePrivateWorkspace(); return null; }
        render(<PrivateWorkspaceProvider accountId={ACCOUNT_A} isGuest={false} keyProvider={memKeys} autoUnlock env={{ clock, crypto: webcrypto as unknown as Crypto, indexedDB: idb.factory(), createChannel: null, locks: null }}>
            <Capture /><HandoffPanel sessionId={SESSION_ID} classes={[{ class_id: CLASS_ID, code: "101", level: "Swimmer 1", students: [{ name: "Private", level: "Swimmer 1" }] }]} />
        </PrivateWorkspaceProvider>);
        await waitFor(() => expect(screen.getByLabelText("Recipient Account ID")).not.toBeDisabled());
        await user.type(screen.getByLabelText("Recipient Account ID"), ACCOUNT_B);
        await user.click(screen.getByRole("checkbox"));
        await user.click(screen.getByRole("button", { name: "Prepare Handoff" }));
        await waitFor(() => expect(handoffsApi.prepare).toHaveBeenCalled());
        act(() => wsCtx.lockNow());
        await act(async () => { finish({ handoff_id: HANDOFF_ID, ref: "a".repeat(64), content_key: randomKeyBase64(), expires_at: new Date(Date.now() + 60000).toISOString() }); });
        expect(handoffsApi.storeContent).not.toHaveBeenCalled();
        expect(screen.queryByTestId("handoff-ref-code")).toBeNull();
    });

    it("claims a handoff ref, decrypts roster in-browser, and loads into PrivateWorkspace", async () => {
        const user = userEvent.setup();
        const contentKey = randomKeyBase64();
        const refHex = "b".repeat(64);
        const onClaimed = vi.fn();
        const memKeys = new MemoryKeyProvider(
            () => clock.wallNow(),
            (bytes) => webcrypto.getRandomValues(bytes),
        );

        const sealed = await encryptHandoffPayload(contentKey, HANDOFF_ID, {
            version: 1,
            session_id: SESSION_ID,
            classes: [
                {
                    class_id: CLASS_ID,
                    code: "102",
                    level: "Swimmer 2",
                    students: [{ enrolment_id: "enr-2", name: "Claimed Swimmer", level: "Swimmer 2" }],
                },
            ],
        });

        vi.mocked(handoffsApi.claim).mockResolvedValue({
            handoff_id: HANDOFF_ID,
            content_key: contentKey,
            expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        });
        vi.mocked(handoffsApi.readContent).mockResolvedValue({ ciphertext: sealed });

        render(
            <PrivateWorkspaceProvider
                accountId={ACCOUNT_B}
                isGuest={false}
                keyProvider={memKeys}
                autoUnlock={true}
                env={{
                    clock,
                    crypto: webcrypto as unknown as Crypto,
                    indexedDB: idb.factory(),
                    createChannel: null,
                    locks: null,
                }}
            >
                <HandoffPanel sessionId={SESSION_ID} classes={[]} onClaimedRoster={onClaimed} />
            </PrivateWorkspaceProvider>,
        );

        await waitFor(() =>
            expect(screen.getByLabelText("Handoff Reference Code")).not.toBeDisabled()
        );

        await user.type(screen.getByLabelText("Handoff Reference Code"), refHex);
        await user.click(screen.getByRole("button", { name: "Claim Handoff" }));

        expect(await screen.findByText(/Claimed encrypted handoff for 1 class/)).toBeVisible();
        expect(onClaimed).toHaveBeenCalledWith(
            expect.objectContaining({
                session_id: SESSION_ID,
                classes: [
                    expect.objectContaining({
                        class_id: CLASS_ID,
                        students: [expect.objectContaining({ name: "Claimed Swimmer" })],
                    }),
                ],
            }),
        );
        expect(screen.getByLabelText("Handoff Reference Code")).toHaveValue("");
    });

    it.each(["lock", "remove", "reorder", "reassigned", "wrong session", "wrong class"])("checks claim scope during delayed content delivery on %s", async (change) => {
        const user = userEvent.setup();
        const key = randomKeyBase64();
        const ciphertext = await encryptHandoffPayload(key, HANDOFF_ID, {
            version: 1, session_id: change === "wrong session" ? "other" : SESSION_ID,
            classes: [{ class_id: change === "wrong class" ? "outside" : CLASS_ID, code: "102", level: "Swimmer 2", students: [{ name: "Private", level: "Swimmer 2" }] }],
        });
        vi.mocked(handoffsApi.claim).mockResolvedValue({ handoff_id: HANDOFF_ID, content_key: key, expires_at: new Date(Date.now() + 60000).toISOString() });
        let deliver!: (value: { ciphertext: string }) => void;
        vi.mocked(handoffsApi.readContent).mockImplementation(() => new Promise((resolve) => { deliver = resolve; }));
        let wsCtx!: ReturnType<typeof usePrivateWorkspace>;
        function Capture() { wsCtx = usePrivateWorkspace(); return null; }
        const memKeys = new MemoryKeyProvider(() => clock.wallNow(), (bytes) => webcrypto.getRandomValues(bytes));
        const onClaimed = vi.fn();
        const env = { clock, crypto: webcrypto as unknown as Crypto, indexedDB: idb.factory(), createChannel: null, locks: null };
        const panel = (ids: string[]) => <PrivateWorkspaceProvider accountId={ACCOUNT_B} isGuest={false} keyProvider={memKeys} autoUnlock env={env}>
            <Capture />
            {change === "lock"
                ? <HandoffPanel sessionId={SESSION_ID} classes={[]} onClaimedRoster={onClaimed} />
                : <HandoffPanel sessionId={SESSION_ID} claimOnly allowedClassIds={ids}
                    refreshAllowedClassIds={async () => change === "reassigned" ? ["other"] : ids}
                    onClaimedRoster={onClaimed} />}
        </PrivateWorkspaceProvider>;
        const { rerender } = render(panel([CLASS_ID, "other"]));
        await waitFor(() => expect(screen.getByLabelText("Handoff Reference Code")).not.toBeDisabled());
        await user.type(screen.getByLabelText("Handoff Reference Code"), "c".repeat(64));
        await user.click(screen.getByRole("button", { name: "Claim Handoff" }));
        await waitFor(() => expect(handoffsApi.readContent).toHaveBeenCalled());
        if (change === "lock") {
            act(() => wsCtx.lockNow());
            await act(async () => { await wsCtx.unlock(); });
        } else {
            rerender(panel(change === "remove" ? ["other"] : ["other", CLASS_ID, CLASS_ID]));
        }
        await act(async () => { deliver({ ciphertext }); });
        if (change === "reorder") {
            await waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1));
            expect(await wsCtx.listRosterHandles()).toHaveLength(1);
            return;
        }
        if (change === "reassigned" || change.startsWith("wrong")) {
            await screen.findByText(/could not be saved/);
        }
        expect(screen.getByLabelText("Handoff Reference Code")).toHaveValue("");
        expect(onClaimed).not.toHaveBeenCalled();
        expect(await wsCtx.listRosterHandles()).toEqual([]);
        expect(screen.queryByText(/Claimed encrypted handoff/)).toBeNull();
    });

    it("persists claimed handoff rosters in PrivateWorkspace students shape across lock/unlock", async () => {
        const user = userEvent.setup();
        const contentKey = randomKeyBase64();
        const refHex = "c".repeat(64);
        const memKeys = new MemoryKeyProvider(
            () => clock.wallNow(),
            (bytes) => webcrypto.getRandomValues(bytes),
        );

        const sealed = await encryptHandoffPayload(contentKey, HANDOFF_ID, {
            version: 1,
            session_id: SESSION_ID,
            classes: [
                {
                    class_id: CLASS_ID,
                    code: "102",
                    level: "Swimmer 2",
                    time: "10:00-10:30",
                    day: "Sa",
                    students: [{ enrolment_id: "enr-2", name: "Reloaded Swimmer", level: "Swimmer 2" }],
                },
            ],
        });

        vi.mocked(handoffsApi.claim).mockResolvedValue({
            handoff_id: HANDOFF_ID,
            content_key: contentKey,
            expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        });
        vi.mocked(handoffsApi.readContent).mockResolvedValue({ ciphertext: sealed });

        let wsCtx!: ReturnType<typeof usePrivateWorkspace>;
        function CaptureWs() {
            wsCtx = usePrivateWorkspace();
            return null;
        }

        render(
            <PrivateWorkspaceProvider
                accountId={ACCOUNT_B}
                isGuest={false}
                keyProvider={memKeys}
                autoUnlock={true}
                env={{
                    clock,
                    crypto: webcrypto as unknown as Crypto,
                    indexedDB: idb.factory(),
                    createChannel: null,
                    locks: null,
                }}
            >
                <CaptureWs />
                <HandoffPanel sessionId={SESSION_ID} classes={[]} defaultDay="Mo" />
            </PrivateWorkspaceProvider>,
        );

        await waitFor(() =>
            expect(screen.getByLabelText("Handoff Reference Code")).not.toBeDisabled()
        );

        await user.type(screen.getByLabelText("Handoff Reference Code"), refHex);
        await user.click(screen.getByRole("button", { name: "Claim Handoff" }));
        expect(await screen.findByText(/Claimed encrypted handoff for 1 class/)).toBeVisible();

        // Simulate lock + unlock (reload re-read)
        act(() => wsCtx.lockNow("manual"));
        await act(async () => {
            await wsCtx.unlock();
        });

        const reloaded = await loadRostersFromWorkspace({
            sessionId: SESSION_ID,
            workspace: wsCtx,
        });
        expect(reloaded?.students).toHaveLength(1);
        expect(reloaded?.students[0]).toMatchObject({
            name: "Reloaded Swimmer",
            class_id: CLASS_ID,
            enrolment_id: "enr-2",
            day: "Sa",
        });
    });
});

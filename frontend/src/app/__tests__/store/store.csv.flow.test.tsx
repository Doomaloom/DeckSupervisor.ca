import { useState, useSyncExternalStore } from "react";
import { webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { CsvImportFlowProvider, useCsvImportFlow } from "../../csv-import/CsvImportFlowContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import DeviceExportPage from "../../../features/decksupervisor/DeviceExport/DeviceExport.component";
import { useCustomRosters } from "../../../features/decksupervisor/Rosters/hooks/useCustomRosters";
import { usePrintUpdatesModalLogic } from "../../../features/decksupervisor/Print/PrintUpdatesModal/PrintUpdatesModal.logic";
import {
    getCurrentSessionId,
    onCurrentSessionChanged,
    setCurrentSessionId,
} from "../../../lib/storage/sessionStorage";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "../../providers/PrivateWorkspaceContext";
import { MemoryKeyProvider } from "../../../platform/private-workspace";
import { loadRostersFromWorkspace, type PrivateStudent } from "../../../shared/rosters/privateRoster";
import { refreshSession } from "../../../lib/auth/authClient";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { createAccountBackend, PASSWORD, type Account } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, findMarkers, MARKERS } from "../../../test/storeRecorder";
import { installLocalStorage } from "../../../test/storage";

const ACCOUNT_A: Account = {
    id: "00000000-0000-4000-8000-00000000aaa1",
    email: "alpha.supervisor@example.invalid",
    first: "Alpha",
    last: "Supervisor",
    sessionId: "00000000-0000-4000-8000-0000000000a1",
    location: "Alpha Pool",
    teamId: "00000000-0000-4000-8000-000000001001",
    teamName: "Alpha Team",
};

const ACCOUNT_B: Account = {
    id: "00000000-0000-4000-8000-00000000bbb1",
    email: "beta.supervisor@example.invalid",
    first: "Beta",
    last: "Supervisor",
    sessionId: "00000000-0000-4000-8000-0000000000b1",
    location: "Beta Pool",
    teamId: "00000000-0000-4000-8000-000000002002",
    teamName: "Beta Team",
};

const FILE_MARKER = "ZZMARKER-secret-roster.csv";

const CLASS_ID = "00000000-0000-4000-8000-000000003001";
const INSTRUCTOR_ID = "00000000-0000-4000-8000-000000004001";
const ENROLMENT_ID = "00000000-0000-4000-8000-000000005001";
const SESSION = ACCOUNT_A.sessionId;
const OPTIONS = `POST /api/sessions/import-options?target=${SESSION}`;
const ENROLMENTS = `POST /api/sessions/${SESSION}/enrolments`;
const PRINT = `GET /api/sessions/${SESSION}/print-updates`;
const GROUPS = (owner: Account) => `GET /api/sessions/${owner.sessionId}/custom-rosters`;
const BETA_NAME = "Beta Swimmer";

function detail(owner: Account, mode: "responsible" | "linked" = "responsible") {
    return {
        access: { mode },
        session: {
            id: owner.sessionId,
            centre_id: owner.teamId,
            centre_name: owner.location,
            weekday: 1,
            season: "fall",
            year: 2026,
            start_date: "2026-09-07",
            end_date: "2026-10-26",
            start_time: "09:00",
            end_time: "09:30",
            revision: 3,
        },
        classes: [
            {
                id: CLASS_ID,
                code: "1001",
                level: "Swimmer 1",
                start_time: "09:00",
                end_time: "09:30",
                session_instructor_id: INSTRUCTOR_ID,
                active: true,
            },
        ],
        instructors: [{ id: INSTRUCTOR_ID, active: true, display_name: `Coach ${owner.first}` }],
        pools: [],
    };
}

function importOptions() {
    const target = detail(ACCOUNT_A);
    return jsonResponse({
        target,
        sessions: [{ ...target.session, classes: target.classes, access: target.access.mode }],
        centres: [{ id: ACCOUNT_A.teamId, name: ACCOUNT_A.location }],
    });
}

// Both accounts have a local entry for the same IDs. The session group carries
// only references, so a late response could otherwise pick up the wrong name.
function student(owner: Account): PrivateStudent {
    return {
        id: "s1",
        name: owner.id === ACCOUNT_A.id ? MARKERS.name : BETA_NAME,
        day: "Mo",
        code: "1001",
        class_id: CLASS_ID,
        enrolment_id: ENROLMENT_ID,
        service_name: "Swimmer 1",
        time: "09:00-09:30",
        location: owner.location,
        schedule: "Mo",
        phone: MARKERS.phone,
        instructor: `Coach ${owner.first}`,
        level: "Swimmer 1",
        waitlist: false,
    };
}
function group(owner: Account, label: string) {
    return jsonResponse({
        groups: [
            {
                id: `group-${owner.first}`,
                session_id: owner.sessionId,
                weekday: 1,
                label,
                session_instructor_id: INSTRUCTOR_ID,
                class_ids: [CLASS_ID],
                enrolment_ids: [ENROLMENT_ID],
                revision: 1,
                created_at: "2026-10-01T00:00:00Z",
            },
        ],
    });
}

let backend: ReturnType<typeof createAccountBackend>;
let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;
let auth: ReturnType<typeof useAuth>;
let workspace: ReturnType<typeof usePrivateWorkspace>;
let keys: MemoryKeyProvider;

function Capture() {
    auth = useAuth();
    workspace = usePrivateWorkspace();
    return null;
}

function CustomRostersProbe({ sessionId }: { sessionId: string }) {
    const { user } = useAuth();
    const owner = user?.id === ACCOUNT_A.id ? ACCOUNT_A : ACCOUNT_B;
    const students = [student(owner)];
    const { customRosters } = useCustomRosters("Mo", students, sessionId, undefined, {
        instructors: detail(owner).instructors,
    });
    return (
        <div data-testid="custom-rosters">
            {customRosters.map((group) => (
                <div key={group.id}>
                    {group.serviceName} {group.instructor}{" "}
                    {students.filter((s) => group.studentIds.includes(s.id)).map((s) => s.name)}
                </div>
            ))}
        </div>
    );
}

function PrintUpdatesProbe({ sessionId }: { sessionId: string }) {
    const { updates } = usePrintUpdatesModalLogic({
        sessionId,
        sessionTitle: "Monday Fall",
        isGuest: false,
        sheets: new Map(),
        onClose: () => {},
    });
    return <div data-testid="print-updates">{updates.map((row) => row.code).join(",")}</div>;
}

function ImportProbe() {
    const { requestCsvFile } = useCsvImportFlow();
    const { user } = useAuth();
    const sessionId = useSyncExternalStore(onCurrentSessionChanged, getCurrentSessionId);
    const [imported, setImported] = useState("");
    return (
        <>
            <CustomRostersProbe sessionId={sessionId} />
            <button
                type="button"
                onClick={() =>
                    requestCsvFile({
                        sessionId,
                        expectedRole: "Supervisor",
                        label: "Alpha roster",
                        onImported: () => setImported(sessionId),
                    })
                }
            >
                Upload roster
            </button>
            {user && imported && imported === sessionId && <PrintUpdatesProbe sessionId={sessionId} />}
        </>
    );
}

function Shell({ children }: { children: React.ReactNode }) {
    return (
        <StoreProvider store={store}>
            <AuthProvider>
                <PrivateWorkspaceProvider keyProvider={keys} persistence="memory" autoUnlock>
                    <DayProvider>
                        <MemoryRouter>
                            <Capture />
                            {children}
                        </MemoryRouter>
                    </DayProvider>
                </PrivateWorkspaceProvider>
            </AuthProvider>
        </StoreProvider>
    );
}

function uploadRoster() {
    fireEvent.click(screen.getByRole("button", { name: "Upload roster" }));
    const csv = [
        "EventID,ServiceName,Day,Time,Schedule,Booked,Name,Facility,AttendeePhone",
        `1001,Swimmer 1,Mo,09:00 - 09:30,2026-09-07 to 2026-10-26,1,${MARKERS.name},${ACCOUNT_A.location},${MARKERS.phone}`,
    ].join("\n");
    const input = document.querySelector('input[type="file"][accept=".csv"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [{ name: FILE_MARKER, text: async () => csv }] } });
}

async function signIn(owner: Account) {
    await act(async () => {
        await auth.signIn(owner.email, PASSWORD);
    });
    await waitFor(() => {
        expect(auth.capabilities?.accountId).toBe(owner.id);
        expect(workspace.accountId).toBe(owner.id);
        expect(workspace.state).toBe("unlocked");
    });
}

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    localStorage.clear();
    sessionStorage.clear();
    setStorageScope("guest");
    keys = new MemoryKeyProvider(Date.now, (bytes) => webcrypto.getRandomValues(bytes));
    backend = createAccountBackend([ACCOUNT_A, ACCOUNT_B]);
    recorder = createStoreRecorder({
        markers: [
            ACCOUNT_A.id,
            ACCOUNT_A.email,
            ACCOUNT_B.id,
            ACCOUNT_B.email,
            FILE_MARKER,
            BETA_NAME,
            "Late Alpha",
            "Coach Alpha",
            "Coach Beta",
        ],
    });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);
    currentSessions("responsible");
});

function currentSessions(mode: "responsible" | "linked") {
    for (const owner of [ACCOUNT_A, ACCOUNT_B]) {
        backend.fake.route(`GET /api/sessions/current/${owner.sessionId}`, () =>
            backend.serverUser()?.id === owner.id
                ? jsonResponse(detail(owner, mode))
                : textResponse("Forbidden", 403),
        );
    }
}

afterEach(async () => {
    if (auth?.user)
        await act(async () => {
            await auth.signOut();
        });
    recorder.restoreConsole();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("private rosters with the real store, account and workspace providers", () => {
    it("drops a previous account's CSV and group reads, then saves the new roster and print revision together", async () => {
        const writes = vi.spyOn(Storage.prototype, "setItem");
        const delayedGroup = gate<Response>();
        const delayedOptions = gate<Response>();
        backend.fake.route(
            GROUPS(ACCOUNT_A),
            () => delayedGroup.promise,
            () => group(ACCOUNT_A, "Alpha group"),
        );
        backend.fake.route(GROUPS(ACCOUNT_B), () => group(ACCOUNT_B, "Beta group"));
        backend.fake.route(OPTIONS, () => delayedOptions.promise, importOptions);
        backend.fake.route(ENROLMENTS, () =>
            jsonResponse({
                classes: [{ class_id: CLASS_ID, revision: 2, enrolment_ids: [ENROLMENT_ID] }],
                revisions: { [CLASS_ID]: "print-revision" },
            }),
        );
        backend.fake.route(PRINT, () =>
            jsonResponse({
                updates: [
                    {
                        code: "1001",
                        class_id: CLASS_ID,
                        revision: "print-revision",
                        changed_at: "2026-10-01T00:00:00Z",
                    },
                ],
            }),
        );
        render(
            <Shell>
                <CsvImportFlowProvider>
                    <ImportProbe />
                </CsvImportFlowProvider>
            </Shell>,
        );
        await waitFor(() => expect(auth.loading).toBe(false));
        expect(store.getState().auth.status).toBe("guest");
        expect(backend.fake.callsTo(GROUPS(ACCOUNT_A))).toEqual([]);

        await signIn(ACCOUNT_A);
        const genA = store.getState().auth.generation;
        writes.mockClear();
        act(() => setCurrentSessionId(SESSION));
        expect(writes.mock.calls.filter(([key]) => !key.includes("currentSessionId"))).toEqual([]);
        await waitFor(() => expect(backend.fake.callsTo(GROUPS(ACCOUNT_A))).toHaveLength(1));
        uploadRoster();
        await waitFor(() => expect(backend.fake.callsTo(OPTIONS)).toHaveLength(1));
        expect(screen.getByText(/Inspecting CSV sessions/)).toBeVisible();
        const signal = backend.fake.fetchMock.mock.calls.find(([path]) => `POST ${path}` === OPTIONS)?.[1]
            ?.signal;
        expect(signal?.aborted).toBe(false);

        await signIn(ACCOUNT_B);
        act(() => setCurrentSessionId(ACCOUNT_B.sessionId));
        expect(store.getState().auth.generation).toBeGreaterThan(genA);
        expect(signal?.aborted).toBe(true);
        expect(screen.queryByText(/Inspecting CSV sessions/)).toBeNull();
        const groups = screen.getByTestId("custom-rosters");
        await waitFor(() => expect(groups).toHaveTextContent("Beta group Coach Beta Beta Swimmer"));
        await act(async () => {
            delayedGroup.release(group(ACCOUNT_A, "Late Alpha"));
            delayedOptions.release(importOptions());
        });
        expect(groups).toHaveTextContent("Beta group Coach Beta Beta Swimmer");
        expect(groups).not.toHaveTextContent("Late Alpha");
        expect(screen.queryByText(MARKERS.name)).toBeNull();
        expect(backend.fake.callsTo(ENROLMENTS)).toEqual([]);
        expect(await workspace.listRosterHandles(ACCOUNT_B.sessionId)).toEqual([]);

        const genB = store.getState().auth.generation;
        await act(async () => {
            await refreshSession();
        });
        expect(store.getState().auth.generation).toBe(genB);
        expect(backend.fake.callsTo(GROUPS(ACCOUNT_B))).toHaveLength(1);

        await signIn(ACCOUNT_A);
        await waitFor(() => expect(groups).toHaveTextContent(`Alpha group Coach Alpha ${MARKERS.name}`));
        expect(groups).not.toHaveTextContent(BETA_NAME);
        expect(backend.fake.callsTo(GROUPS(ACCOUNT_A))).toHaveLength(2);
        uploadRoster();
        expect(await screen.findByTestId("print-updates")).toBeVisible();
        await waitFor(() => expect(screen.getByTestId("print-updates")).toHaveTextContent("1001"));
        expect(backend.fake.callsTo(PRINT)).toHaveLength(1);
        expect(backend.fake.callsTo(OPTIONS)).toHaveLength(2);
        expect(backend.fake.callsTo(ENROLMENTS)).toHaveLength(1);
        expect(backend.fake.callsTo(ENROLMENTS)[0].body).toMatchObject({
            classes: [{ class_id: CLASS_ID, match_keys: [expect.any(String)] }],
            expected_revision: 3,
            commit: {
                booked_indices: [[0]],
                repair_lessons: true,
                baselines: [{ class_id: CLASS_ID, class_details: { code: "1001", registered: 1 } }],
            },
        });
        const saved = await loadRostersFromWorkspace({ sessionId: SESSION, workspace });
        expect(saved?.students).toMatchObject([
            { name: MARKERS.name, class_id: CLASS_ID, enrolment_id: ENROLMENT_ID },
        ]);
        expect(saved?.printRevisions).toEqual({ [CLASS_ID]: "print-revision" });
        const requests = [...backend.fake.callsTo(OPTIONS), ...backend.fake.callsTo(ENROLMENTS)];
        expect(findMarkers(JSON.stringify(requests), [FILE_MARKER])).toEqual([]);
        expect(findMarkers(JSON.stringify(writes.mock.calls), [FILE_MARKER])).toEqual([]);
        expect(store.getState().api.queries).toEqual({});
        expect(recorder.scan()).toEqual({});
    });

    const plans = `POST /api/instructor/sessions/${SESSION}/plans/read`;
    async function openDeviceExport() {
        backend.fake.route(`GET /api/sessions/${SESSION}/result-identities`, () =>
            jsonResponse({
                schemaVersion: 1,
                sessionId: SESSION,
                datasetId: "dataset",
                courses: [
                    {
                        sourceId: "course",
                        classId: CLASS_ID,
                        instructorId: INSTRUCTOR_ID,
                        lessonDates: ["2026-09-07"],
                        swimmers: [{ sourceId: "swimmer", enrollmentId: ENROLMENT_ID, matchKey: "opaque" }],
                    },
                ],
            }),
        );
        backend.fake.route(plans, () =>
            jsonResponse({
                plans: [
                    {
                        session_id: SESSION,
                        class_id: CLASS_ID,
                        week: "2026-09-07",
                        revision: 1,
                        rows: [{ skill: "Float", activity: MARKERS.freeText, location: "Pool", duration: 5 }],
                    },
                ],
                rosters: [],
            }),
        );
        render(
            <Shell>
                <DeviceExportPage />
            </Shell>,
        );
        await waitFor(() => expect(auth.loading).toBe(false));
        await signIn(ACCOUNT_A);
        await act(async () => {
            await workspace.putRoster(SESSION, {
                sessionId: SESSION,
                updatedAt: Date.now(),
                students: [student(ACCOUNT_A)],
            });
            setCurrentSessionId(SESSION);
        });
    }

    it("keeps the tablet preview and recipient local to the active account while a lookup is pending", async () => {
        currentSessions("linked");
        const lookup = `GET /api/accounts/lookup?purpose=session_link&context=${SESSION}&email=${encodeURIComponent(MARKERS.email)}`;
        const recipient = gate<Response>();
        backend.fake.route(lookup, () => recipient.promise);
        await openDeviceExport();
        await screen.findByRole("option", { name: "Coach Alpha" });
        fireEvent.change(screen.getByRole("combobox"), { target: { value: INSTRUCTOR_ID } });
        const preview = await screen.findByLabelText("Tablet package preview");
        expect(preview).toHaveTextContent(MARKERS.name);
        expect(preview).toHaveTextContent(MARKERS.freeText);
        expect(preview).not.toHaveTextContent(MARKERS.phone);
        expect(backend.fake.callsTo(plans)).toHaveLength(1);
        expect(backend.fake.callsTo(plans)[0].body).toEqual({
            classes: [{ class_id: CLASS_ID, weeks: ["2026-09-07"] }],
            include_rosters: false,
            instructor_id: INSTRUCTOR_ID,
        });
        fireEvent.change(screen.getByLabelText("Recipient email"), { target: { value: MARKERS.email } });
        fireEvent.click(screen.getByRole("button", { name: "Look up recipient" }));
        await waitFor(() => expect(backend.fake.callsTo(lookup)).toHaveLength(1));

        await signIn(ACCOUNT_B);
        act(() => setCurrentSessionId(ACCOUNT_B.sessionId));
        await screen.findByRole("option", { name: "Coach Beta" });
        await act(async () =>
            recipient.release(jsonResponse({ account: { id: "recipient", display_name: MARKERS.token } })),
        );
        expect(screen.queryByLabelText("Tablet package preview")).toBeNull();
        expect(screen.queryByDisplayValue(MARKERS.email)).toBeNull();
        expect(screen.queryByRole("option", { name: "Coach Alpha" })).toBeNull();
        expect(findMarkers(document.body.textContent ?? "")).toEqual([]);
        expect(store.getState().api.queries).toEqual({});
        expect(recorder.scan()).toEqual({});
    });

    it("closes a supervisor's late publication without exposing codes after an account change", async () => {
        const publishing = gate<Response>();
        const start = "POST /api/device-shares";
        const close = "POST /api/device-shares/room/close";
        backend.fake.route(start, () => publishing.promise);
        backend.fake.route(close, () => new Response(null, { status: 204 }));
        backend.fake.route(`GET /api/sessions/${SESSION}/setup?include=session`, () => jsonResponse({
            detail: detail(ACCOUNT_A),
            progress: {},
            record: {
                session_id: SESSION, revision: 1,
                data: { assignments: [{ instructorId: INSTRUCTOR_ID, classIds: [CLASS_ID] }] },
            },
        }));
        backend.fake.route(`GET /api/sessions/${ACCOUNT_B.sessionId}/setup?include=session`, () =>
            jsonResponse({ detail: detail(ACCOUNT_B), progress: {}, record: null }),
        );
        await openDeviceExport();
        await waitFor(() => expect(backend.fake.callsTo(start)).toHaveLength(1));
        expect(backend.fake.callsTo(start)[0].body).toMatchObject({
            sessionId: SESSION,
            packages: [{ instructorId: INSTRUCTOR_ID, package: { instructor: "Coach Alpha" } }],
        });
        await signIn(ACCOUNT_B);
        act(() => setCurrentSessionId(ACCOUNT_B.sessionId));
        await screen.findByRole("link", { name: "session setup" });
        await act(async () => publishing.release(jsonResponse({
            id: "room", hostToken: MARKERS.token, expiresAt: new Date(Date.now() + 300_000).toISOString(),
            codes: [{ instructor: "Coach Alpha", code: "015421" }],
        })));
        await waitFor(() => expect(backend.fake.callsTo(close)).toHaveLength(1));
        expect(backend.fake.callsTo(close)[0].body).toEqual({ hostToken: MARKERS.token, suspend: false });
        expect(backend.fake.callsTo(start)).toHaveLength(1);
        expect(findMarkers(document.body.textContent ?? "", ["Coach Alpha", "015421"])).toEqual([]);
        expect(sessionStorage.getItem(`device-export:${ACCOUNT_A.id}:${SESSION}`)).toBeNull();
        expect(store.getState().api.queries).toEqual({});
        expect(recorder.scan()).toEqual({});
    });
});

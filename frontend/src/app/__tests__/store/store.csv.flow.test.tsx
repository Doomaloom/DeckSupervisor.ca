// Production-path flow tests for Resource 5 (CSV, custom rosters, Device Export):
// real StoreProvider + bridge + AuthProvider + DayProvider + fakeBackend + createStoreRecorder privacy marker scan.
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
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setExtractedClassesForSession } from "../../../lib/storage/extractedClassesStorage";
import { setStudentsForDay } from "../../../lib/storage/storage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { createAccountBackend, PASSWORD, type Account } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { createStoreRecorder, MARKERS } from "../../../test/storeRecorder";
import { installLocalStorage } from "../../../test/storage";
import type { ExtractedClass, Student } from "../../../types/app";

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

const extractedFor = (sessionKey: string): ExtractedClass[] => [{
    sessionKey,
    dayOfWeek: "Monday",
    sessionSeason: "fall",
    sessionYear: 2026,
    courseCode: "1001",
    serviceName: "Splash 1",
    location: "Pool A",
    startTime24: "09:00",
    endTime24: "09:30",
    durationMinutes: 30,
    studentCount: 1,
    waitlistCount: 0,
}];

const studentsFor = (name: string): Student[] => [{
    id: "s1",
    name,
    service_name: "Splash 1",
    code: "1001",
    day: "Monday",
    time: "09:00",
    location: "Pool A",
    schedule: "Monday 2026-09-07 - 2026-10-26",
    phone: MARKERS.phone,
    instructor: "Coach Amy",
    level: "Splash 1",
    waitlist: false,
}];

let backend: ReturnType<typeof createAccountBackend>;
let store: ReturnType<typeof createAppStore>;
let recorder: ReturnType<typeof createStoreRecorder>;
let authHandle: ReturnType<typeof useAuth>;

function AuthCapture() {
    authHandle = useAuth();
    return null;
}

function CustomRostersProbe({ sessionId }: { sessionId: string }) {
    const { user } = useAuth();
    const students = studentsFor(user?.id === ACCOUNT_A.id ? MARKERS.name : "Beta Swimmer");
    const { customRosters } = useCustomRosters("Monday", students, sessionId);
    return <div data-testid="custom-rosters">{customRosters.map((r) => `${r.id}:${r.serviceName}:${r.instructor}`).join("|")}</div>;
}

function CsvTrigger() {
    const { requestCsvFile } = useCsvImportFlow();
    return <button type="button" onClick={() => requestCsvFile()}>upload csv</button>;
}

function PrintUpdatesSubscriber({ sessionId }: { sessionId: string }) {
    const { updates } = usePrintUpdatesModalLogic({
        sessionId,
        sessionTitle: "Monday Fall",
        isGuest: false,
        onClose: () => {},
    });
    return <div data-testid="print-updates">{updates.map((u) => u.code).join(",")}</div>;
}

function Shell({ children }: { children: React.ReactNode }) {
    return (
        <StoreProvider store={store}>
            <AuthProvider>
                <DayProvider>
                    <MemoryRouter>
                        <AuthCapture />
                        {children}
                    </MemoryRouter>
                </DayProvider>
            </AuthProvider>
        </StoreProvider>
    );
}

let analyzeHold: ReturnType<typeof gate<void>> | null = null;
let resolveHold: ReturnType<typeof gate<void>> | null = null;

beforeEach(() => {
    analyzeHold = null;
    resolveHold = null;
    vi.stubGlobal("crypto", webcrypto);
    installLocalStorage();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setStorageScope("guest");
    vi.spyOn(console, "error").mockImplementation(() => {});

    backend = createAccountBackend([ACCOUNT_A, ACCOUNT_B]);
    recorder = createStoreRecorder({
        markers: [ACCOUNT_A.id, ACCOUNT_A.email, ACCOUNT_B.id, ACCOUNT_B.email, FILE_MARKER, "Beta Swimmer"],
    });
    store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
    recorder.attach(store);

    // Default Resource 5 endpoints on the fake backend
    backend.fake.route("POST /api/custom-rosters/resolve", async () => {
        if (resolveHold) {
            const h = resolveHold;
            resolveHold = null;
            await h.promise;
        }
        const user = backend.serverUser();
        if (!user) return textResponse("Unauthorized", 401);
        return jsonResponse({
            rosters: user.id === ACCOUNT_A.id
                ? [{ id: "cr-a", serviceName: MARKERS.freeText, instructor: MARKERS.name, sourceCodes: ["1001"], studentIds: ["s1"], createdAt: "2026-10-01T00:00:00Z" }]
                : [{ id: "cr-b", serviceName: "Beta Custom", instructor: "Coach B", sourceCodes: ["1001"], studentIds: ["s1"], createdAt: "2026-10-01T00:00:00Z" }],
        });
    });
    backend.fake.route("POST /api/analyzeCSV", async () => {
        if (analyzeHold) {
            const h = analyzeHold;
            analyzeHold = null;
            await h.promise;
        }
        const user = backend.serverUser();
        const sid = user?.sessionId ?? ACCOUNT_A.sessionId;
        return jsonResponse({
            success: true,
            meta: { warnings: [], sourceFileName: FILE_MARKER },
            rosters: [{
                sessionKey: "mon",
                code: "1001",
                serviceName: "Splash 1",
                location: "Pool A",
                time: "09:00-09:30",
                instructor: MARKERS.name,
                students: [{ name: MARKERS.name, phone: MARKERS.phone, instructor: MARKERS.name, level: "Splash 1" }],
            }],
            totalStudents: 1,
            extracted: { totalSessions: 1, totalClasses: 1, sessions: [{ sessionKey: "mon", dayOfWeek: "Monday" }], classesBySession: { mon: extractedFor("mon") } },
            candidates: [{
                candidateKey: "mon",
                extractedSessionKeys: ["mon"],
                rawLocations: ["Pool A"],
                dayOfWeek: "Monday",
                sessionSeason: "fall",
                sessionYear: 2026,
                startDate: "2026-09-07",
                endDate: "2026-10-26",
                location: "Pool A",
                sessionStartTime24: "09:00",
                sessionEndTime24: "09:30",
                classCount: 1,
                studentCount: 1,
                waitlistCount: 0,
                courseCodes: ["1001"],
                matchedSession: user
                    ? {
                        id: sid,
                        label: "Monday Fall",
                        ownedByUser: true,
                        session: {
                            id: sid,
                            team_id: null,
                            created_by: user.id,
                            session_day: "Monday",
                            session_season: "fall",
                            session_year: 2026,
                            start_date: "2026-09-07",
                            end_date: "2026-10-26",
                            location: user.location,
                            source_locations: [],
                            session_start_time24: "09:00",
                            session_end_time24: "09:30",
                            instructors: [],
                        },
                    }
                    : null,
            }],
            rostersByCandidateKey: {
                mon: [{
                    sessionKey: "mon",
                    code: "1001",
                    serviceName: "Splash 1",
                    day: "Monday",
                    time: "09:00-09:30",
                    location: "Pool A",
                    schedule: "Monday",
                    instructor: MARKERS.name,
                    students: [{ name: MARKERS.name, phone: MARKERS.phone, instructor: MARKERS.name, level: "Splash 1" }],
                }],
            },
        });
    });
    backend.fake.route(`GET /api/schematics/${ACCOUNT_A.sessionId}`, () => jsonResponse({ schematic: null }));
    backend.fake.route(`GET /api/schematics/${ACCOUNT_B.sessionId}`, () => jsonResponse({ schematic: null }));
    backend.fake.route(`GET /api/roster-edits?sessionId=${ACCOUNT_A.sessionId}`, () => jsonResponse({ rosterEdits: [], studentEdits: [] }));
    backend.fake.route(`GET /api/roster-edits?sessionId=${ACCOUNT_B.sessionId}`, () => jsonResponse({ rosterEdits: [], studentEdits: [] }));
    backend.fake.route(`GET /api/sessions/${ACCOUNT_A.sessionId}/result-identities`, () => textResponse("Not found", 404));
    backend.fake.route(`PUT /api/sessions/${ACCOUNT_A.sessionId}/result-identities`, () => jsonResponse({}));
    backend.fake.route(`GET /api/sessions/${ACCOUNT_A.sessionId}/result-classes`, () =>
        jsonResponse({ classes: [{ id: "class-1", code: "1001", instructorId: "inst-1" }] })
    );
    backend.fake.route(`GET /api/sessions/${ACCOUNT_B.sessionId}/result-identities`, () => textResponse("Not found", 404));
    backend.fake.route(`GET /api/sessions/${ACCOUNT_A.sessionId}/device-lesson-plans`, () =>
        jsonResponse({ plans: [{ session_id: ACCOUNT_A.sessionId, class_id: "c1", week: "2026-09-07", code: "1001", instructor: MARKERS.name, level: "Splash 1", rows: [{ skill: "Entry", activity: MARKERS.freeText, location: "Pool", duration: 5 }], updated_at: "2026-10-01" }] })
    );
    backend.fake.route(`POST /api/sessions/${ACCOUNT_A.sessionId}/roster-hashes`, () =>
        jsonResponse({ classes: [{ code: "1001", roster_hash: "h1", class_details: { code: "1001", serviceName: "Splash 1", day: "Monday", time: "09:00-09:30", location: "Pool A", schedule: "Monday", instructor: "" } }] })
    );
    backend.fake.route(`GET /api/sessions/${ACCOUNT_A.sessionId}/print-updates`, () =>
        jsonResponse({ updates: [] })
    );
    backend.fake.route("POST /api/report-cards/sync", () => jsonResponse({ status: "synced" }));
    backend.fake.route("POST /api/device-shares", () =>
        jsonResponse({ id: "share-flow-1", hostToken: MARKERS.token, expiresAt: "2026-10-01T12:00:00Z", codes: [{ instructor: MARKERS.name, code: "654321" }] }, 201)
    );
    backend.fake.route("POST /api/device-shares/share-flow-1/close", () => new Response(null, { status: 204 }));
});

afterEach(async () => {
    if (authHandle?.user) {
        await act(async () => {
            await authHandle.signOut().catch(() => {});
        });
    }
    recorder.restoreConsole();
    vi.restoreAllMocks();
});

describe("Resource 5 production flow: guest -> A -> B -> A, markers, token refresh, storage writes", () => {
    it("scans 0 markers across Redux actions/state/cache/console, isolates delayed responses across guest -> A -> B -> A, and keeps storage writes out of store/bridge", async () => {
        const setLocalSpy = vi.spyOn(Storage.prototype, "setItem");

        const { rerender } = render(
            <Shell>
                <CsvImportFlowProvider>
                    <CsvTrigger />
                    <CustomRostersProbe sessionId={ACCOUNT_A.sessionId} />
                </CsvImportFlowProvider>
            </Shell>,
        );

        await waitFor(() => expect(authHandle.loading).toBe(false));
        expect(store.getState().auth.status).toBe("guest");
        expect(backend.fake.calls.some((c) => c.path.includes("custom-rosters"))).toBe(false);

        // Sign in as A
        await act(async () => {
            await authHandle.signIn(ACCOUNT_A.email, PASSWORD);
        });
        await waitFor(() => expect(store.getState().auth.status).toBe("authenticated"));
        const genA = store.getState().auth.generation;

        // Seed A's session selection and verify zero storage writes come from the store/bridge itself
        setLocalSpy.mockClear();
        act(() => {
            setCurrentSessionId(ACCOUNT_A.sessionId);
        });
        // Only the 1 explicit setCurrentSessionId write occurred; store/bridge made 0 extra writes
        expect(setLocalSpy.mock.calls.filter(([k]) => !k.includes("currentSessionId"))).toEqual([]);

        await waitFor(() => expect(screen.getByTestId("custom-rosters")).toHaveTextContent(MARKERS.name));

        // Start a held CSV analyze AND a held custom-rosters resolve under A, then switch A -> B
        const heldAnalyze = gate<void>();
        analyzeHold = heldAnalyze;
        const input = document.querySelector('input[type="file"][accept=".csv"]') as HTMLInputElement;
        fireEvent.change(input, { target: { files: [new File(["csv"], FILE_MARKER, { type: "text/csv" })] } });
        expect(await screen.findByText("Inspecting CSV sessions...")).toBeInTheDocument();

        const heldResolve = gate<void>();
        resolveHold = heldResolve;
        await act(async () => {
            await authHandle.signIn(ACCOUNT_B.email, PASSWORD);
            setCurrentSessionId(ACCOUNT_B.sessionId);
        });
        await waitFor(() => expect(store.getState().auth.generation).toBeGreaterThan(genA));
        rerender(
            <Shell>
                <CsvImportFlowProvider>
                    <CsvTrigger />
                    <CustomRostersProbe sessionId={ACCOUNT_B.sessionId} />
                </CsvImportFlowProvider>
            </Shell>,
        );

        // Modal from A was closed and cleared immediately on identity switch; late A response does nothing
        expect(screen.queryByText("Inspecting CSV sessions...")).not.toBeInTheDocument();
        await act(async () => {
            heldAnalyze.release();
            heldResolve.release();
        });
        await waitFor(() => expect(screen.getByTestId("custom-rosters")).toHaveTextContent("cr-b:Beta Custom:Coach B"));
        expect(screen.queryByText(MARKERS.freeText)).not.toBeInTheDocument();
        expect(screen.queryByText(MARKERS.name)).not.toBeInTheDocument();

        // Same-user token refresh for B does NOT increment generation or re-trigger custom-rosters fetch
        const genB = store.getState().auth.generation;
        const resolveCallsBefore = backend.fake.calls.filter((c) => c.path === "/api/custom-rosters/resolve").length;
        await act(async () => {
            await authHandle.refreshProfile();
        });
        expect(store.getState().auth.generation).toBe(genB);
        expect(backend.fake.calls.filter((c) => c.path === "/api/custom-rosters/resolve")).toHaveLength(resolveCallsBefore);

        // Switch B -> A and upload & import CSV into A, verifying PrintUpdateMetadata tag invalidation
        await act(async () => {
            await authHandle.signIn(ACCOUNT_A.email, PASSWORD);
            setCurrentSessionId(ACCOUNT_A.sessionId);
        });
        rerender(
            <Shell>
                <CsvImportFlowProvider>
                    <CsvTrigger />
                    <CustomRostersProbe sessionId={ACCOUNT_A.sessionId} />
                    <PrintUpdatesSubscriber sessionId={ACCOUNT_A.sessionId} />
                </CsvImportFlowProvider>
            </Shell>,
        );
        await waitFor(() => expect(backend.fake.calls.some((c) => c.path === `/api/sessions/${ACCOUNT_A.sessionId}/print-updates`)).toBe(true));
        const printCallsBefore = backend.fake.calls.filter((c) => c.path === `/api/sessions/${ACCOUNT_A.sessionId}/print-updates`).length;

        const fileInput = document.querySelector('input[type="file"][accept=".csv"]') as HTMLInputElement;
        fireEvent.change(fileInput, { target: { files: [new File(["csv"], FILE_MARKER, { type: "text/csv" })] } });
        const candidateBtn = await screen.findByRole("button", { name: /Monday Fall 2026/ });
        fireEvent.click(candidateBtn);
        await waitFor(() => expect(backend.fake.calls.some((c) => c.path === `/api/sessions/${ACCOUNT_A.sessionId}/roster-hashes`)).toBe(true));
        // Invalidating PrintUpdateMetadata triggers a fresh read on the mounted subscriber
        await waitFor(() =>
            expect(backend.fake.calls.filter((c) => c.path === `/api/sessions/${ACCOUNT_A.sessionId}/print-updates`).length).toBeGreaterThan(printCallsBefore)
        );

        // Zero Resource 5 queries in store.api.queries, and zero privacy markers anywhere in Redux/console!
        const r5Queries = Object.keys(store.getState().api.queries).filter((k) => !k.startsWith("printUpdateMetadata"));
        expect(r5Queries).toEqual([]);
        expect(recorder.scan()).toEqual({});
    });

    it("DeviceExport with real store, bridge and markers keeps hostToken/codes/swimmers out of Redux and cleans up share on A -> B", async () => {
        render(
            <Shell>
                <DeviceExportPage />
            </Shell>,
        );
        await waitFor(() => expect(authHandle.loading).toBe(false));

        // Sign in as A and seed A's session and roster data in A's scope
        await act(async () => {
            await authHandle.signIn(ACCOUNT_A.email, PASSWORD);
            setCurrentSessionId(ACCOUNT_A.sessionId);
            setExtractedClassesForSession(ACCOUNT_A.sessionId, extractedFor("mon"));
            setStudentsForDay("Monday", studentsFor(MARKERS.name), ACCOUNT_A.sessionId);
        });

        await screen.findByRole("option", { name: "Coach Amy" });
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "Coach Amy" } });
        fireEvent.change(screen.getByLabelText("Lesson dates for 1001"), { target: { value: "2026-09-07" } });
        const start = screen.getByRole("button", { name: "Start Session and Create Codes" });
        fireEvent.click(start);
        await screen.findByText("654321");

        // Switch A -> B: DeviceExport remounts via generation key and closes A's active share
        await act(async () => {
            await authHandle.signIn(ACCOUNT_B.email, PASSWORD);
            setCurrentSessionId(ACCOUNT_B.sessionId);
        });
        await waitFor(() => expect(backend.fake.calls.some((c) => c.path === "/api/device-shares/share-flow-1/close")).toBe(true));
        expect(screen.queryByText("654321")).not.toBeInTheDocument();
        expect(recorder.scan()).toEqual({});
    });
});

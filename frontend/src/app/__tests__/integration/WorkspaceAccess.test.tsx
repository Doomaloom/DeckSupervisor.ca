import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { createAccountBackend } from "../../../test/accountHarness";
import { jsonResponse } from "../../../test/fakeBackend";
import { act, customRender, fireEvent, screen, waitFor } from "../../../test/render";
import { signOut } from "../../../lib/auth/authClient";
import DeviceExportPage from "../../../features/decksupervisor/DeviceExport/DeviceExport.component";
import InstructorLayout from "../../../features/instructor/InstructorLayout/InstructorLayout.component";
import { InstructorResults } from "../../../features/instructor/Attendance/InstructorResults.component";
import { SupervisorResults } from "../../../features/results";
import { AuthProvider } from "../../providers/AuthContext";
import { CsvImportFlowProvider } from "../../csv-import/CsvImportFlowContext";
import { DayProvider } from "../../providers/DayContext";
import { PrivateWorkspaceProvider, usePrivateWorkspace } from "../../providers/PrivateWorkspaceContext";
import Layout from "../../layout/Layout";
import StaffNotesPage from "../../../features/decksupervisor/StaffNotes/StaffNotes.component";
import { saveSessions, setCurrentSessionId } from "../../../lib/storage/sessionStorage";

afterEach(() => vi.unstubAllGlobals());

it.each(["/instructor/attendance", "/results", "/device-exports"])(
    "opens %s with a signed-in session alone",
    async path => {
        vi.stubGlobal("crypto", webcrypto);
        sessionStorage.clear();
        const account = {
            id: "00000000-0000-4000-8000-000000000001", email: "staff@example.invalid",
            first: "Staff", last: "One", teamId: "", teamName: "", location: "Pool",
            sessionId: "00000000-0000-4000-8000-000000000002",
        };
        const backend = createAccountBackend([account]);
        backend.setServerUser(account);
        const { fake } = backend;
        fake.route("GET /api/instructor/sessions", () => jsonResponse({ sessions: [{
            id: account.sessionId, session_day: "Monday", session_season: "fall",
            session_year: 2026, weeks: [], location: "Pool", start_date: null, end_date: null,
        }] }));
        fake.route(`GET /api/instructor/sessions/${account.sessionId}/classes`, () => jsonResponse({ classes: [] }));
        const response = {
            session: {id:account.sessionId, weekday:1,season:"fall", year:2026, centre_name:"Pool", start_date:"2026-09-07",end_date:"2026-12-14",start_time:"09:00",end_time:"09:30"},
            access:{mode:"responsible"}, instructors:[], classes:[], pools:[],
        };
        const currentPath="GET /api/sessions/current/"+account.sessionId;
        fake.route(currentPath+"?include=results", () => jsonResponse(response));
        fake.route("GET /api/sessions/"+account.sessionId+"/result-identities", () => jsonResponse({schemaVersion:1, sessionId:account.sessionId, datasetId:"data",courses:[]}));
        fake.route("GET /api/instructor/sessions?classesFor="+account.sessionId, () => jsonResponse({sessions:[{
            id:account.sessionId, session_day:"Monday",session_season:"fall",session_year:2026,weeks:[],location:"Pool",
        }],classes:[]}));
        sessionStorage.setItem(`cob:${account.id}:currentSessionId`, account.sessionId);
        const device = path === "/device-exports";
        const view = customRender(<AuthProvider>
            <PrivateWorkspaceProvider persistence="memory">
                <DayProvider>
                    <MemoryRouter initialEntries={[`${path}?session=${account.sessionId}`]}>
                        <CsvImportFlowProvider>
                            {path === "/instructor/attendance"
                                ? <InstructorLayout><InstructorResults /></InstructorLayout>
                                : <Layout>{device ? <DeviceExportPage /> : <SupervisorResults />}</Layout>}
                        </CsvImportFlowProvider>
                    </MemoryRouter>
                </DayProvider>
            </PrivateWorkspaceProvider>
        </AuthProvider>, { bridge: true });
        const title = device ? "Device Exports" : path === "/results"
            ? "Report card inconsistencies"
            : "Attendance and results";
        expect(await screen.findByRole("heading", { name: title })).toBeVisible();
        expect(screen.queryByLabelText("Account password")).toBeNull();
        expect(screen.queryByRole("button", { name: /lock workspace/i })).toBeNull();
        expect(fake.callsTo("POST /api/auth/sign-in")).toHaveLength(0);
        view.unmount();
        await signOut();
    },
);

it.each(["/", "/staff-notes", "/rosters", "/print", "/session-planning?popout=1", "/sign-in", "/account"])(
    "keeps guest drafts available without a separate lock at %s",
    async path => {
        vi.stubGlobal("crypto", webcrypto);
        sessionStorage.clear();
        createAccountBackend([]);
        let workspace!: ReturnType<typeof usePrivateWorkspace>;
        function Probe() {
            workspace = usePrivateWorkspace();
            return null;
        }
        customRender(<AuthProvider>
            <PrivateWorkspaceProvider persistence="memory">
                <Probe />
                <DayProvider>
                    <MemoryRouter initialEntries={[path]}>
                        <CsvImportFlowProvider>
                            <Layout>
                                {path === "/staff-notes" ? <StaffNotesPage /> : <input placeholder="Draft" />}
                            </Layout>
                        </CsvImportFlowProvider>
                    </MemoryRouter>
                </DayProvider>
            </PrivateWorkspaceProvider>
        </AuthProvider>, { bridge: true });
        await waitFor(() => expect(workspace.state).toBe("unlocked"));
        act(() => {
            saveSessions([{ id: "guest-session", sessionDay: "Mo", sessionSeason: "Fall", startDate: "", endDate: "", instructors: [] }]);
            setCurrentSessionId("guest-session");
        });
        const placeholder = path === "/staff-notes" ? "Write a note" : "Draft";
        const draft = await screen.findByPlaceholderText(placeholder);
        fireEvent.change(draft, { target: { value: "Draft text" } });
        expect(draft).toHaveValue("Draft text");
        expect(screen.queryByRole("button", { name: /lock workspace/i })).toBeNull();
    },
);

it.each(["/print", "/rosters", "/requests", "/full-timer-tools", "/team", "/staff-notes", "/manage-sessions"])(
    "preserves a signed-in draft at %s without separate lock controls",
    async path => {
        vi.stubGlobal("crypto", webcrypto);
        sessionStorage.clear();
        const account = {
            id: "00000000-0000-4000-8000-000000000001", email: "staff@example.invalid",
            first: "Staff", last: "One", teamId: "", teamName: "", location: "Pool",
            sessionId: "00000000-0000-4000-8000-000000000002",
        };
        const backend = createAccountBackend([account]);
        backend.setServerUser(account);
        const view = customRender(<AuthProvider>
            <PrivateWorkspaceProvider persistence="memory">
                <DayProvider>
                    <MemoryRouter initialEntries={[path]}>
                        <CsvImportFlowProvider>
                            <Layout><input aria-label="Private draft" /></Layout>
                        </CsvImportFlowProvider>
                    </MemoryRouter>
                </DayProvider>
            </PrivateWorkspaceProvider>
        </AuthProvider>, { bridge: true });
        const input = await screen.findByLabelText("Private draft");
        act(() => setCurrentSessionId(account.sessionId));
        fireEvent.change(input, { target: { value: "Session note" } });
        expect(screen.queryByRole("button", { name: /lock workspace/i })).toBeNull();
        expect(input).toHaveValue("Session note");
        view.unmount();
        await signOut();
    },
);

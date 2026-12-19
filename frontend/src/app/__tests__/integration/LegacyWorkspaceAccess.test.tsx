import { webcrypto } from "node:crypto";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { createAccountBackend, PASSWORD } from "../../../test/accountHarness";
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

async function verifyPassword() {
    const password = await screen.findByLabelText("Account password");
    fireEvent.change(password, { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Verify password" }));
}

it.each(["/instructor/attendance", "/results", "/device-exports"])(
    "lets a verified legacy account unlock and lock %s through the layout",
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
        fake.route(`GET /api/sessions/${account.sessionId}/result-grants`, () => jsonResponse({ grants: [] }));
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
        const locked = device ? /Unlock your private workspace/ : /Unlock the private workspace/;
        await screen.findByText(locked);
        const reads = fake.callsTo("GET /api/account").length;
        fireEvent.click(await screen.findByRole("button", { name: "Unlock workspace" }));
        expect(fake.callsTo("GET /api/account")).toHaveLength(reads);
        await verifyPassword();
        const title = device ? "Keep IDs for repeat exports" : "Attendance and results";
        expect(await screen.findByRole("heading", { name: title })).toBeVisible();
        expect(fake.callsTo("GET /api/account")).toHaveLength(reads + 1);
        fireEvent.click(screen.getByRole("button", { name: "Lock workspace" }));
        expect(screen.queryByRole("heading", { name: title })).toBeNull();
        expect(screen.getByText(locked)).toBeVisible();
        view.unmount();
        await signOut();
    },
);

it.each(["/", "/staff-notes", "/rosters", "/print", "/session-planning?popout=1", "/sign-in", "/account"])(
    "clears private guest views while preserving public forms on lock at %s",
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
        act(() => workspace.lockNow());
        if (path === "/sign-in" || path === "/account") {
            expect(draft).toBeInTheDocument();
            expect(draft).toHaveValue("Draft text");
            return;
        }
        expect(draft).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Unlock workspace" }));
        expect(await screen.findByPlaceholderText(placeholder)).toHaveValue("");
    },
);

it.each(["/print", "/rosters", "/requests", "/full-timer-tools", "/team", "/staff-notes", "/manage-sessions"])(
    "unmounts a legacy staff view at %s on lock and starts fresh after unlocking",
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
        backend.fake.route("GET /api/account", () => jsonResponse({
            profile: { id: account.id, first_name: "Staff", last_name: "One", account_type: "full_time" },
        }));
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
        fireEvent.click(await screen.findByRole("button", { name: "Unlock private view" }));
        await verifyPassword();
        const input = await screen.findByLabelText("Private draft");
        fireEvent.change(input, { target: { value: "Session note" } });
        fireEvent.click(screen.getByRole("button", { name: "Lock workspace" }));
        expect(input).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Unlock workspace" }));
        await verifyPassword();
        expect(await screen.findByLabelText("Private draft")).toHaveValue("");
        view.unmount();
        await signOut();
    },
);

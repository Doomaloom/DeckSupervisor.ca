// Both accounts use the same team and session IDs. Only an identity change
// can tell these requests apart when the first user's answer arrives last.
import type { ReactNode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "../../../features/decksupervisor/Dashboard/Dashboard.component";
import { useFullTimerToolsLogic } from "../../../features/decksupervisor/FullTimerTools/FullTimerTools.logic";
import ManageSessionsPage from "../../../features/decksupervisor/ManageSessions/ManageSessions.component";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { saveSessions, setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { type Account, createAccountBackend, PASSWORD } from "../../../test/accountHarness";
import { gate, jsonResponse, textResponse } from "../../../test/fakeBackend";
import { AuthProvider, useAuth } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";

vi.mock("../../csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: vi.fn() }) }));

const TEAM = "00000000-0000-4000-8000-0000000000c1";
const SESSION = "00000000-0000-4000-8000-0000000000b1";
const A: Account = { id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA", sessionId: SESSION, location: "POOL-A-PRIVATE", teamId: TEAM, teamName: "TEAM" };
const B: Account = { id: "user-b", email: "bob.b@example.invalid", first: "BobB", last: "PrivateB", sessionId: SESSION, location: "POOL-B-PRIVATE", teamId: TEAM, teamName: "TEAM" };
const teamPath = `/api/teams/${TEAM}/sessions`;
const detailPath = `/api/sessions/current/${SESSION}`;

let backend: ReturnType<typeof createAccountBackend>;
let auth: ReturnType<typeof useAuth>;
let view: ReturnType<typeof render>;
let errors: string[];

const session = (account: Account) => ({
    id: SESSION, team_id: TEAM, centre_id: "pool", centre_name: account.location,
    weekday: 1, season: "Fall", year: 2099, revision: 3, access: "responsible",
    start_date: "2099-09-07", end_date: "2099-10-26", start_time: "09:00", end_time: "10:00",
});
const library = (account: Account) => ({
    sessions: [session(account)], centres: [{ id: "pool", name: account.location }], assignments: [],
});
const detail = (account: Account) => ({
    session: session(account), classes: [], pools: [], access: { mode: "responsible" },
    instructors: [{ id: "slot", display_name: `Coach ${account.first}`, position: 0, active: true, account_id: null }],
});

function Auth() {
    auth = useAuth();
    return null;
}

async function mount(children: ReactNode, account: Account | null = A) {
    backend.setServerUser(account);
    view = render(
        <MemoryRouter>
            <StoreProvider store={createAppStore()}>
                <AuthProvider><DayProvider><Auth />{children}</DayProvider></AuthProvider>
            </StoreProvider>
        </MemoryRouter>,
    );
    await waitFor(() => expect(auth.loading).toBe(false));
}

// Capture the actual response before switching accounts. The mock deliberately
// ignores cancellation to exercise the screen's handling of late responses.
function delayFirst(path: string, first: Response, next: () => Response) {
    const pending = gate<void>();
    backend.fake.route(`GET ${path}`, async () => { await pending.promise; return first; }, next);
    return async () => act(async () => { pending.release(); });
}

async function switchDuringRequest(path: string) {
    const calls = () => backend.fake.callsTo(`GET ${path}`);
    await waitFor(() => expect(calls()).toHaveLength(1));
    await act(async () => { await auth.signIn(B.email, PASSWORD); });
    await waitFor(() => expect(auth.user?.id).toBe(B.id));
    await waitFor(() => expect(calls()).toHaveLength(2));
}

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A, B]);
    errors = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(" ")); });
    for (const account of [A, B]) {
        sessionStorage.setItem(`cob:${account.id}:currentSessionId`, SESSION);
    }
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut();
    vi.restoreAllMocks();
    expect(errors.filter(line => /superseded|Failed to load|AliceA|POOL-A-PRIVATE/i.test(line))).toEqual([]);
});

describe("delayed session reads across account changes", () => {
    it.each([true, false])("Full Timer Tools keeps the second user's terms with a saved team %s", async saved => {
        if (saved) {
            for (const account of [A, B]) sessionStorage.setItem(`cob:${account.id}:currentTeamId`, TEAM);
        }
        let tools: ReturnType<typeof useFullTimerToolsLogic>;
        function Tools() {
            tools = useFullTimerToolsLogic();
            return null;
        }
        const release = delayFirst(teamPath,
            jsonResponse({ sessions: [{ id: SESSION, season: "fall", year: 2026 }] }),
            () => jsonResponse({ sessions: [{ id: SESSION, season: "winter", year: 2026 }] }),
        );
        await mount(<Tools />);
        await waitFor(() => expect(tools.sessionsLoading).toBe(true));
        await switchDuringRequest(teamPath);
        await waitFor(() => expect(tools.sessionsLoading).toBe(false));
        await release();
        expect(tools!.sessionTerms.map(term => term.key)).toEqual(["winter-2026"]);
    });

    it("Home ignores a superseded session list even with identical session IDs", async () => {
        const path = "/api/sessions/mine?include=instructor";
        const release = delayFirst(path, jsonResponse(library(A)), () => jsonResponse(library(B)));
        await mount(<DashboardPage />);
        await switchDuringRequest(path);
        expect(await screen.findByText(B.location)).toBeVisible();
        await release();
        expect(screen.queryByText(A.location)).toBeNull();
        expect(screen.getByText(B.location)).toBeVisible();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it.each(["success", "failure"])("Manage ignores the old account's delayed detail %s", async result => {
        backend.fake.route("GET /api/sessions/mine", () => jsonResponse(library(backend.serverUser()!)));
        const first = result === "success" ? jsonResponse(detail(A)) : textResponse("Forbidden for AliceA", 403);
        const release = delayFirst(detailPath, first, () => jsonResponse(detail(B)));
        await mount(<ManageSessionsPage />);
        await switchDuringRequest(detailPath);
        expect(await screen.findByDisplayValue("Coach BobB")).toBeVisible();
        await release();
        expect(screen.queryByDisplayValue("Coach AliceA")).toBeNull();
        expect(screen.getByDisplayValue("Coach BobB")).toBeVisible();
        expect(screen.queryByRole("alert")).toBeNull();
    });
});

it("checks overlaps for the guest's saved sessions on this device without a server read", async () => {
    const local = {
        id: SESSION, sessionDay: "Mo", sessionSeason: "Fall", sessionYear: 2026, location: "Pool",
        startDate: "2026-09-07", endDate: "2026-10-26", sessionStartTime24: "09:00", sessionEndTime24: "10:00",
        instructors: [],
    };
    setStorageScope("guest");
    saveSessions([local, { ...local, id: "other" }]);
    setCurrentSessionId(SESSION);
    await mount(<ManageSessionsPage />, null);
    expect(await screen.findByText(/another saved session overlaps/)).toBeVisible();
    expect(backend.fake.calls.filter(call => call.path.startsWith("/api/sessions"))).toEqual([]);
});

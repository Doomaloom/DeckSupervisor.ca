// Exercise the mounted pages through the auth client, store bridge and real HTTP helpers.
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "../../../features/decksupervisor/Dashboard/Dashboard.component";
import ManageSessionsPage from "../../../features/decksupervisor/ManageSessions/ManageSessions.component";
import SchematicPage from "../../../features/decksupervisor/Schematic/Schematic.component";
import { signOut as clientSignOut } from "../../../lib/auth/authClient";
import { setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { setStorageScope } from "../../../lib/storage/storageScope";
import { type Account, createAccountBackend } from "../../../test/accountHarness";
import { jsonResponse } from "../../../test/fakeBackend";
import { AuthProvider } from "../../providers/AuthContext";
import { DayProvider } from "../../providers/DayContext";
import { StoreProvider } from "../../providers/StoreProvider";
import { createAppStore } from "../../store";
import { useCurrentSession } from "../../hooks/useCurrentSession";

vi.mock("../../csv-import/CsvImportFlowContext", () => ({ useCsvImportFlow: () => ({ requestCsvFile: vi.fn() }) }));

const A: Account = {
    id: "user-a", email: "alice.a@example.invalid", first: "AliceA", last: "PrivateA",
    sessionId: "00000000-0000-4000-8000-0000000000b1", location: "POOL-A", teamId: "00000000-0000-4000-8000-0000000000c1", teamName: "TEAM-A",
};
const session = {
    id: A.sessionId, team_id: A.teamId, centre_id: "pool", centre_name: A.location,
    weekday: 1, season: "Fall", year: 2099, revision: 3, access: "responsible",
    start_date: "2099-09-07", end_date: "2099-10-26", start_time: "09:00", end_time: "10:00",
};
const library = { sessions: [session], centres: [{ id: "pool", name: A.location }], assignments: [] };
const detailPath = `/api/sessions/current/${A.sessionId}`;
const libraryPath = "/api/sessions/mine?include=instructor";
const schematicPath = `/api/schematics/${A.sessionId}`;
let backend: ReturnType<typeof createAccountBackend>;
let view: ReturnType<typeof render>;

function mount(children: ReactNode) {
    view = render(
        <MemoryRouter>
            <StoreProvider store={createAppStore()}>
                <AuthProvider><DayProvider>{children}</DayProvider></AuthProvider>
            </StoreProvider>
        </MemoryRouter>,
    );
}

const requests = (path: string, method = "GET") => backend.fake.callsTo(`${method} ${path}`);

beforeEach(() => {
    sessionStorage.clear();
    backend = createAccountBackend([A]);
    backend.setServerUser(A);
    sessionStorage.setItem("cob:user-a:currentSessionId", A.sessionId);
    backend.fake.route(`GET ${libraryPath}`, () => jsonResponse(library));
    backend.fake.route("GET /api/sessions/mine", () => jsonResponse(library));
    backend.fake.route(`GET ${detailPath}`, () => jsonResponse({
        session, access: { mode: "responsible" }, classes: [], pools: [],
        instructors: [{ id: "slot", display_name: "Coach A", active: true, position: 0, account_id: null }],
    }));
    backend.fake.route(`GET ${schematicPath}`, () => jsonResponse({
        session_id: A.sessionId, revision: 2, data: { version: 1, spaces: [], assignments: [] },
    }));
});
afterEach(async () => {
    view?.unmount();
    await clientSignOut();
});

describe("session reads", () => {
    it("Home loads both roles in one request and rechecks access on focus", async () => {
        mount(<DashboardPage />);
        expect(await screen.findByText(A.location)).toBeVisible();
        expect(requests(libraryPath)).toHaveLength(1);
        await act(async () => { window.dispatchEvent(new Event("focus")); });
        await waitFor(() => expect(requests(libraryPath)).toHaveLength(2));
        expect(requests("/api/sessions/mine")).toHaveLength(0);
        expect(requests("/api/instructor/sessions")).toHaveLength(0);
        expect(requests("/api/session-shares/today")).toHaveLength(0);
    });

    it("Manage reads instructors with the detail and uses the saved revision without refetching", async () => {
        const patch = `/api/sessions/${A.sessionId}`;
        backend.fake.route(`PATCH ${patch}`, () => jsonResponse({ session: { ...session, revision: 4 } }));
        mount(<ManageSessionsPage />);
        expect(await screen.findByDisplayValue("Coach A")).toBeVisible();
        const save = screen.getByRole("button", { name: "Save session" });
        fireEvent.click(save);
        await screen.findByText("Session saved.");
        fireEvent.click(save);
        await waitFor(() => expect(requests(patch, "PATCH").map(call => call.body)).toEqual([
            expect.objectContaining({ expected_revision: 3 }),
            expect.objectContaining({ expected_revision: 4 }),
        ]));
        expect(requests("/api/sessions/mine")).toHaveLength(1);
        expect(requests(detailPath)).toHaveLength(1);
        expect(requests(`${patch}/instructors`)).toHaveLength(0);
    });

    it("two detail readers share the initial request and each refresh after reselection or a scope event", async () => {
        function Reader() {
            const { session, loading } = useCurrentSession();
            return loading ? null : <span>{session?.location}</span>;
        }
        mount(<><Reader /><Reader /></>);
        expect(await screen.findAllByText(A.location)).toHaveLength(2);
        expect(requests(detailPath)).toHaveLength(1);
        await act(async () => { setCurrentSessionId(A.sessionId); });
        expect(await screen.findAllByText(A.location)).toHaveLength(2);
        expect(requests(detailPath)).toHaveLength(2);
        await act(async () => { setStorageScope(A.id); });
        expect(await screen.findAllByText(A.location)).toHaveLength(2);
        expect(requests(detailPath)).toHaveLength(3);
        expect(requests("/api/sessions/mine")).toHaveLength(0);
    });

    it("the standalone schematic loads one selected session and one layout", async () => {
        mount(<SchematicPage />);
        await waitFor(() => expect(requests(schematicPath)).toHaveLength(1));
        expect(requests(detailPath)).toHaveLength(1);
        expect(requests("/api/sessions/mine")).toHaveLength(0);
    });
});

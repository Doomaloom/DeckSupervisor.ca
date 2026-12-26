import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptHandoffPayload } from "../../../features/decksupervisor/Rosters/HandoffPanel";
import { SupervisorResults } from "../../../features/results/Results.component";
import { InstructorResults } from "../../../features/instructor/Attendance/InstructorResults.component";
import Attendance from "../../../features/instructor/Attendance/Attendance.component";
import { gate, installFakeBackend, jsonResponse } from "../../../test/fakeBackend";

// Both entry points use the real Results view, identity lookup and current-results API.
// Substitute only the surrounding session providers and the local private workspace.
const mocks = vi.hoisted(() => ({
    roster: vi.fn(),
    workspace: {
        workspace: {},
        accountId: "user-a",
        isLocked: false,
        pendingEditsSummary: { items: [] },
        onClear: () => () => {},
        putRoster: vi.fn(),
    },
    auth: { isGuest: false, user: { id: "user-a" } as { id: string } | null },
    current: { session: null as unknown, loading: false, detail: undefined as unknown },
    instructor: {
        session: undefined as unknown,
        sessionId: "",
        loading: false,
        classes: [] as { id: string }[],
    },
}));
vi.mock("../../../shared/rosters/privateRoster", async (original) => ({
    ...(await original<typeof import("../../../shared/rosters/privateRoster")>()),
    loadRostersFromWorkspace: mocks.roster,
}));
vi.mock("../../providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => mocks.workspace,
    registerWorkspaceClass: vi.fn(),
}));
vi.mock("../../providers/AuthContext", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../hooks/useCurrentSession", () => ({ useCurrentSession: () => mocks.current }));
vi.mock("../../../features/instructor/session/InstructorSessionContext", () => ({
    useInstructorSession: () => mocks.instructor,
}));

function registry(sessionId: string) {
    return {
        schemaVersion: 1,
        sessionId,
        datasetId: "synthetic-dataset",
        courses: ["c1", "c2"].map((classId) => ({
            sourceId: `session:${sessionId}:course:${classId}`,
            classId,
            instructorId: "i1",
            lessonDates: ["2026-09-07"],
            swimmers: [
                {
                    sourceId: `source-${classId}`,
                    enrollmentId: `enrolment-${classId}`,
                    matchKey: `key-${classId}`,
                },
            ],
        })),
    };
}
const page = { schemaVersion: 1, records: [], conflicts: [], history: [] };
const localStudent = (classId: string, name: string) => ({
    class_id: classId,
    enrolment_id: `enrolment-${classId}`,
    name,
    code: classId,
    level: "Swimmer 1",
    service_name: "Swimmer 1",
    instructor: "Instructor",
    time: "16:00",
    location: "Pool",
});
const instructorSession = {
    id: "s1",
    session_day: "Monday",
    session_season: "Fall",
    session_year: 2026,
    location: "Pool",
    start_date: "2026-09-07",
    end_date: "2026-10-26",
    weeks: ["2026-09-07"],
};
const supervisorSession = {
    ...instructorSession,
    team_id: "team-1",
    created_by: "creator-1",
    source_locations: ["Pool"],
    session_start_time24: "16:00",
    session_end_time24: null,
    instructors: [{ id: "i1", name: "Fake Teacher" }],
};

let backend: ReturnType<typeof installFakeBackend>;
const identities = (id: string) => `GET /api/sessions/${id}/result-identities`;
const read = (id: string) => `POST /api/sessions/${id}/results/read`;
function expectOpening(classIds: string[]) {
    expect(backend.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
        identities("s1"),
        read("s1"),
    ]);
    expect(backend.calls[1].body).toEqual({ datasetId: "synthetic-dataset", classIds });
    expect(mocks.roster).toHaveBeenCalledExactlyOnceWith({ sessionId: "s1", workspace: mocks.workspace });
}

beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    backend = installFakeBackend();
    for (const id of ["s1", "s2"]) {
        backend.route(identities(id), () => jsonResponse(registry(id)));
        backend.route(read(id), () => jsonResponse(page));
    }
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "user-a" };
    mocks.current.session = supervisorSession;
    mocks.current.loading = false;
    mocks.current.detail = undefined;
    mocks.instructor.session = instructorSession;
    mocks.instructor.sessionId = "s1";
    mocks.instructor.loading = false;
    mocks.instructor.classes = [{ id: "c1" }];
    mocks.workspace.accountId = "user-a";
    mocks.workspace.isLocked = false;
    mocks.workspace.putRoster.mockReset();
    mocks.roster
        .mockReset()
        .mockResolvedValue({
            students: [localStudent("c1", "First swimmer"), localStudent("c2", "Second swimmer")],
        });
});
afterEach(() => vi.unstubAllGlobals());

describe("supervisor results", () => {
    it("requests all authorized classes in one read and joins private names locally", async () => {
        render(<SupervisorResults />);
        fireEvent.click(await screen.findByRole("button", { name: "Attendance and skills" }));
        expect(await screen.findByText("First swimmer")).toBeVisible();
        expect(screen.getByText("Second swimmer")).toBeVisible();
        expectOpening(["c1", "c2"]);
        expect(screen.queryByRole("button", { name: "Claim Handoff" })).toBeNull();
    });

    it("uses a complete session opening without repeating identity or results reads", async () => {
        const takeResults = vi.fn(() => ({ registry: registry("s1"), current: page }));
        mocks.current.detail = { takeResults };
        render(<SupervisorResults />);
        fireEvent.click(await screen.findByRole("button", { name: "Attendance and skills" }));
        expect(await screen.findByText("First swimmer")).toBeVisible();
        expect(takeResults).toHaveBeenCalledTimes(1);
        expect(backend.calls).toEqual([]);
        expect(mocks.roster).toHaveBeenCalledExactlyOnceWith({ sessionId: "s1", workspace: mocks.workspace });
    });

    it("shows a guest notice without reading results or private names", () => {
        mocks.auth.isGuest = true;
        mocks.auth.user = null;
        render(<SupervisorResults />);
        expect(
            screen.getByText("Guest packages are import-only. Sign in to review submitted results."),
        ).toBeVisible();
        expect(backend.calls).toEqual([]);
        expect(mocks.roster).not.toHaveBeenCalled();
    });

    it("shows loading and empty states without mounting the workspace", () => {
        mocks.current.loading = true;
        const { rerender } = render(<SupervisorResults />);
        expect(screen.getByText("Loading session…")).toBeVisible();
        mocks.current.loading = false;
        mocks.current.session = null;
        rerender(<SupervisorResults />);
        expect(screen.getByText("Select a session to view results.")).toBeVisible();
        expect(backend.calls).toEqual([]);
        expect(mocks.roster).not.toHaveBeenCalled();
    });
});

describe("instructor attendance and results", () => {
    it("renders the instructor session selector from the Attendance route regardless of page title", () => {
        mocks.instructor.session = undefined;
        mocks.instructor.sessionId = "";
        const { rerender } = render(<Attendance title="Attendance" />);
        expect(
            screen.getByText("Select an instructor session to view attendance and results."),
        ).toBeVisible();
        rerender(<Attendance title="Something else" />);
        expect(
            screen.getByText("Select an instructor session to view attendance and results."),
        ).toBeVisible();
        expect(backend.calls).toEqual([]);
    });

    it("restricts the read and private names to assigned classes and removes revoked names without another request", async () => {
        const { rerender } = render(<InstructorResults />);
        expect(await screen.findByText("First swimmer")).toBeVisible();
        expect(screen.queryByText("Second swimmer")).toBeNull();
        expect(screen.getByLabelText("Handoff Reference Code")).toBeEnabled();
        expectOpening(["c1"]);
        mocks.instructor.classes = [];
        rerender(<InstructorResults />);
        expect(screen.queryByText("First swimmer")).toBeNull();
        expectOpening(["c1"]);
    });

    it("reopens results with the roster saved by an encrypted handoff", async () => {
        const key = "a1".repeat(32);
        const ciphertext = await encryptHandoffPayload(key, "handoff", {
            version: 1,
            session_id: "s1",
            classes: [
                {
                    class_id: "c1",
                    code: "001",
                    level: "Swimmer 1",
                    students: [{ enrolment_id: "enrolment-c1", name: "Claimed swimmer", level: "Swimmer 1" }],
                },
            ],
        });
        backend.route("POST /api/handoffs/claim", () =>
            jsonResponse({ handoff_id: "handoff", content_key: key }),
        );
        backend.route("GET /api/handoffs/handoff/content", () => jsonResponse({ ciphertext }));
        mocks.roster.mockResolvedValue(null);
        mocks.workspace.putRoster.mockImplementation(async (_id, value) => {
            mocks.roster.mockResolvedValue(value);
        });
        render(<InstructorResults />);
        expect(
            await screen.findByText("Import or receive this session’s roster to view names."),
        ).toBeVisible();
        fireEvent.change(screen.getByLabelText("Handoff Reference Code"), {
            target: { value: "b2".repeat(32) },
        });
        fireEvent.click(screen.getByRole("button", { name: "Claim Handoff" }));
        expect(await screen.findByText("Claimed swimmer")).toBeVisible();
        expect(mocks.workspace.putRoster).toHaveBeenCalledExactlyOnceWith(
            "c1",
            expect.objectContaining({ sessionId: "s1", handoffId: "handoff" }),
        );
        expect(backend.callsTo(identities("s1"))).toHaveLength(2);
        expect(backend.callsTo(read("s1")).map((call) => call.body)).toEqual(
            Array(2).fill({ datasetId: "synthetic-dataset", classIds: ["c1"] }),
        );
        expect(JSON.stringify(backend.calls)).not.toContain("Claimed swimmer");
    });

    it("keeps a locked workspace closed even when an instructor session is selected", () => {
        mocks.workspace.isLocked = true;
        render(<InstructorResults />);
        expect(screen.getByText("Attendance and results are currently unavailable.")).toBeVisible();
        expect(screen.getByLabelText("Handoff Reference Code")).toBeDisabled();
        expect(backend.calls).toEqual([]);
        expect(mocks.roster).not.toHaveBeenCalled();
    });

    it("shows loading and empty states without mounting the workspace", () => {
        mocks.instructor.loading = true;
        const { rerender } = render(<InstructorResults />);
        expect(screen.getByText("Loading session…")).toBeVisible();
        mocks.instructor.loading = false;
        mocks.instructor.session = undefined;
        mocks.instructor.sessionId = "";
        rerender(<InstructorResults />);
        expect(
            screen.getByText("Select an instructor session to view attendance and results."),
        ).toBeVisible();
        expect(backend.calls).toEqual([]);
        expect(mocks.roster).not.toHaveBeenCalled();
    });
});

describe.each([
    ["instructor", InstructorResults],
    ["supervisor", SupervisorResults],
] as const)("%s workspace identity", (role, Entry) => {
    it("reuses the same identity, reloads after account or session changes and drops a late private roster", async () => {
        const delayed = gate<{ students: ReturnType<typeof localStudent>[] }>();
        mocks.roster.mockReturnValueOnce(delayed.promise);
        const { rerender } = render(<Entry />);
        await waitFor(() => expect(mocks.roster).toHaveBeenCalledTimes(1));
        mocks.auth.user = { id: "user-a" };
        rerender(<Entry />);
        expect(backend.callsTo(identities("s1"))).toHaveLength(1);
        mocks.auth.user = { id: "user-b" };
        mocks.workspace.accountId = "user-b";
        rerender(<Entry />);
        if (role === "supervisor") {
            fireEvent.click(await screen.findByRole("button", { name: "Attendance and skills" }));
        }
        expect(await screen.findByText("First swimmer")).toBeVisible();
        expect(backend.callsTo(identities("s1"))).toHaveLength(2);
        await act(async () => delayed.release({ students: [localStudent("c1", "Old account swimmer")] }));
        expect(screen.queryByText("Old account swimmer")).toBeNull();
        expect(screen.getByText("First swimmer")).toBeVisible();
        mocks.current.session = { ...supervisorSession, id: "s2" };
        mocks.instructor.sessionId = "s2";
        mocks.instructor.session = { ...instructorSession, id: "s2" };
        rerender(<Entry />);
        await waitFor(() =>
            expect(mocks.roster).toHaveBeenLastCalledWith({ sessionId: "s2", workspace: mocks.workspace }),
        );
        expect(backend.callsTo(identities("s2"))).toHaveLength(1);
        expect(backend.callsTo(read("s2"))).toHaveLength(1);
    });
});

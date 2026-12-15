import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SchematicPage from "./Schematic.component";
import {
    buildSchematicLayoutV2,
    resolveStoredLayoutFromV2,
} from "./utils/layoutV2";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accountCapabilities";

const mocks = vi.hoisted(() => ({
    auth: {
        user: { id: "user-sup-1" },
        capabilities: {
            accountId: "user-sup-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            staffLinked: true,
        } as AccountCapabilities,
        workflowCapabilities: { instructor: false, supervisor: true },
        accountType: null,
        loading: false,
    },
    mine: vi.fn(),
    current: vi.fn(),
    getSchematic: vi.fn(),
    saveSchematic: vi.fn(),
    showAppNotice: vi.fn(),
}));

vi.mock("../../../app/AuthContext", () => ({
    useAuth: () => mocks.auth,
}));

vi.mock("../../../lib/serverApi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/serverApi")>();
    return {
        ...actual,
        sessionsApi: {
            ...actual.sessionsApi,
            mine: mocks.mine,
            current: mocks.current,
        },
    };
});

vi.mock("../../../lib/api/schematicsV2", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/api/schematicsV2")>();
    return {
        ...actual,
        schematicsV2Api: {
            ...actual.schematicsV2Api,
            get: mocks.getSchematic,
            save: mocks.saveSchematic,
        },
    };
});

vi.mock("../../../lib/browser/appNotice", () => ({
    showAppNotice: mocks.showAppNotice,
}));

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const INSTRUCTOR_ID = "22222222-2222-4222-8222-222222222222";
const CLASS_ID_1 = "33333333-3333-4333-8333-333333333333";
const CLASS_ID_2 = "44444444-4444-4444-8444-444444444444";

const baseSession = {
    id: SESSION_ID,
    program_id: SWIMMING,
    centre_id: "55555555-5555-4555-8555-555555555555",
    centre_name: "Centennial Pool",
    team_id: null,
    season: "Fall",
    year: 2026,
    weekday: 1,
    start_date: "2026-09-14",
    end_date: "2026-12-07",
    start_time: "16:00:00",
    end_time: "18:00:00",
    revision: 1,
    access: "responsible",
};

const sessionInstructors = [
    {
        id: INSTRUCTOR_ID,
        session_id: SESSION_ID,
        display_name: "Coach Secret Name",
        position: 0,
        active: true,
        account_id: null,
    },
];

const sessionClasses = [
    {
        id: CLASS_ID_1,
        session_id: SESSION_ID,
        code: "91001",
        level: "Splash 1",
        session_instructor_id: INSTRUCTOR_ID,
        start_time: "16:00:00",
        end_time: "16:30:00",
        active: true,
    },
    {
        id: CLASS_ID_2,
        session_id: SESSION_ID,
        code: "91002",
        level: "Kicks 2",
        session_instructor_id: INSTRUCTOR_ID,
        start_time: "16:30:00",
        end_time: "17:00:00",
        active: true,
    },
];

beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth = {
        user: { id: "user-sup-1" },
        capabilities: {
            accountId: "user-sup-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: SWIMMING }],
            staffLinked: true,
        },
        workflowCapabilities: { instructor: false, supervisor: true },
        accountType: null,
        loading: false,
    };
    mocks.mine.mockResolvedValue({
        sessions: [baseSession],
        centres: [{ id: baseSession.centre_id, name: "Centennial Pool" }],
    });
    mocks.current.mockResolvedValue({
        session: baseSession,
        access: { mode: "responsible" },
        instructors: sessionInstructors,
        classes: sessionClasses,
        pools: [],
    });
    mocks.getSchematic.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Schematic v2 layout helpers", () => {
    it("serializes strictly ID-only layout with zero names or class codes and omits unassigned instructorId", () => {
        const layout = buildSchematicLayoutV2({
            columns: [
                [
                    {
                        code: "91001",
                        level: "Splash 1",
                        runningTime: 30,
                        startTime: "16:00",
                        endTime: "16:30",
                        startMinutes: 960,
                        endMinutes: 990,
                        studentCount: 4,
                    },
                ],
                [
                    {
                        code: "91002",
                        level: "Kicks 2",
                        runningTime: 30,
                        startTime: "16:30",
                        endTime: "17:00",
                        startMinutes: 990,
                        endMinutes: 1020,
                        studentCount: 5,
                    },
                ],
            ],
            instructorIds: [INSTRUCTOR_ID, null],
            classes: sessionClasses,
            instructors: sessionInstructors,
            spaces: [
                {
                    id: "66666666-6666-4666-8666-666666666666",
                    kind: "lane",
                    x: 10,
                    y: 20,
                    w: 100,
                    h: 50,
                    classId: CLASS_ID_1,
                    instructorId: INSTRUCTOR_ID,
                },
            ],
            cover: true,
        });

        expect(layout).toEqual({
            version: 1,
            cover: true,
            assignments: [
                {
                    instructorId: INSTRUCTOR_ID,
                    classIds: [CLASS_ID_1],
                    lane: 0,
                    order: 0,
                },
                {
                    classIds: [CLASS_ID_2],
                    lane: 1,
                    order: 1,
                },
            ],
            spaces: [
                {
                    id: "66666666-6666-4666-8666-666666666666",
                    kind: "lane",
                    x: 10,
                    y: 20,
                    w: 100,
                    h: 50,
                    classId: CLASS_ID_1,
                    instructorId: INSTRUCTOR_ID,
                },
            ],
        });
        expect("instructorId" in layout.assignments[1]).toBe(false);
        const serialized = JSON.stringify(layout);
        expect(serialized).not.toContain("Coach Secret Name");
        expect(serialized).not.toContain("91001");
        expect(serialized).not.toContain("91002");
        expect(serialized).not.toContain("Splash 1");
    });

    it("resolves instructor display names and class codes at render time from loaded session entities", () => {
        const stored = resolveStoredLayoutFromV2(
            {
                version: 1,
                assignments: [
                    {
                        instructorId: INSTRUCTOR_ID,
                        classIds: [CLASS_ID_2, CLASS_ID_1],
                        lane: 0,
                        order: 0,
                    },
                ],
                spaces: [],
            },
            sessionClasses,
            sessionInstructors,
        );
        expect(stored).toEqual({
            instructorIds: [INSTRUCTOR_ID],
            instructors: ["Coach Secret Name"],
            codes: ["91002,91001"],
        });
    });
});

describe("Schematic v2 component", () => {
    it("resolves names/codes at render time, saves ID-only payload with expected_revision=0 then revision=2, and handles 409 conflict with reload", async () => {
        const user = userEvent.setup();
        mocks.saveSchematic
            .mockResolvedValueOnce({
                session_id: SESSION_ID,
                revision: 2,
                data: {
                    version: 1,
                    cover: false,
                    assignments: [
                        {
                            instructorId: INSTRUCTOR_ID,
                            classIds: [CLASS_ID_1, CLASS_ID_2],
                            lane: 0,
                            order: 0,
                        },
                    ],
                    spaces: [],
                },
            })
            .mockRejectedValueOnce(
                Object.assign(new Error("stale revision"), { status: 409 }),
            );

        render(
            <MemoryRouter>
                <SchematicPage />
            </MemoryRouter>,
        );

        expect(await screen.findByText(/Splash 1/)).toBeInTheDocument();
        expect(screen.getByDisplayValue("Coach Secret Name")).toHaveValue(INSTRUCTOR_ID);
        expect(screen.getByText("Revision 0")).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Save Schedule" }));

        await waitFor(() => expect(mocks.saveSchematic).toHaveBeenCalledTimes(1));
        const [savedSessionId, savedBody] = mocks.saveSchematic.mock.calls[0];
        expect(savedSessionId).toBe(SESSION_ID);
        expect(savedBody.expected_revision).toBe(0);
        expect(JSON.stringify(savedBody.data)).not.toContain("Coach Secret Name");
        expect(JSON.stringify(savedBody.data)).not.toContain("91001");
        expect(savedBody.data.assignments[0]).toEqual({
            instructorId: INSTRUCTOR_ID,
            classIds: [CLASS_ID_1, CLASS_ID_2],
            lane: 0,
            order: 0,
        });
        expect(await screen.findByText("Revision 2")).toBeInTheDocument();

        // Trigger a 409 conflict on next save
        await user.click(screen.getByRole("button", { name: "Save Schedule" }));
        expect(
            await screen.findByText(/Schematic was updated elsewhere/i),
        ).toBeInTheDocument();

        // Reload schematic button fetches fresh revision
        mocks.getSchematic.mockResolvedValueOnce({
            session_id: SESSION_ID,
            revision: 5,
            data: {
                version: 1,
                cover: false,
                assignments: [
                    {
                        instructorId: INSTRUCTOR_ID,
                        classIds: [CLASS_ID_1, CLASS_ID_2],
                        lane: 0,
                        order: 0,
                    },
                ],
                spaces: [],
            },
        });
        await user.click(screen.getByRole("button", { name: "Reload schematic" }));
        expect(await screen.findByText("Revision 5")).toBeInTheDocument();
    });

    it("renders read-only view and hides save/edit controls for linked instructors", async () => {
        mocks.auth = {
            user: { id: "user-inst-1" },
            capabilities: {
                accountId: "user-inst-1",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: true,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
            accountType: null,
            loading: false,
        };
        mocks.current.mockResolvedValue({
            session: { ...baseSession, access: "linked" },
            access: { mode: "linked" },
            instructors: sessionInstructors,
            classes: sessionClasses,
            pools: [],
        });
        mocks.getSchematic.mockResolvedValue({
            session_id: SESSION_ID,
            revision: 3,
            data: {
                version: 1,
                assignments: [
                    {
                        instructorId: INSTRUCTOR_ID,
                        classIds: [CLASS_ID_1],
                        lane: 0,
                        order: 0,
                    },
                ],
                spaces: [],
            },
        });

        render(
            <MemoryRouter>
                <SchematicPage />
            </MemoryRouter>,
        );

        expect(await screen.findByText(/Read-only view/i)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Save Schedule" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Add column" })).toBeNull();
    });
});

describe("schematicsV2Api HTTP contract", () => {
    it("sends list, get, and expected_revision save requests to /api/schematics", async () => {
        const { schematicsV2Api } = await vi.importActual<
            typeof import("../../../lib/api/schematicsV2")
        >("../../../lib/api/schematicsV2");
        const fetchMock = vi.fn().mockImplementation(
            async () =>
                new Response(
                    JSON.stringify({
                        session_id: SESSION_ID,
                        revision: 1,
                        data: { version: 1, assignments: [], spaces: [] },
                    }),
                    { status: 200, headers: { "Content-Type": "application/json" } },
                ),
        );
        vi.stubGlobal("fetch", fetchMock);

        await schematicsV2Api.list([SESSION_ID, "s2"]);
        expect(fetchMock).toHaveBeenLastCalledWith(
            `/api/schematics?sessionIds=${encodeURIComponent(`${SESSION_ID},s2`)}`,
            expect.objectContaining({ credentials: "include" }),
        );

        await schematicsV2Api.get(SESSION_ID);
        expect(fetchMock).toHaveBeenLastCalledWith(
            `/api/schematics/${SESSION_ID}`,
            expect.objectContaining({ credentials: "include" }),
        );

        await schematicsV2Api.save(SESSION_ID, {
            data: { version: 1, assignments: [], spaces: [] },
            expected_revision: 0,
        });
        expect(fetchMock).toHaveBeenLastCalledWith(
            `/api/schematics/${SESSION_ID}`,
            expect.objectContaining({
                method: "PUT",
                credentials: "include",
                body: JSON.stringify({
                    data: { version: 1, assignments: [], spaces: [] },
                    expected_revision: 0,
                }),
            }),
        );
        vi.unstubAllGlobals();
    });
});

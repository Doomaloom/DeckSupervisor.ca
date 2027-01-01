import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClassCountsContext, countEnrolled } from "../../../shared/rosters/classCounts";
import SwimmingSchematic from "./SwimmingSchematic";
import SchematicPage from "./Schematic.component";
import {
    buildSchematicLayout,
    coursesFromSwimmingClasses,
    findInstructorOverlaps,
    resolveStoredLayout,
} from "./utils/sessionLayout";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";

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
    selected: "11111111-1111-4111-8111-111111111111",
    mine: vi.fn(),
    current: vi.fn(),
    getSchematic: vi.fn(),
    saveSchematic: vi.fn(),
    showAppNotice: vi.fn(),
}));

vi.mock("./useSelectedSession", () => ({ useSelectedSession: () => mocks.selected }));
vi.mock("../../../app/providers/AuthContext", () => ({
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
        schematicsApi: {
            ...actual.schematicsApi,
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
    mocks.selected = SESSION_ID;
    mocks.saveSchematic.mockResolvedValue(undefined);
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

describe("Schematic layout helpers", () => {
    it("serializes strictly ID-only layout with zero names or class codes and omits unassigned instructorId", () => {
        const layout = buildSchematicLayout({
            columns: [
                [
                    {
                        classId: CLASS_ID_1,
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
                        classId: CLASS_ID_2,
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

    it("resolves instructor display names and retains class IDs at render time from loaded session entities", () => {
        const stored = resolveStoredLayout(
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
            classIds: [[CLASS_ID_2, CLASS_ID_1]],
        });
    });
});

describe("Schematic component", () => {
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
        expect(screen.queryByText("Revision 0")).toBeNull();
        expect(screen.queryByText("Responsible")).toBeNull();
        expect(screen.queryByLabelText("Include cover page")).toBeNull();

        await user.click(screen.getByRole("button", { name: "Save Schedule" }));

        await waitFor(() => expect(mocks.saveSchematic).toHaveBeenCalledTimes(1));
        const [savedSessionId, savedBody] = mocks.saveSchematic.mock.calls[0];
        expect(savedSessionId).toBe(SESSION_ID);
        expect(savedBody.expected_revision).toBe(0);
        expect(savedBody.data.cover).toBe(false);
        expect(JSON.stringify(savedBody.data)).not.toContain("Coach Secret Name");
        expect(JSON.stringify(savedBody.data)).not.toContain("91001");
        expect(savedBody.data.assignments[0]).toEqual({
            instructorId: INSTRUCTOR_ID,
            classIds: [CLASS_ID_1, CLASS_ID_2],
            lane: 0,
            order: 0,
        });
        expect(await screen.findByText("Schematic saved.")).toBeInTheDocument();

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
        await user.click(await screen.findByText("Save Schedule"));
        expect(mocks.saveSchematic.mock.calls.map(([, body]) => body.expected_revision)).toEqual([0, 2, 5]);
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

const SECOND_ID = "77777777-7777-4777-8777-777777777777";
const secondInstructor = { ...sessionInstructors[0], id: SECOND_ID };

it.each(["session", "layout"])("ignores a late %s read when the account changes", async pending => {
    let release!: (value: unknown) => void;
    const first = new Promise(resolve => { release = resolve; });
    const previous = {
        session: baseSession, access: { mode: "responsible" },
        instructors: sessionInstructors, classes: sessionClasses,
    };
    const oldLayout = { session_id: SESSION_ID, revision: 5, data: { version: 1, assignments: [], spaces: [] } };
    mocks.current.mockReturnValueOnce(pending === "session" ? first : Promise.resolve(previous));
    mocks.getSchematic.mockReturnValueOnce(pending === "layout" ? first : Promise.resolve(oldLayout));
    const page = () => <MemoryRouter><SchematicPage /></MemoryRouter>;
    const view = render(page());
    await waitFor(() => expect(mocks.current).toHaveBeenCalledTimes(1));
    const signal = mocks.current.mock.calls[0][1];

    mocks.auth = {
        ...mocks.auth, user: { id: "other" }, capabilities: { ...mocks.auth.capabilities, accountId: "other" },
    };
    mocks.selected = SECOND_ID;
    mocks.current.mockResolvedValueOnce({
        session: { ...baseSession, id: SECOND_ID }, access: { mode: "responsible" },
        instructors: [], classes: [{ ...sessionClasses[0], session_id: SECOND_ID, code: "NEW", session_instructor_id: null }],
    });
    view.rerender(page());
    expect(signal.aborted).toBe(true);
    await screen.findByText("NEW");
    await act(async () => release(pending === "session" ? previous : oldLayout));
    expect(screen.queryByText("91001")).toBeNull();
    expect(screen.queryByDisplayValue("Coach Secret Name")).toBeNull();
    expect(screen.getByText("NEW")).toBeVisible();
    expect(mocks.mine).not.toHaveBeenCalled();
    expect(mocks.getSchematic.mock.calls).toEqual([[SESSION_ID], [SECOND_ID]]);
});

it("keeps assignment gaps visible and saves instructor changes without the inline access warning", async () => {
    mocks.saveSchematic.mockResolvedValueOnce({});
    mocks.current.mockResolvedValueOnce({
        session: baseSession,
        access: { mode: "responsible" },
        instructors: [...sessionInstructors, secondInstructor],
        classes: sessionClasses,
    });
    mocks.getSchematic.mockRejectedValueOnce({ status: 404 });
    render(<MemoryRouter>
        <SwimmingSchematic sessionId={SESSION_ID} userId={mocks.auth.user.id}
            capabilities={mocks.auth.capabilities} workflowCapabilities={mocks.auth.workflowCapabilities} />
    </MemoryRouter>);
    const select = await screen.findByRole("combobox");
    fireEvent.change(select, { target: { value: "" } });
    expect(screen.getByText(/Existing teaching assignments/)).toBeVisible();
    fireEvent.change(select, { target: { value: SECOND_ID } });
    expect(screen.queryByText(/Saving will change teaching assignments/)).toBeNull();
    fireEvent.click(screen.getByText("Save Schedule"));
    expect(mocks.saveSchematic).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({
        expected_session_revision: baseSession.revision,
        classes: sessionClasses.map(() => expect.objectContaining({ session_instructor_id: SECOND_ID })),
    }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify the saved assignments");
});

function renderBoard(classes = sessionClasses) {
    mocks.current.mockImplementation(async (id) => ({
        session: { ...baseSession, id },
        access: { mode: "responsible" },
        instructors: [...sessionInstructors, secondInstructor],
        classes,
    }));
    return render(<MemoryRouter>
        <SwimmingSchematic userId={mocks.auth.user.id} capabilities={mocks.auth.capabilities}
            workflowCapabilities={mocks.auth.workflowCapabilities} />
    </MemoryRouter>);
}

function dragToColumn(code: string, index: number) {
    const tile = screen.getByText(code).closest("[data-course-key]")!;
    const target = document.querySelector(`[data-schematic-column="${index}"]`);
    Object.assign(tile, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => false,
        showPopover: vi.fn(),
        hidePopover: vi.fn(),
    });
    const original = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => target);
    try {
        const pointer = { pointerId: 1, isPrimary: true, button: 0 };
        fireEvent.pointerDown(tile, pointer);
        fireEvent.pointerMove(window, { ...pointer, clientX: 50 });
        fireEvent.pointerUp(window, { ...pointer, clientX: 50 });
    } finally {
        document.elementFromPoint = original;
    }
}

describe("Schematic board persistence", () => {
    it.each(["success", "conflict", "failure", "return to A"])(
        "ignores an obsolete save after session changes (%s)",
        async (result) => {
            mocks.mine.mockResolvedValue({ sessions: [baseSession, { ...baseSession, id: SECOND_ID }] });
            mocks.getSchematic.mockRejectedValueOnce({ status: 404 }).mockResolvedValue({
                revision: 7,
                data: { version: 1, assignments: [], spaces: [], cover: true },
            });
            let finish!: () => void;
            mocks.saveSchematic.mockImplementationOnce(() => new Promise((resolve, reject) => {
                finish = () => {
                    if (result === "conflict") reject({ status: 409 });
                    else if (result === "failure") reject(new Error("old error"));
                    else resolve({ revision: 23, data: { assignments: [], cover: false } });
                };
            }));
            renderBoard();
            fireEvent.click(await screen.findByText("Save Schedule"));
            fireEvent.change(screen.getByLabelText("Session"), { target: { value: SECOND_ID } });
            await screen.findByText("Save Schedule");
            if (result === "return to A") {
                fireEvent.change(screen.getByLabelText("Session"), { target: { value: SESSION_ID } });
                await screen.findByText("Save Schedule");
            }
            let finishCurrent!: () => void;
            mocks.saveSchematic.mockImplementationOnce(() => new Promise<void>((resolve) => {
                finishCurrent = resolve;
            }));
            fireEvent.click(screen.getByText("Save Schedule"));
            await act(async () => finish());
            expect(screen.getByText("Saving...")).toBeDisabled();
            expect(screen.queryByRole("alert")).toBeNull();
            expect(mocks.showAppNotice).not.toHaveBeenCalled();
            expect(mocks.saveSchematic).toHaveBeenLastCalledWith(
                result === "return to A" ? SESSION_ID : SECOND_ID,
                expect.objectContaining({
                    expected_revision: 7,
                    data: expect.objectContaining({ cover: true, assignments: [
                        { instructorId: INSTRUCTOR_ID, classIds: [CLASS_ID_1, CLASS_ID_2], lane: 0, order: 0 },
                    ] }),
                }),
            );
            await act(async () => finishCurrent());
            expect(screen.getByText("Schematic saved.")).toBeInTheDocument();
        },
    );

    it("keeps 0123 and 123 distinct through grouping, selection, swap, save and reload", async () => {
        const classes = [
            { ...sessionClasses[0], code: "0123" },
            { ...sessionClasses[1], code: "123", session_instructor_id: SECOND_ID },
        ];
        const board = renderBoard(classes);
        const columnOf = (code: string) =>
            screen.getByText(code).closest("[data-schematic-column]")?.getAttribute("data-schematic-column");
        fireEvent.click(await screen.findByText("0123"));
        expect(columnOf("0123")).toBe("0");
        expect(columnOf("123")).toBe("1");
        dragToColumn("0123", 1);
        dragToColumn("123", 0);
        fireEvent.click(screen.getByText("Save Schedule"));
        const { data } = mocks.saveSchematic.mock.calls[0][1];
        expect(data.assignments).toEqual([
            { lane: 0, order: 0, instructorId: INSTRUCTOR_ID, classIds: [CLASS_ID_2] },
            { lane: 1, order: 1, instructorId: SECOND_ID, classIds: [CLASS_ID_1] },
        ]);
        await screen.findByText("Schematic saved.");
        board.unmount();
        mocks.getSchematic.mockResolvedValue({ revision: 1, data });
        renderBoard(classes);
        await screen.findByText("0123");
        expect(columnOf("0123")).toBe("1");
        expect(columnOf("123")).toBe("0");
    });

    it("warns on overlapping instructor IDs after selection, reload and drag without blocking save", async () => {
        const classes = [
            sessionClasses[0],
            { ...sessionClasses[1], session_instructor_id: SECOND_ID, start_time: "16:15" },
        ];
        const board = renderBoard(classes);
        await screen.findByText("91002");
        const warnings = () => screen.queryAllByTitle("Instructor has overlapping classes");
        expect(warnings()).toHaveLength(0);
        const select = screen.getAllByRole("combobox")[2];
        fireEvent.change(select, { target: { value: INSTRUCTOR_ID } });
        expect(warnings()).toHaveLength(2);
        expect(screen.getByText(/overlapping classes.*91001, 91002/)).toBeInTheDocument();
        fireEvent.click(screen.getByText("Save Schedule"));
        await screen.findByText("Schematic saved.");
        board.unmount();
        mocks.getSchematic.mockResolvedValue({ revision: 1, data: mocks.saveSchematic.mock.calls[0][1].data });
        renderBoard(classes);
        await screen.findByText("91002");
        expect(warnings()).toHaveLength(2);
        fireEvent.click(screen.getByText("Add column"));
        dragToColumn("91002", 2);
        expect(warnings()).toHaveLength(0);
        dragToColumn("91002", 1);
        expect(warnings()).toHaveLength(2);
        fireEvent.change(screen.getAllByRole("combobox")[2], { target: { value: "" } });
        expect(warnings()).toHaveLength(0);
    });

    it("allows adjacent classes and ignores simultaneous unassigned classes", () => {
        const [a, b] = coursesFromSwimmingClasses(sessionClasses);
        expect(findInstructorOverlaps([[a], [b]], [INSTRUCTOR_ID, INSTRUCTOR_ID]).size).toBe(0);
        expect(findInstructorOverlaps([[a], [{ ...a }]], [null, null]).size).toBe(0);
    });

    it("preserves 51 classes and saves all after moving one to another column", async () => {
        const classes = Array.from({ length: 51 }, (_, i) => ({
            ...sessionClasses[0],
            id: CLASS_ID_1.slice(0, -3) + String(i).padStart(3, "0"),
            code: String(1000 + i),
        }));
        renderBoard(classes);
        await screen.findByText("1000");
        fireEvent.click(screen.getByText("Add column"));
        fireEvent.click(screen.getByText("Save Schedule"));
        expect(screen.getByRole("alert")).toHaveTextContent(/Column 1 has 51.*50/);
        expect(mocks.saveSchematic).not.toHaveBeenCalled();
        expect(screen.queryByText("Unsaved changes")).toBeNull();
        dragToColumn("1050", 1);
        fireEvent.click(screen.getByText("Save Schedule"));
        await screen.findByText("Schematic saved.");
        expect(mocks.saveSchematic.mock.calls[0][1].data.assignments).toEqual([
            { lane: 0, order: 0, instructorId: INSTRUCTOR_ID, classIds: classes.slice(0, 50).map((c) => c.id) },
            { lane: 1, order: 1, classIds: [classes[50].id] },
        ]);
    });

    it("rejects 201 columns and saves the full 200 after correction", async () => {
        const assignments = Array.from({ length: 200 }, (_, i) => ({
            lane: i, order: i, classIds: i === 0 ? [CLASS_ID_1, CLASS_ID_2] : [],
        }));
        mocks.getSchematic.mockResolvedValue({ revision: 4, data: { version: 1, assignments, spaces: [] } });
        renderBoard();
        await screen.findByText("91001");
        fireEvent.click(screen.getByText("Add column"));
        fireEvent.click(screen.getByText("Save Schedule"));
        expect(screen.getByRole("alert")).toHaveTextContent(/200 columns/);
        expect(mocks.saveSchematic).not.toHaveBeenCalled();
        expect(screen.queryByText("Unsaved changes")).toBeNull();
        fireEvent.click(screen.getByLabelText("Delete empty column 201"));
        fireEvent.click(screen.getByText("Save Schedule"));
        await screen.findByText("Schematic saved.");
        expect(mocks.saveSchematic.mock.calls[0][1].data.assignments).toEqual(assignments);
    });
});

it("displays enrolled counts by class without rebuilding unsaved columns", async () => {
    const board = (counts: ReadonlyMap<string, number>) => <MemoryRouter>
        <ClassCountsContext.Provider value={counts}><SchematicPage /></ClassCountsContext.Provider>
    </MemoryRouter>;
    const counts = countEnrolled([
        { class_id: CLASS_ID_1, waitlist: false }, { class_id: CLASS_ID_1, waitlist: false },
        { class_id: CLASS_ID_1, waitlist: true }, { class_id: CLASS_ID_2, waitlist: false },
        { waitlist: false },
    ]);
    const view = render(board(counts));
    const card = (code: string) => screen.getByText(code).closest("[data-course-key]");
    await screen.findByText("91001");
    expect(card("91001")).toHaveTextContent("2 of");
    expect(card("91002")).toHaveTextContent("1 of");
    fireEvent.click(screen.getByText("Add column"));
    view.rerender(board(new Map([[CLASS_ID_1, 3]])));
    expect(card("91001")).toHaveTextContent("3 of");
    expect(card("91002")).toHaveTextContent("0 of");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.getByLabelText("Delete empty column 2")).toBeVisible();
    expect(mocks.saveSchematic).not.toHaveBeenCalled();
});

describe("confirmed full-time locks", () => {
    const locked = { ...sessionClasses[0], requested_instructor_label: " alex   lee " };
    const alex = { ...secondInstructor, display_name: "Alex Lee" };
    const stale = {
        revision: 4,
        data: { version: 1, spaces: [], assignments: [
            { lane: 0, order: 0, classIds: [CLASS_ID_1, CLASS_ID_2], instructorId: INSTRUCTOR_ID },
        ] },
    };
    function open(instructors = [...sessionInstructors, alex]) {
        mocks.current.mockResolvedValueOnce({
            session: baseSession, access: { mode: "responsible" },
            instructors, classes: [locked, sessionClasses[1]],
        });
        return render(<MemoryRouter>
            <SwimmingSchematic sessionId={SESSION_ID} userId={mocks.auth.user.id}
                capabilities={mocks.auth.capabilities} workflowCapabilities={mocks.auth.workflowCapabilities} />
        </MemoryRouter>);
    }

    it.each(["initial", "stored"])("corrects a conflicting %s column, blocks dragging and preserves the lock after saving", async source => {
        if (source === "stored") mocks.getSchematic.mockResolvedValueOnce(stale);
        mocks.saveSchematic.mockResolvedValueOnce({
            session_revision: 2,
            classes: [{ ...sessionClasses[0], session_instructor_id: SECOND_ID }, sessionClasses[1]],
        });
        open();
        const badge = await screen.findByText("Locked: Alex Lee");
        expect(badge.closest("[data-schematic-column]")?.querySelector("select")).toBeNull();
        expect(screen.getByRole("combobox")).toHaveValue(INSTRUCTOR_ID);
        dragToColumn(locked.code, 0);
        fireEvent.click(screen.getByText("Save Schedule"));
        await screen.findByText("Schematic saved.");
        expect(mocks.saveSchematic).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({
            data: expect.objectContaining({ assignments: [
                expect.objectContaining({ instructorId: INSTRUCTOR_ID, classIds: [CLASS_ID_2] }),
                expect.objectContaining({ instructorId: SECOND_ID, classIds: [CLASS_ID_1] }),
            ] }),
            classes: [
                expect.objectContaining({ session_instructor_id: SECOND_ID }),
                expect.objectContaining({ session_instructor_id: INSTRUCTOR_ID }),
            ],
        }));
        expect(screen.getByText("Locked: Alex Lee")).toBeVisible();
    });

    it.each(["missing", "ambiguous"])("keeps a %s instructor locked and prevents saving", async problem => {
        mocks.getSchematic.mockResolvedValueOnce(stale);
        open(problem === "missing" ? sessionInstructors : [alex, { ...sessionInstructors[0], display_name: "ALEX LEE" }]);
        const badge = await screen.findByText(/Locked: alex lee/i);
        expect(badge.closest("[data-schematic-column]")?.querySelector("select")).toBeNull();
        expect(screen.getByRole("alert")).toHaveTextContent("missing or duplicate name");
        expect(screen.getByText("Save Schedule")).toBeDisabled();
        expect(mocks.saveSchematic).not.toHaveBeenCalled();
    });

    it("rejects a dropped or reassigned lock even when a caller strips the course flags", () => {
        const columns = [coursesFromSwimmingClasses(sessionClasses)];
        const args = { classes: [locked, sessionClasses[1]], instructors: [...sessionInstructors, alex] };
        expect(() => buildSchematicLayout({ ...args, columns, instructorIds: [INSTRUCTOR_ID] })).toThrow(/must stay/);
        expect(() => buildSchematicLayout({ ...args, columns: [], instructorIds: [] })).toThrow(/must stay/);
    });
});

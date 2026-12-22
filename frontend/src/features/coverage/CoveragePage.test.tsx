import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customRender } from "../../test/render";
import CoveragePage from "./CoveragePage";
import type {
    CoverageHistoryEntry,
    CoverageMineItem,
    SessionShiftsResponse,
} from "../../lib/serverApi";

const mocks = vi.hoisted(() => ({
    useAuth: vi.fn(),
    sessionsMine: vi.fn(),
    instructorSessions: vi.fn(),
    coverageMine: vi.fn(),
    sessionShifts: vi.fn(),
    materialiseShifts: vi.fn(),
    cancelShift: vi.fn(),
    offer: vi.fn(),
    accept: vi.fn(),
    decline: vi.fn(),
    cancel: vi.fn(),
    revoke: vi.fn(),
    history: vi.fn(),
    vacancies: vi.fn(),
}));

vi.mock("../../app/providers/AuthContext", () => ({
    useAuth: mocks.useAuth,
}));

vi.mock("../../lib/serverApi", async () => {
    const actual = await vi.importActual<typeof import("../../lib/serverApi")>(
        "../../lib/serverApi",
    );
    return {
        ...actual,
        fetchInstructorSessions: mocks.instructorSessions,
        sessionsApi: {
            ...actual.sessionsApi,
            mine: mocks.sessionsMine,
        },
        coverageApi: {
            mine: mocks.coverageMine,
            sessionShifts: mocks.sessionShifts,
            materialiseShifts: mocks.materialiseShifts,
            cancelShift: mocks.cancelShift,
            offer: mocks.offer,
            accept: mocks.accept,
            decline: mocks.decline,
            cancel: mocks.cancel,
            revoke: mocks.revoke,
            history: mocks.history,
            vacancies: mocks.vacancies,
        },
    };
});

const SWIMMING = "00000000-0000-0000-0000-000000005001";

function makeAuth(
    userId: string,
    role: "instructor" | "supervisor" = "instructor",
) {
    return {
        user: { id: userId },
        loading: false,
        capabilities: {
            accountId: userId,
            emailConfirmed: true,
            roles:
                role === "supervisor"
                    ? [
                          {
                              role: "programmer",
                              programId: SWIMMING,
                              scopes: [{ centreId: "c-1" }],
                          },
                      ]
                    : [{ role: "instructor", programId: null, scopes: [] }],
            designations: [],
            staffLinked: true,
        },
        workflowCapabilities: {
            instructor: true,
            supervisor: role === "supervisor",
        },
    };
}

function makeOffer(overrides: Partial<CoverageMineItem> = {}): CoverageMineItem {
    return {
        id: "req-1",
        duty_id: "duty-1",
        shift_id: "shift-1",
        program_id: SWIMMING,
        centre_id: "c-1",
        centre_name: "Cedar Centre",
        program_name: "Swimming",
        in_window: false,
        meeting_ids: [],
        sessions: [{
            id: "sess-1", season: "Summer", year: 2026, weekday: 1,
            start_date: "2026-06-01", end_date: "2026-08-31",
            start_time: "09:00:00", end_time: "11:00:00",
        }],
        classes: [],
        role_code: "instructor",
        arranger_account_id: "user-arranger",
        substitute_account_id: "user-sub",
        status: "pending",
        version: 3,
        time_zone: "America/Toronto",
        shift_starts_at: "2026-06-15T09:00:00Z",
        shift_ends_at: "2026-06-15T11:00:00Z",
        expires_at: "2026-06-15T11:00:00Z",
        ...overrides,
    };
}

function renderCoverage(
    props: { userId?: string; sessionId?: string } = {},
    initialEntry = "/coverage",
) {
    return customRender(
        <MemoryRouter initialEntries={[initialEntry]}>
            <CoveragePage {...props} />
        </MemoryRouter>,
    );
}

describe("CoveragePage", () => {
    beforeEach(() => {
        vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
        Object.values(mocks).forEach((fn) => fn.mockReset());
        mocks.coverageMine.mockResolvedValue({
            offers: [],
            active: [],
            arranged: [],
        });
        mocks.sessionsMine.mockResolvedValue({ sessions: [], centres: [] });
        mocks.instructorSessions.mockResolvedValue({ sessions: [] });
        mocks.sessionShifts.mockResolvedValue({
            shifts: [],
            meetings: [],
            duties: [],
            coverage_meetings: [],
            coverage_requests: [],
        });
        mocks.history.mockResolvedValue({ history: [] });
        mocks.vacancies.mockResolvedValue({ vacancies: [] });
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("accepts and declines incoming offers with expected_version and reloads on 409 conflict", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(makeAuth("user-sub", "instructor"));

        const offer1 = makeOffer({ id: "req-accept", version: 2 });
        const offer2 = makeOffer({ id: "req-decline", version: 5 });
        mocks.coverageMine.mockResolvedValue({
            offers: [offer1, offer2],
            active: [],
            arranged: [],
        });
        mocks.accept.mockResolvedValueOnce({
            coverage: { ...offer1, status: "accepted", version: 3 },
        });
        const conflictErr = Object.assign(new Error("stale"), { status: 409 });
        mocks.decline.mockRejectedValueOnce(conflictErr);

        renderCoverage();

        const incomingSection = await screen.findByRole("region", {
            name: "Incoming Offers",
        });
        expect(within(incomingSection).getByText("v2")).toBeInTheDocument();
        expect(within(incomingSection).getByText("v5")).toBeInTheDocument();

        const acceptButtons = within(incomingSection).getAllByRole("button", {
            name: "Accept",
        });
        await user.click(acceptButtons[0]);

        await waitFor(() => {
            expect(mocks.accept).toHaveBeenCalledWith("req-accept", 2);
        });
        expect(screen.getByText("Coverage offer accepted.")).toBeInTheDocument();

        // Trigger 409 conflict on decline
        const declineButtons = within(incomingSection).getAllByRole("button", {
            name: "Decline",
        });
        const mineCallsBefore = mocks.coverageMine.mock.calls.length;
        await user.click(declineButtons[1]);

        await waitFor(() => {
            expect(mocks.decline).toHaveBeenCalledWith("req-decline", 5);
        });
        expect(
            screen.getByText(/409 stale version.*Reloaded latest data/i),
        ).toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: "Reload latest" }),
        ).toBeInTheDocument();
        await waitFor(() => {
            expect(mocks.coverageMine.mock.calls.length).toBeGreaterThan(
                mineCallsBefore,
            );
        });
    });

    it("displays 30-minute access window badges, direct work links, pre-start cancel, and manager revoke", async () => {
        const user = userEvent.setup();
        vi.setSystemTime(new Date("2026-06-15T09:15:00Z"));
        mocks.useAuth.mockReturnValue(makeAuth("user-sup", "supervisor"));

        const activeInstructor = makeOffer({
            id: "req-active-inst",
            role_code: "instructor",
            status: "accepted",
            version: 2,
            access_start: "2026-06-15T08:30:00Z",
            access_end: "2026-06-15T11:30:00Z",
        });
        const upcomingSupervisor = makeOffer({
            id: "req-active-sup",
            role_code: "supervisor",
            shift_starts_at: "2026-06-20T09:00:00Z",
            status: "accepted",
            version: 4,
            access_start: "2026-06-20T08:30:00Z",
            access_end: "2026-06-20T11:30:00Z",
        });
        mocks.coverageMine.mockResolvedValue({
            offers: [],
            active: [activeInstructor, upcomingSupervisor],
            arranged: [],
        });
        mocks.sessionsMine.mockResolvedValue({
            sessions: [
                {
                    id: "sess-1",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    centre_name: "Cedar Centre",
                    access: "responsible",
                    team_id: null,
                    season: "Summer",
                    year: 2026,
                    weekday: 1,
                    start_date: "2026-06-01",
                    end_date: "2026-08-31",
                    start_time: "09:00:00",
                    end_time: "11:00:00",
                    revision: 1,
                },
            ],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        const detail: SessionShiftsResponse = {
            shifts: [
                {
                    id: "shift-1",
                    can_cancel: false,
                    centre_id: "c-1",
                    program_id: SWIMMING,
                    starts_at: "2026-06-20T09:00:00Z",
                    ends_at: "2026-06-20T11:00:00Z",
                },
            ],
            meetings: [],
            duties: [
                {
                    id: "duty-sup",
                    shift_id: "shift-1",
                    role_code: "supervisor",
                    can_manage: true,
                    can_offer: true,
                    display_name: "Deck Supervisor",
                },
            ],
            coverage_meetings: [],
            coverage_requests: [
                makeOffer({
                    id: "req-to-revoke",
                    duty_id: "duty-sup",
                    role_code: "supervisor",
                    status: "accepted",
                    version: 7,
                    substitute_account_id: "user-other-sup",
                }),
            ],
        };
        mocks.sessionShifts.mockResolvedValue(detail);
        mocks.cancel.mockResolvedValue(undefined);
        mocks.revoke.mockResolvedValue(undefined);

        renderCoverage();

        const activeSection = await screen.findByRole("region", {
            name: "Active Coverage & 30-Minute Access Window",
        });
        expect(within(activeSection).getByText("In window")).toBeInTheDocument();
        expect(
            within(activeSection).getByText(
                "Opens at 2026-06-20T08:30:00Z",
            ),
        ).toBeInTheDocument();
        expect(
            within(activeSection).getByText(
                /2026-06-15T08:30:00Z – 2026-06-15T11:30:00Z/,
            ),
        ).toBeInTheDocument();

        const instLink = within(activeSection).getByRole("link", {
            name: "Open covered instructor work",
        });
        expect(instLink).toHaveAttribute("href", "/instructor/my-classes?session=sess-1");

        expect(within(activeSection).queryByRole("link", {
            name: "Open covered supervisor work",
        })).not.toBeInTheDocument();

        const cancelButton = within(activeSection).getByRole("button", {
            name: "Cancel before start",
        });
        await user.click(cancelButton);
        await waitFor(() => {
            expect(mocks.cancel).toHaveBeenCalledWith("req-active-sup", 4);
        });

        const revokeBtn = await screen.findByRole("button", {
            name: "Revoke / Intervene",
        });
        expect(screen.queryByRole("button", { name: "Cancel shift" })).not.toBeInTheDocument();
        await user.click(revokeBtn);
        await waitFor(() => {
            expect(mocks.revoke).toHaveBeenCalledWith("req-to-revoke", 7);
        });
        expect(
            screen.getByText("Coverage revoked by manager."),
        ).toBeInTheDocument();
    });

    it("materialises shifts and offers coverage on specific meetings", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(makeAuth("user-sup", "supervisor"));
        mocks.sessionsMine.mockResolvedValue({
            sessions: [
                {
                    id: "sess-10",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    centre_name: "Cedar Centre",
                    access: "responsible",
                    team_id: null,
                    season: "Summer",
                    year: 2026,
                    weekday: 2,
                    start_date: "2026-06-02",
                    end_date: "2026-08-25",
                    start_time: "09:00:00",
                    end_time: "11:00:00",
                    revision: 1,
                },
            ],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        mocks.materialiseShifts.mockResolvedValue({ created: 2 });
        mocks.sessionShifts.mockResolvedValue({
            shifts: [
                {
                    id: "shift-10",
                    can_cancel: false,
                    centre_id: "c-1",
                    program_id: SWIMMING,
                    starts_at: "2026-06-02T09:00:00Z",
                    ends_at: "2026-06-02T11:00:00Z",
                },
            ],
            meetings: [
                {
                    id: "meet-1",
                    class_id: "cls-1",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    shift_id: "shift-10",
                    lesson_date: "2026-06-02",
                    starts_at: "2026-06-02T09:00:00Z",
                    ends_at: "2026-06-02T09:30:00Z",
                    class_code: "SW101",
                    class_level: "Swimmer 1",
                    session_instructor_id: "si-1",
                },
                {
                    id: "meet-2",
                    class_id: "cls-2",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    shift_id: "shift-10",
                    lesson_date: "2026-06-02",
                    starts_at: "2026-06-02T09:30:00Z",
                    ends_at: "2026-06-02T10:00:00Z",
                    class_code: "SW102",
                    class_level: "Swimmer 2",
                    session_instructor_id: "si-1",
                },
                {
                    id: "meet-other",
                    class_id: "cls-other",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    shift_id: "shift-10",
                    lesson_date: "2026-06-02",
                    starts_at: "2026-06-02T09:00:00Z",
                    ends_at: "2026-06-02T09:30:00Z",
                    class_code: "OTHER",
                    session_instructor_id: "si-other",
                },
            ],
            duties: [
                {
                    id: "duty-inst-1",
                    shift_id: "shift-10",
                    role_code: "instructor",
                    can_offer: true,
                    session_instructor_id: "si-1",
                    display_name: "Instructor A",
                },
            ],
            coverage_meetings: [],
            coverage_requests: [],
        });
        mocks.offer.mockResolvedValue({
            coverage: makeOffer({
                id: "req-new",
                duty_id: "duty-inst-1",
                substitute_account_id: "sub-acc-99",
                meeting_ids: ["meet-2"],
            }),
        });

        renderCoverage();

        const datesField = await screen.findByPlaceholderText(
            "2026-06-01, 2026-06-08",
        );
        await user.type(datesField, "2026-06-02, 2026-06-09");
        await user.click(
            screen.getByRole("button", { name: "Materialise shifts" }),
        );

        await waitFor(() => {
            expect(mocks.materialiseShifts).toHaveBeenCalledWith("sess-10", [
                "2026-06-02",
                "2026-06-09",
            ]);
        });
        expect(screen.getByText("Materialised 2 shift(s).")).toBeInTheDocument();

        const subInput = await screen.findByLabelText(
            "Substitute account ID for duty-inst-1",
        );
        await user.type(subInput, "sub-acc-99");
        const meet2Checkbox = screen.getByRole("checkbox", {
            name: /SW102/,
        });
        expect(screen.queryByRole("checkbox", { name: /OTHER/ })).not.toBeInTheDocument();
        await user.click(meet2Checkbox);
        await user.click(screen.getByRole("button", { name: "Offer coverage" }));

        await waitFor(() => {
            expect(mocks.offer).toHaveBeenCalledWith("duty-inst-1", {
                substitute_account_id: "sub-acc-99",
                meeting_ids: ["meet-2"],
            });
        });
        expect(screen.getByText("Coverage offer sent.")).toBeInTheDocument();
    });

    it("opens covered work at access start and removes the link at access end", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-06-15T08:29:59Z"));
        mocks.useAuth.mockReturnValue(makeAuth("user-sub"));
        mocks.coverageMine.mockResolvedValue({
            offers: [],
            active: [makeOffer({
                status: "accepted",
                access_start: "2026-06-15T08:30:00Z",
                access_end: "2026-06-15T11:30:00Z",
            })],
            arranged: [],
        });
        renderCoverage();
        await act(async () => {});
        const link = () => screen.queryByRole("link", { name: "Open covered instructor work" });
        expect(link()).not.toBeInTheDocument();

        await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
        expect(link()).toBeInTheDocument();

        await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000); });
        expect(screen.queryByRole("button", { name: "Cancel before start" })).not.toBeInTheDocument();
        await act(async () => { await vi.advanceTimersByTimeAsync(150 * 60_000); });
        expect(link()).not.toBeInTheDocument();
    });

    it("shows one session for both roles and rechecks access at the earlier deadline", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-06-15T08:30:00Z"));
        mocks.useAuth.mockReturnValue(makeAuth("user-sup", "supervisor"));
        mocks.sessionsMine.mockResolvedValue({
            sessions: [{
                id: "shared", centre_name: "Cedar Centre", access: "responsible",
                start_time: "09:00", end_time: "11:00", windowEnd: "2026-06-15T09:30:00Z",
            }],
        });
        mocks.instructorSessions.mockResolvedValueOnce({
            sessions: [{ id: "shared", windowEnd: "2026-06-15T08:31:00Z" }],
        });
        renderCoverage();
        await act(async () => {});

        const select = screen.getByRole("combobox", { name: "Session" });
        // Only the placeholder and the merged option should appear.
        expect(select.querySelectorAll("option")).toHaveLength(2);
        expect(select).toHaveValue("shared");
        expect(screen.getByRole("button", { name: "Materialise shifts" })).toBeInTheDocument();
        expect(mocks.sessionShifts).toHaveBeenCalledTimes(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
        expect(mocks.sessionsMine).toHaveBeenCalledTimes(2);
        expect(mocks.instructorSessions).toHaveBeenCalledTimes(2);
        expect(select).toHaveValue("shared");
        expect(screen.getByRole("button", { name: "Materialise shifts" })).toBeInTheDocument();
    });

    it("clears covered shifts at the access deadline and ignores a late detail response", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-06-15T08:30:00Z"));
        mocks.useAuth.mockReturnValue(makeAuth("user-sub"));
        const coveredSession = {
            id: "sess-1", session_day: "Monday", session_season: "Summer", session_year: 2026,
            location: "Covered centre", start_date: "2026-06-01", end_date: "2026-08-31",
            weeks: [], windowEnd: "2026-06-15T08:30:01Z",
        };
        const detail = {
            shifts: [{
                id: "shift-1", can_cancel: false, centre_id: "c-1", program_id: SWIMMING,
                starts_at: "2026-06-15T08:00:00Z", ends_at: "2026-06-15T08:30:00Z",
            }],
            meetings: [], duties: [], coverage_meetings: [], coverage_requests: [],
        };
        mocks.instructorSessions.mockResolvedValueOnce({ sessions: [coveredSession] })
            .mockResolvedValue({ sessions: [] });
        mocks.sessionShifts.mockResolvedValueOnce(detail);
        let resolveDetail!: (detail: SessionShiftsResponse) => void;
        mocks.sessionShifts.mockImplementationOnce(() => new Promise((resolve) => { resolveDetail = resolve; }));
        renderCoverage();
        await act(async () => {});
        expect(screen.getByText(/Shift 2026-06-15T08:00:00Z/)).toBeInTheDocument();

        mocks.instructorSessions.mockResolvedValueOnce({ sessions: [coveredSession] });
        act(() => screen.getByRole("button", { name: "Reload" }).click());
        await act(async () => {});
        expect(mocks.sessionShifts).toHaveBeenCalledTimes(2);

        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        act(() => resolveDetail(detail));
        await act(async () => {});
        expect(screen.queryByText(/Shift 2026-06-15T08:00:00Z/)).not.toBeInTheDocument();
        expect(screen.getByRole("combobox", { name: "Session" })).toHaveValue("");
    });

    it("passes the selected family to coverage history", async () => {
        mocks.useAuth.mockReturnValue(makeAuth("user-sup", "supervisor"));
        mocks.history.mockResolvedValue({ history: [], families: [{ id: "f-1", name: "North" }] });
        const user = userEvent.setup();
        renderCoverage();
        await screen.findByRole("option", { name: "North" });
        await user.selectOptions(screen.getByRole("combobox", { name: "History family" }), "f-1");
        await waitFor(() => {
            expect(mocks.history).toHaveBeenLastCalledWith(expect.objectContaining({ familyId: "f-1" }));
        });
    });

    it("loads the instructor's sessions and offers coverage without supervisor tools", async () => {
        mocks.useAuth.mockReturnValue(makeAuth("user-inst"));
        mocks.instructorSessions.mockResolvedValue({ sessions: [{
            id: "instructor-session", session_day: "Monday", session_season: "Summer",
            session_year: 2026, location: "Cedar Centre", start_date: "2026-06-01",
            end_date: "2026-08-31", weeks: [],
        }] });
        renderCoverage({}, "/instructor/coverage");
        await waitFor(() => {
            expect(mocks.sessionShifts).toHaveBeenCalledWith("instructor-session");
        });
        expect(screen.getByRole("combobox", { name: "Session" })).toHaveValue("instructor-session");
        expect(mocks.sessionsMine).not.toHaveBeenCalled();
        expect(screen.queryByRole("button", { name: "Materialise shifts" })).not.toBeInTheDocument();
    });

    it("shows scoped upcoming vacancies to Swimming programmers", async () => {
        mocks.useAuth.mockReturnValue(makeAuth("user-sup", "supervisor"));
        mocks.vacancies.mockResolvedValue({ vacancies: [{
            duty_id: "vacancy-1", shift_id: "shift-1", reason: "designation_revoked",
            role_code: "supervisor", centre_name: "Cedar Centre",
            starts_at: "2026-06-15T13:00:00Z", ends_at: "2026-06-15T16:00:00Z",
        }] });
        renderCoverage();
        const vacancies = screen.getByRole("region", { name: "Upcoming Vacancies" });
        expect(await within(vacancies).findByText(/Supervisor designation revoked/)).toBeInTheDocument();
        expect(mocks.vacancies).toHaveBeenCalledWith(SWIMMING, "", "");
    });

    it("renders coverage history without participant fields and isolates state when userId changes", async () => {
        const historyEntries: Array<
            CoverageHistoryEntry & { participant_name?: string }
        > = [
            {
                request_id: "req-hist-1",
                duty_id: "duty-1",
                shift_id: "shift-1",
                role_code: "instructor",
                centre_id: "c-1",
                program_id: SWIMMING,
                arranger_account_id: "user-a",
                substitute_account_id: "user-b",
                status: "accepted",
                version: 2,
                time_zone: "America/Toronto",
                shift_starts_at: "2026-06-02T09:00:00Z",
                shift_ends_at: "2026-06-02T11:00:00Z",
                expires_at: "2026-06-02T11:00:00Z",
                event_id: 11,
                event_version: 2,
                event_action: "accepted",
                actor_capacity: "substitute",
                event_at: "2026-06-01T15:00:00Z",
                participant_name: "SHOULD_NEVER_RENDER",
            },
        ];

        mocks.useAuth.mockReturnValue(makeAuth("user-sup-1", "supervisor"));
        mocks.coverageMine.mockResolvedValue({
            offers: [makeOffer({ id: "offer-user-1", centre_name: "User1 Centre" })],
            active: [],
            arranged: [],
        });
        mocks.history.mockResolvedValue({ history: historyEntries });

        const { rerender, store } = renderCoverage({ userId: "user-sup-1" });

        const historySection = await screen.findByRole("region", {
            name: "Coverage History",
        });
        expect(
            await within(historySection).findByText("2026-06-01T15:00:00Z"),
        ).toBeInTheDocument();
        expect(
            within(historySection).getAllByText("accepted").length,
        ).toBeGreaterThanOrEqual(2);
        expect(within(historySection).getByText("substitute")).toBeInTheDocument();
        expect(screen.queryByText("SHOULD_NEVER_RENDER")).not.toBeInTheDocument();
        expect(screen.getByText(/User1 Centre/)).toBeInTheDocument();

        // Redux store remains free of coverage/shift/duty state (D20)
        expect(JSON.stringify(store.getState())).not.toContain("req-hist-1");
        expect(JSON.stringify(store.getState())).not.toContain("offer-user-1");

        // Switch userId -> previous user's offers/history must not leak
        mocks.useAuth.mockReturnValue(makeAuth("user-inst-2", "instructor"));
        mocks.coverageMine.mockResolvedValue({
            offers: [makeOffer({ id: "offer-user-2", centre_name: "User2 Centre" })],
            active: [],
            arranged: [],
        });

        rerender(
            <MemoryRouter initialEntries={["/coverage"]}>
                <CoveragePage userId="user-inst-2" />
            </MemoryRouter>,
        );

        await waitFor(() => {
            expect(screen.getByText(/User2 Centre/)).toBeInTheDocument();
        });
        expect(screen.queryByText(/User1 Centre/)).not.toBeInTheDocument();
        expect(
            screen.queryByRole("region", { name: "Coverage History" }),
        ).not.toBeInTheDocument();
    });

    it("supports outgoing arranged cancel, manager replacement offer (replaces_id), and shift cancellation", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(makeAuth("user-sup", "supervisor"));
        mocks.coverageMine.mockResolvedValue({
            offers: [],
            active: [],
            arranged: [
                makeOffer({
                    id: "req-arr-1",
                    status: "pending",
                    version: 1,
                    substitute_account_id: "sub-1",
                }),
            ],
        });
        mocks.sessionsMine.mockResolvedValue({
            sessions: [
                {
                    id: "sess-20",
                    program_id: SWIMMING,
                    centre_id: "c-1",
                    centre_name: "Cedar Centre",
                    access: "responsible",
                    team_id: null,
                    season: "Summer",
                    year: 2026,
                    weekday: 3,
                    start_date: "2026-06-03",
                    end_date: "2026-08-26",
                    start_time: "09:00:00",
                    end_time: "11:00:00",
                    revision: 1,
                },
            ],
            centres: [{ id: "c-1", name: "Cedar Centre" }],
        });
        mocks.sessionShifts.mockResolvedValue({
            shifts: [
                {
                    id: "shift-20",
                    can_cancel: true,
                    affected_sessions: 2,
                    affected_requests: 3,
                    centre_id: "c-1",
                    program_id: SWIMMING,
                    starts_at: "2026-06-03T09:00:00Z",
                    ends_at: "2026-06-03T11:00:00Z",
                },
            ],
            meetings: [],
            duties: [
                {
                    id: "duty-20",
                    shift_id: "shift-20",
                    role_code: "supervisor",
                    can_manage: true,
                    can_offer: true,
                    display_name: "Deck Supervisor",
                },
            ],
            coverage_meetings: [],
            coverage_requests: [
                makeOffer({
                    id: "req-existing-acc",
                    duty_id: "duty-20",
                    role_code: "supervisor",
                    status: "accepted",
                    version: 2,
                    substitute_account_id: "sub-old",
                }),
            ],
        });
        mocks.cancel.mockResolvedValue(undefined);
        mocks.cancelShift.mockResolvedValue(undefined);
        mocks.offer.mockResolvedValue({
            coverage: makeOffer({
                id: "req-repl",
                duty_id: "duty-20",
                replaces_id: "req-existing-acc",
                substitute_account_id: "sub-new",
            }),
        });

        renderCoverage();

        const outgoingSection = await screen.findByRole("region", {
            name: "Outgoing Arranged Offers",
        });
        await user.click(
            within(outgoingSection).getByRole("button", { name: "Cancel" }),
        );
        await waitFor(() => {
            expect(mocks.cancel).toHaveBeenCalledWith("req-arr-1", 1);
        });

        await user.click(
            await screen.findByRole("button", { name: "Offer replacement" }),
        );
        expect(
            screen.getByText("Offering replacement for request req-existing-acc"),
        ).toBeInTheDocument();

        const subInput = screen.getByLabelText("Substitute account ID for duty-20");
        await user.type(subInput, "sub-new");
        await user.click(screen.getByRole("button", { name: "Offer coverage" }));

        await waitFor(() => {
            expect(mocks.offer).toHaveBeenCalledWith("duty-20", {
                substitute_account_id: "sub-new",
                replaces_id: "req-existing-acc",
            });
        });

        const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        const cancelShift = screen.getByRole("button", { name: "Cancel shift" });
        await user.click(cancelShift);
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining("affects 2 sessions"));
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining("revokes 3 pending or accepted coverage requests"));
        expect(mocks.cancelShift).not.toHaveBeenCalled();
        await user.click(cancelShift);
        confirm.mockRestore();
        await waitFor(() => {
            expect(mocks.cancelShift).toHaveBeenCalledWith("shift-20");
        });
    });
});

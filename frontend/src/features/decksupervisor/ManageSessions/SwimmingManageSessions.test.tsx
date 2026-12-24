import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentSessionId, setCurrentSessionId } from "../../../lib/storage/sessionStorage";
import { DayProvider } from "../../../app/providers/DayContext";
import { customRender } from "../../../test/render";
import ManageSessionsPage from "./ManageSessions.component";

const mocks = vi.hoisted(() => ({
    useAuth: vi.fn(),
    readCurrentTeams: vi.fn(),
    mine: vi.fn(),
    current: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    replaceInstructors: vi.fn(),
    linkInstructor: vi.fn(),
    replaceClasses: vi.fn(),
    lookupLinkAccount: vi.fn(),
    searchInstructorAccounts: vi.fn(),
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: mocks.useAuth,
}));

vi.mock("../../../state/api/staffing/teams", () => ({
    readCurrentTeams: mocks.readCurrentTeams,
}));

vi.mock("../../../lib/serverApi", async () => {
    const actual = await vi.importActual<typeof import("../../../lib/serverApi")>(
        "../../../lib/serverApi",
    );
    return {
        ...actual,
        sessionsApi: {
            mine: mocks.mine,
            current: mocks.current,
            create: mocks.create,
            update: mocks.update,
            archive: mocks.archive,
            replaceInstructors: mocks.replaceInstructors,
            linkInstructor: mocks.linkInstructor,
            replaceClasses: mocks.replaceClasses,
            lookupLinkAccount: mocks.lookupLinkAccount,
            searchInstructorAccounts: mocks.searchInstructorAccounts,
        },
    };
});

const SWIMMING = "00000000-0000-0000-0000-000000005001";

const supervisorAuth = (userId = "user-sup") => ({
    user: { id: userId },
    profile: { id: userId },
    isGuest: false,
    loading: false,
    capabilities: {
        accountId: userId,
        emailConfirmed: true,
        roles: [{ role: "programmer", programId: SWIMMING, scopes: [{ centreId: "c-1" }] }],
        designations: [],
        staffLinked: false,
    },
    workflowCapabilities: { instructor: true, supervisor: true },
});

const baseSession = {
    id: "sess-1",
    program_id: SWIMMING,
    centre_id: "c-1",
    centre_name: "Cedar Centre",
    team_id: null,
    season: "Winter",
    year: 2026,
    weekday: 2,
    start_date: "2026-01-06",
    end_date: "2026-03-03",
    start_time: "09:00:00",
    end_time: "11:00:00",
    revision: 3,
    access: "oversight",
};

function renderPage(initialEntry = "/manage-sessions") {
    return customRender(
        <MemoryRouter initialEntries={[initialEntry]}>
            <DayProvider><ManageSessionsPage /></DayProvider>
        </MemoryRouter>,
    );
}

describe("SwimmingManageSessions", () => {
    beforeEach(() => {
        sessionStorage.clear();
        Object.values(mocks).forEach((fn) => fn.mockReset());
        mocks.readCurrentTeams.mockResolvedValue({ teams: [] });
    });

    it("keeps manual creation separate from the previously selected session", async () => {
        mocks.useAuth.mockReturnValue({ ...supervisorAuth(), isGuest: false });
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        setCurrentSessionId(baseSession.id);
        renderPage("/manage-sessions?new=1");
        expect(await screen.findByRole("heading", { name: "Create New Session" })).toBeVisible();
        expect(screen.queryByRole("button", { name: "Hide New Session" })).toBeNull();
        expect(screen.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
        expect(mocks.current).not.toHaveBeenCalled();
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it("shows the imported centre without offering manual creation to a session-only supervisor", async () => {
        const auth = supervisorAuth();
        mocks.useAuth.mockReturnValue({ ...auth, isGuest: false, capabilities: { ...auth.capabilities, roles: [] } });
        mocks.mine.mockResolvedValue({ centres: [], sessions: [{ ...baseSession, access: "responsible" }] });
        mocks.current.mockResolvedValue({ session: { ...baseSession, centre_name: undefined },
            access: { mode: "responsible" }, classes: [], instructors: [], pools: [] });
        setCurrentSessionId(baseSession.id);
        renderPage();
        expect(await screen.findByRole("combobox", { name: "Centre" })).toHaveDisplayValue("Cedar Centre");
        expect(screen.queryByRole("button", { name: "New Session" })).toBeNull();
        expect(screen.getByRole("button", { name: "Save session" })).toBeVisible();
    });

    it("denies plain instructors without supervisor capability and makes no session API calls", () => {
        mocks.useAuth.mockReturnValue({
            user: { id: "user-inst" },
            profile: { id: "user-inst" },
            loading: false,
            capabilities: {
                accountId: "user-inst",
                emailConfirmed: true,
                roles: [{ role: "instructor", programId: null, scopes: [] }],
                designations: [],
                staffLinked: false,
            },
            workflowCapabilities: { instructor: true, supervisor: false },
        });

        renderPage();

        expect(
            screen.getByText(
                "Session management requires an active Swimming supervisor designation or programmer scope.",
            ),
        ).toBeInTheDocument();
        expect(mocks.mine).not.toHaveBeenCalled();
    });

    it("creates a session without requiring a Team (team_id null)", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine
            .mockResolvedValueOnce({
                centres: [{ id: "c-1", name: "Cedar Centre" }],
                sessions: [],
            })
            .mockResolvedValueOnce({
                centres: [{ id: "c-1", name: "Cedar Centre" }],
                sessions: [{ ...baseSession, id: "sess-new", revision: 1 }],
            });
        mocks.create.mockResolvedValueOnce({
            session: { ...baseSession, id: "sess-new", revision: 1 },
        });
        mocks.current.mockResolvedValueOnce({
            session: { ...baseSession, id: "sess-new", revision: 1 },
            access: { mode: "oversight" },
            instructors: [],
            classes: [],
            pools: [],
        });

        renderPage();

        await screen.findByRole("heading", { name: "Create New Session" });
        await user.selectOptions(screen.getByLabelText("Season"), "Winter");
        await user.type(screen.getByLabelText("Year"), "2026");
        await user.selectOptions(screen.getByLabelText("Weekday"), "2");
        await user.type(screen.getByLabelText("Start date"), "2026-01-06");
        await user.type(screen.getByLabelText("End date"), "2026-03-03");
        await user.click(screen.getByRole("button", { name: "Create session" }));

        await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
        expect(mocks.create).toHaveBeenCalledWith({
            program_id: SWIMMING,
            centre_id: "c-1",
            team_id: null,
            season: "Winter",
            year: 2026,
            weekday: 2,
            start_date: "2026-01-06",
            end_date: "2026-03-03",
            start_time: "09:00",
            end_time: "11:00",
        });
        expect(await screen.findByText("Revision 1")).toBeInTheDocument();
    });

    it("keeps the current session and follows selection changes from outside the page", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        const other = { ...baseSession, id: "sess-2", centre_name: "Lake", revision: 4 };
        mocks.mine.mockResolvedValue({ centres: [], sessions: [baseSession, other] });
        mocks.current.mockImplementation(async (id: string) => ({ session: id === "sess-2" ? other : baseSession, access: { mode: "responsible" }, instructors: [], classes: [], pools: [] }));
        setCurrentSessionId("sess-2");
        renderPage();
        await screen.findByText("Revision 4");
        expect(getCurrentSessionId()).toBe("sess-2");
        act(() => setCurrentSessionId("sess-1"));
        await screen.findByText("Revision 3");
        await user.click(screen.getByRole("button", { name: "Save session" }));
        expect(mocks.update).toHaveBeenCalledWith("sess-1", expect.anything());
    });

    it("keeps Home selection authoritative when signed in, including when access changes", async () => {
        mocks.useAuth.mockReturnValue({ ...supervisorAuth(), isGuest: false });
        const linked = { ...baseSession, id: "linked", access: "linked" };
        mocks.mine.mockResolvedValue({ centres: [], sessions: [baseSession, linked] });
        setCurrentSessionId("linked");
        renderPage("/manage-sessions?session=sess-1");
        await screen.findByText(/Choose a session on Home/);
        expect(mocks.current).not.toHaveBeenCalled();
        expect(getCurrentSessionId()).toBe("linked");
    });

    it("ignores a stale URL session when Home has selected another session", async () => {
        mocks.useAuth.mockReturnValue(supervisorAuth());
        const other = { ...baseSession, id: "sess-2", revision: 4 };
        mocks.mine.mockResolvedValue({ centres: [], sessions: [baseSession, other] });
        mocks.current.mockResolvedValue({ session: other, access: { mode: "responsible" }, instructors: [], classes: [], pools: [] });
        setCurrentSessionId("sess-2");
        renderPage("/manage-sessions?session=sess-1");
        await screen.findByText("Revision 4");
        expect(getCurrentSessionId()).toBe("sess-2");
    });

    it("updates session with expected_revision, handles 409 stale revision, and archives with confirm", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({
            centres: [{ id: "c-1", name: "Cedar Centre" }],
            sessions: [baseSession],
        });
        mocks.current.mockResolvedValue({
            session: baseSession,
            access: { mode: "responsible" },
            instructors: [],
            classes: [],
            pools: [],
        });
        mocks.update.mockRejectedValueOnce(
            Object.assign(new Error('{"error":"stale"}'), { status: 409 }),
        );

        setCurrentSessionId(baseSession.id);
        renderPage();

        await screen.findByText("Revision 3");
        await user.click(screen.getByRole("button", { name: "Save session" }));

        expect(mocks.update).toHaveBeenCalledWith(
            "sess-1",
            expect.objectContaining({ expected_revision: 3, team_id: null }),
        );
        expect(
            await screen.findByText(
                "Session was updated elsewhere. Reload to get the latest revision.",
            ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Reload session" })).toBeInTheDocument();

        const confirm = vi
            .spyOn(window, "confirm")
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true);
        mocks.archive.mockResolvedValueOnce(undefined);

        await user.click(screen.getByRole("button", { name: "Archive session" }));
        expect(mocks.archive).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Archive session" }));
        expect(confirm).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(mocks.archive).toHaveBeenCalledWith("sess-1"));
    });

    it("clears short queries and saves only an explicitly selected account", async () => {
        const user = userEvent.setup();
        const auth = supervisorAuth();
        mocks.useAuth.mockReturnValue({ ...auth, profile: { ...auth.profile, instructor_search: true } });
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.current.mockResolvedValue({ session: baseSession, access: { mode: "responsible" }, instructors: [] });
        mocks.searchInstructorAccounts.mockResolvedValue({ accounts: [
            { id: "acct", display_name: "Alex Lee" }, { id: null, display_name: "Al Ray" },
        ] });
        mocks.replaceInstructors.mockResolvedValue({ instructors: [] });
        setCurrentSessionId(baseSession.id);
        renderPage();
        await user.click(await screen.findByRole("button", { name: "Add instructor" }));
        const field = screen.getByLabelText("Instructor 1 name");
        await user.type(field, "Al");
        await screen.findByText("Link Alex Lee");
        expect(mocks.searchInstructorAccounts).toHaveBeenCalledWith("sess-1", "Al", expect.anything());
        await user.keyboard("{Backspace}");
        expect(screen.queryByText("Link Alex Lee")).toBeNull();
        await user.type(field, "l");
        await screen.findByText(/Multiple accounts share a name/);
        expect(screen.queryByText("Link Al Ray")).toBeNull();
        await user.click(await screen.findByText("Link Alex Lee"));
        await user.click(screen.getByRole("button", { name: "Save instructors" }));
        expect(mocks.replaceInstructors).toHaveBeenCalledWith("sess-1", [
            { display_name: "Alex Lee", position: 0, link_account_id: "acct" },
        ], 3);
    });

    it("identifies duplicate selections and only offers a reload for stale revisions", async () => {
        const user = userEvent.setup();
        const auth = supervisorAuth();
        mocks.useAuth.mockReturnValue({ ...auth, profile: { ...auth.profile, instructor_search: true } });
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.current.mockResolvedValue({ session: baseSession, access: { mode: "responsible" }, instructors: [] });
        mocks.searchInstructorAccounts.mockResolvedValue({ accounts: [{ id: "same", display_name: "Alex Lee" }] });
        mocks.replaceInstructors
            .mockRejectedValueOnce(Object.assign(new Error('{"error":"conflict"}'), { status: 409 }))
            .mockRejectedValueOnce(Object.assign(new Error('{"error":"stale"}'), { status: 409 }));
        setCurrentSessionId(baseSession.id);
        renderPage();
        const add = await screen.findByRole("button", { name: "Add instructor" });
        for (const number of [1, 2]) {
            await user.click(add);
            await user.type(screen.getByLabelText(`Instructor ${number} name`), "Al");
            await user.click(await screen.findByText("Link Alex Lee"));
        }
        const save = screen.getByRole("button", { name: "Save instructors" });
        expect(screen.getByRole("alert")).toHaveTextContent("Instructors 1 and 2 share an account");
        expect(save).toBeDisabled();
        expect(mocks.replaceInstructors).not.toHaveBeenCalled();
        await user.click(screen.getAllByText(/Remove link before saving/)[0]);
        await user.click(save);
        await screen.findByText(/already linked in this session/);
        expect(screen.queryByRole("button", { name: "Reload session" })).toBeNull();
        expect(screen.getByLabelText("Instructor 2 name")).toHaveValue("Alex Lee");
        await user.click(save);
        expect(await screen.findByRole("button", { name: "Reload session" })).toBeVisible();
    });

    it("waits out separate search limits and only reports a missing account for a completed lookup", async () => {
        const user = userEvent.setup();
        const auth = supervisorAuth("limited-account");
        const now = Date.now();
        const clock = vi.spyOn(Date, "now").mockReturnValue(now);
        mocks.useAuth.mockReturnValue({ ...auth, profile: { ...auth.profile, instructor_search: true } });
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.current.mockResolvedValue({
            session: baseSession, access: { mode: "responsible" },
            instructors: [{ id: "inst-1", display_name: "Alex", position: 0, account_id: null }],
        });
        mocks.searchInstructorAccounts.mockRejectedValueOnce({ status: 429, retryAfterSeconds: 17 })
            .mockResolvedValue({ accounts: [] });
        mocks.lookupLinkAccount.mockRejectedValueOnce({ status: 429, retryAfterSeconds: 5 })
            .mockRejectedValueOnce({ status: 404 });
        setCurrentSessionId(baseSession.id);
        renderPage();
        const field = await screen.findByLabelText("Instructor 1 name");
        await user.click(field);
        await screen.findByText(/Try again in 17 seconds/);
        clock.mockReturnValue(now + 1000);
        await user.type(field, "a");
        await screen.findByText(/Try again in 16 seconds/);
        expect(mocks.searchInstructorAccounts).toHaveBeenCalledOnce();

        await user.type(screen.getByLabelText("Account email for Alex"), "alex@example.test");
        const find = screen.getByRole("button", { name: "Find account" });
        await user.click(find);
        await screen.findByText(/Try again in 5 seconds/);
        await user.click(find);
        expect(mocks.lookupLinkAccount).toHaveBeenCalledOnce();
        clock.mockReturnValue(now + 6000);
        await user.click(find);
        await screen.findByText(/No confirmed account matched/);
        clock.mockReturnValue(now + 17000);
        await user.click(field);
        await screen.findByText(/No matches/);
        expect(mocks.searchInstructorAccounts).toHaveBeenCalledTimes(2);
    });

    it.each([false, true])("a direct link supersedes a pending selection, including after unlink (%s)", async unlink => {
        const user = userEvent.setup();
        const auth = supervisorAuth();
        mocks.useAuth.mockReturnValue({ ...auth, profile: { ...auth.profile, instructor_search: true } });
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.current.mockResolvedValue({
            session: baseSession, access: { mode: "responsible" },
            instructors: [{ id: "inst-1", display_name: "Alex", position: 0, account_id: null }],
        });
        mocks.searchInstructorAccounts.mockResolvedValue({ accounts: [{ id: "old-choice", display_name: "Alex Lee" }] });
        mocks.lookupLinkAccount.mockResolvedValue({ account: { id: "email-choice", display_name: "Other account" } });
        mocks.linkInstructor.mockResolvedValue({});
        mocks.replaceInstructors.mockResolvedValue({ instructors: [] });
        setCurrentSessionId(baseSession.id);
        renderPage();
        await user.click(await screen.findByLabelText("Instructor 1 name"));
        await user.click(await screen.findByText("Link Alex Lee"));
        await user.click(screen.getByRole("button", { name: "Add instructor" }));
        await user.type(screen.getByLabelText("Instructor 2 name"), "Sam");
        await user.type(screen.getByLabelText("Account email for Alex"), "other@example.test");
        await user.click(screen.getByRole("button", { name: "Find account" }));
        await user.click(await screen.findByRole("button", { name: "Link instructor" }));
        await screen.findByText("Instructor linked.");
        if (unlink) {
            await user.click(screen.getByRole("button", { name: "Unlink" }));
            await screen.findByText("Instructor unlinked.");
        }
        await user.click(screen.getByRole("button", { name: "Save instructors" }));
        expect(mocks.replaceInstructors).toHaveBeenCalledWith("sess-1", [
            { id: "inst-1", display_name: "Alex Lee", position: 0 },
            { display_name: "Sam", position: 1 },
        ], 3);
    });

    it("manages schedule instructors and direct exact-email links without Team or class edits", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({
            centres: [{ id: "c-1", name: "Cedar Centre" }],
            sessions: [baseSession],
        });
        mocks.current.mockResolvedValue({
            session: baseSession,
            access: { mode: "responsible" },
            instructors: [
                {
                    id: "inst-1",
                    display_name: "Alex",
                    position: 0,
                    active: true,
                    account_id: null,
                },
            ],
            classes: [],
            pools: [{ id: "pool-1", name: "Main Tank" }],
        });
        mocks.replaceInstructors.mockResolvedValueOnce({
            revision: 4,
            instructors: [
                {
                    id: "inst-1",
                    display_name: "Alex Coach",
                    position: 0,
                    active: true,
                    account_id: null,
                },
                {
                    id: "inst-2",
                    display_name: "Sam",
                    position: 1,
                    active: true,
                    account_id: null,
                },
            ],
        });
        let resolveFirst!: (value: unknown) => void;
        mocks.lookupLinkAccount.mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }));
        mocks.lookupLinkAccount.mockResolvedValueOnce({
            account: { id: "acct-alex", display_name: "Alex Account" },
        });
        mocks.linkInstructor.mockResolvedValue({});

        setCurrentSessionId(baseSession.id);
        renderPage();

        const inst1Input = await screen.findByLabelText("Instructor 1 name");
        await user.clear(inst1Input);
        await user.type(inst1Input, "Alex Coach");
        await user.click(screen.getByRole("button", { name: "Add instructor" }));
        await user.type(screen.getByLabelText("Instructor 2 name"), "Sam");
        await user.click(screen.getByRole("button", { name: "Save instructors" }));

        await waitFor(() =>
            expect(mocks.replaceInstructors).toHaveBeenCalledWith(
                "sess-1",
                [
                    { id: "inst-1", display_name: "Alex Coach", position: 0 },
                    { display_name: "Sam", position: 1 },
                ],
                3,
            ),
        );

        const linksSection = screen.getByRole("region", {
            name: "Direct Instructor Account Links",
        });
        const email = within(linksSection).getByLabelText("Account email for Alex Coach");
        await user.type(email, "previous@example.test");
        await user.click(within(linksSection).getAllByRole("button", { name: "Find account" })[0]);
        await user.clear(email);
        await user.type(email, "alex@example.test");
        await act(async () => resolveFirst({ account: { id: "previous" } }));
        expect(within(linksSection).queryByRole("button", { name: "Link instructor" })).toBeNull();
        await user.click(within(linksSection).getAllByRole("button", { name: "Find account" })[0]);

        expect(mocks.lookupLinkAccount).toHaveBeenCalledWith("sess-1", "alex@example.test");
        expect(await within(linksSection).findByText("Alex Account")).toBeInTheDocument();

        await user.click(within(linksSection).getByRole("button", { name: "Link instructor" }));
        await waitFor(() =>
            expect(mocks.linkInstructor).toHaveBeenCalledWith("sess-1", "inst-1", "acct-alex"),
        );
        expect(await within(linksSection).findByText("Direct link active")).toBeInTheDocument();

        await user.click(within(linksSection).getByRole("button", { name: "Unlink" }));
        await waitFor(() =>
            expect(mocks.linkInstructor).toHaveBeenCalledWith("sess-1", "inst-1", null),
        );

        expect(mocks.replaceClasses).not.toHaveBeenCalled();
    });

    it("saves a season change without rewriting imported classes or assignments", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({
            centres: [{ id: "c-1", name: "Cedar Centre" }],
            sessions: [baseSession],
        });
        const updated = { ...baseSession, season: "Spring", revision: 4 };
        mocks.current.mockResolvedValueOnce({
            session: baseSession,
            access: { mode: "oversight" },
            instructors: [{ id: "inst-1", display_name: "Alex", position: 0, active: true }],
            classes: [{ id: "cls-1", code: "SW101", session_instructor_id: "inst-1", pool_id: "pool-1" }],
            pools: [{ id: "pool-1", name: "Cedar Pool" }],
        });
        mocks.update.mockResolvedValueOnce({ session: updated });
        setCurrentSessionId(baseSession.id);
        renderPage();
        await screen.findByLabelText("Instructor 1 name");
        expect(screen.queryByRole("heading", { name: "Classes" })).toBeNull();
        expect(screen.queryByRole("button", { name: /add class|save classes/i })).toBeNull();
        await user.selectOptions(screen.getByLabelText("Season"), "Spring");
        await user.click(screen.getByRole("button", { name: "Save session" }));
        await screen.findByText("Session saved.");
        expect(mocks.update).toHaveBeenCalledWith(baseSession.id, expect.objectContaining({
            season: "Spring", centre_id: baseSession.centre_id, expected_revision: baseSession.revision,
        }));
        expect(screen.getByText("Revision 4")).toBeVisible();
        expect(screen.getByLabelText("Season")).toHaveValue("Spring");
        expect(screen.getByLabelText("Instructor 1 name")).toHaveValue("Alex");
        expect(mocks.update.mock.calls[0][1]).not.toHaveProperty("classes");
        expect(mocks.replaceClasses).not.toHaveBeenCalled();
        expect(mocks.replaceInstructors).not.toHaveBeenCalled();
    });

    it("renders read-only view for linked/covering access and clears state when userId swaps", async () => {
        mocks.useAuth.mockReturnValue(supervisorAuth("user-a"));
        mocks.mine.mockResolvedValue({
            centres: [{ id: "c-1", name: "Cedar Centre" }],
            sessions: [baseSession],
        });
        mocks.current.mockResolvedValue({
            session: baseSession,
            access: { mode: "covering", windowEnd: new Date(Date.now() + 60_000).toISOString() },
            instructors: [
                {
                    id: "inst-1",
                    display_name: "Alex",
                    position: 0,
                    active: true,
                    account_id: "acct-1",
                },
            ],
            classes: [],
            pools: [],
        });

        setCurrentSessionId(baseSession.id);
        const { rerender } = renderPage();
        expect(await screen.findByText(/Read-only view \(Covering access\)/)).toBeInTheDocument();
        expect(screen.queryByRole("heading", { name: "Classes" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Save session" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Archive session" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Save instructors" })).toBeNull();

        mocks.useAuth.mockReturnValue(supervisorAuth("user-b"));
        mocks.mine.mockResolvedValueOnce({
            centres: [{ id: "c-2", name: "Lake Centre" }],
            sessions: [],
        });

        rerender(
            <MemoryRouter initialEntries={["/manage-sessions"]}>
                <DayProvider><ManageSessionsPage /></DayProvider>
            </MemoryRouter>,
        );

        await waitFor(() => expect(screen.queryByText(/Read-only view/)).toBeNull());
        expect(await screen.findByRole("heading", { name: "Create New Session" })).toBeInTheDocument();
    });

    it("renders a fallback team option when a session has a foreign team_id not in the user's teams", async () => {
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.readCurrentTeams.mockResolvedValue({
            teams: [{ id: "team-own", name: "Own Team", available_locations: [] }],
        });
        const foreignSession = {
            ...baseSession,
            team_id: "team-foreign",
            team_name: "Foreign Aquatics",
        };
        mocks.mine.mockResolvedValue({
            centres: [{ id: "c-1", name: "Cedar Centre" }],
            sessions: [foreignSession],
        });
        mocks.current.mockResolvedValue({
            session: foreignSession,
            access: { mode: "oversight" },
            instructors: [],
            classes: [],
            pools: [],
        });

        setCurrentSessionId(baseSession.id);
        renderPage();

        const teamSelect = (await screen.findByLabelText("Team (optional)")) as HTMLSelectElement;
        expect(teamSelect.value).toBe("team-foreign");
        expect(within(teamSelect).getByRole("option", { name: "Foreign Aquatics" })).toBeInTheDocument();
    });
});

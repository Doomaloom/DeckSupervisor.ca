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

    it("points supervisors with an empty library to CSV upload even on the old creation URL", async () => {
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [] });
        renderPage("/manage-sessions?new=1");
        expect(await screen.findByText(/Upload a CSV on Home/)).toBeVisible();
        expect(screen.queryByRole("button", { name: /New Session|Create session/ })).toBeNull();
        expect(mocks.create).not.toHaveBeenCalled();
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

    it("keeps the current session and follows selection changes from outside the page", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        const other = { ...baseSession, id: "sess-2", centre_name: "Lake", revision: 4 };
        mocks.mine.mockResolvedValue({ centres: [], sessions: [baseSession, other] });
        mocks.current.mockImplementation(async (id: string) => ({ session: id === "sess-2" ? other : baseSession, access: { mode: "responsible" }, instructors: [], classes: [], pools: [] }));
        setCurrentSessionId("sess-2");
        renderPage();
        await screen.findByRole("heading", { name: / - Lake$/ });
        expect(getCurrentSessionId()).toBe("sess-2");
        act(() => setCurrentSessionId("sess-1"));
        await screen.findByRole("heading", { name: / - Cedar Centre$/ });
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
        await screen.findByRole("heading", { name: / - Cedar Centre$/ });
        expect(mocks.current).toHaveBeenCalledWith("sess-2", expect.anything());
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

        await screen.findByRole("heading", { name: / - Cedar Centre$/ });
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
            { id: "other", display_name: "Alex Lee", detail: "a***@example.test" },
            { id: "acct", display_name: "Alex Lee", detail: "Cedar Pool · Splash 3" },
            { id: null, display_name: "Al Ray" },
        ] });
        mocks.replaceInstructors.mockResolvedValue({ instructors: [] });
        setCurrentSessionId(baseSession.id);
        renderPage();
        await user.click(await screen.findByRole("button", { name: "Add instructor" }));
        const field = screen.getByLabelText("Instructor 1 name");
        expect(field).toBeRequired();
        await user.type(field, "Al");
        const option = await screen.findByRole("option", { name: "Alex Lee, Cedar Pool · Splash 3" });
        expect(option.querySelector("strong")).toHaveTextContent("Al");
        expect(screen.getByRole("option", { name: "Alex Lee, a***@example.test" })).toBeVisible();
        expect(mocks.searchInstructorAccounts).toHaveBeenCalledWith("sess-1", "Al", expect.anything());
        await user.keyboard("{Backspace}");
        expect(screen.queryByRole("option", { name: /Alex Lee/ })).toBeNull();
        await user.type(field, "l");
        await screen.findByText("Multiple accounts share a name. Use Link to find an account by email.");
        expect(screen.queryByRole("option", { name: /Al Ray/ })).toBeNull();
        const hovered = screen.getByRole("option", { name: "Alex Lee, a***@example.test" });
        await user.hover(hovered);
        await user.keyboard("{ArrowDown}{ArrowDown}");
        expect(hovered).toHaveAttribute("aria-selected", "false");
        expect(field).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "Alex Lee, Cedar Pool · Splash 3", selected: true }).id);
        await user.keyboard("{Enter}");
        const edit = screen.getByRole("button", { name: "Edit Alex Lee, Cedar Pool · Splash 3" });
        expect(edit).toHaveFocus();
        expect(screen.queryByRole("listbox")).toBeNull();
        expect(mocks.replaceInstructors).not.toHaveBeenCalled();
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
            await user.click(await screen.findByRole("option", { name: "Alex Lee" }));
        }
        const save = screen.getByRole("button", { name: "Save instructors" });
        expect(screen.getByRole("alert")).toHaveTextContent("Instructors 1 and 2 share an account");
        expect(save).toBeDisabled();
        expect(mocks.replaceInstructors).not.toHaveBeenCalled();
        await user.click(screen.getAllByRole("button", { name: /Edit Alex Lee/ })[0]);
        const field = screen.getByRole("combobox", { name: "Instructor 1 name" });
        expect(field).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(field).toHaveAttribute("aria-expanded", "false");
        await user.keyboard("{ArrowUp}{Enter}");
        expect(screen.getByRole("button", { name: "Edit Alex Lee, Name only" })).toHaveFocus();
        await user.click(save);
        await screen.findByText(/already linked in this session/);
        expect(screen.queryByRole("button", { name: "Reload session" })).toBeNull();
        expect(screen.getByRole("button", { name: "Edit Alex Lee, Account selected" })).toBeVisible();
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

        await user.click(screen.getByRole("button", { name: "Link account for instructor 1" }));
        await user.type(screen.getByLabelText("Account email for Alex"), "alex@example.test");
        const find = screen.getByRole("button", { name: "Find account" });
        await user.click(find);
        await screen.findByText(/Try again in 5 seconds/);
        await user.click(find);
        expect(mocks.lookupLinkAccount).toHaveBeenCalledOnce();
        clock.mockReturnValue(now + 6000);
        await user.click(find);
        await screen.findByText(/No confirmed account matched/);
        await user.click(screen.getByRole("button", { name: "Cancel" }));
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
        await user.click(await screen.findByRole("option", { name: "Alex Lee" }));
        await user.click(screen.getByRole("button", { name: "Add instructor" }));
        await user.type(screen.getByLabelText("Instructor 2 name"), "Sam");
        await user.click(screen.getByRole("button", { name: "Link account for instructor 1" }));
        await user.type(screen.getByLabelText("Account email for Alex"), "other@example.test");
        await user.click(screen.getByRole("button", { name: "Find account" }));
        await user.click(await screen.findByRole("button", { name: "Link instructor" }));
        await screen.findByText("Instructor linked.");
        if (unlink) {
            await user.click(screen.getByRole("button", { name: "Unlink account for instructor 1" }));
            expect(screen.queryByRole("dialog")).toBeNull();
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
        expect(inst1Input).toBeRequired();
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

        expect(screen.queryByText(/Direct Account Linking/)).toBeNull();
        await user.click(screen.getByRole("button", { name: "Link account for instructor 1" }));
        const email = within(screen.getByRole("dialog")).getByLabelText("Account email for Alex Coach");
        await user.type(email, "previous@example.test");
        await user.click(screen.getByRole("button", { name: "Find account" }));
        await user.clear(email);
        await user.type(email, "alex@example.test");
        await act(async () => resolveFirst({ account: { id: "previous" } }));
        expect(screen.queryByRole("button", { name: "Link instructor" })).toBeNull();
        await user.click(screen.getByRole("button", { name: "Find account" }));

        expect(mocks.lookupLinkAccount).toHaveBeenCalledWith("sess-1", "alex@example.test");
        expect(await screen.findByText("Alex Account")).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Link instructor" }));
        await waitFor(() =>
            expect(mocks.linkInstructor).toHaveBeenCalledWith("sess-1", "inst-1", "acct-alex"),
        );
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(mocks.linkInstructor).toHaveBeenCalledTimes(1);
        await user.click(await screen.findByRole("button", { name: "Unlink account for instructor 1" }));
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(mocks.linkInstructor).toHaveBeenCalledTimes(2);
        await waitFor(() =>
            expect(mocks.linkInstructor).toHaveBeenCalledWith("sess-1", "inst-1", null),
        );

        expect(mocks.replaceClasses).not.toHaveBeenCalled();
    });

    it("requires a roster name for an account without a display name and discards cancelled lookups", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.current.mockResolvedValue({ session: baseSession, access: { mode: "responsible" }, instructors: [] });
        mocks.lookupLinkAccount.mockResolvedValue({ account: { id: "acct", display_name: null } });
        mocks.replaceInstructors.mockResolvedValue({ instructors: [] });
        setCurrentSessionId(baseSession.id);
        renderPage();

        await user.click(await screen.findByRole("button", { name: "Add instructor" }));
        const link = screen.getByRole("button", { name: "Link account for instructor 1" });
        await user.click(link);
        const dialog = within(screen.getByRole("dialog"));
        await user.type(dialog.getByLabelText(/Account email for/), "sam@example.test{Enter}");
        expect(await dialog.findByRole("button", { name: "Select account" })).toBeDisabled();
        await user.click(dialog.getByRole("button", { name: "Cancel" }));
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(screen.getByLabelText("Instructor 1 name")).toHaveValue("");

        await user.type(screen.getByLabelText("Instructor 1 name"), "Sam");
        await user.click(link);
        const reopened = within(screen.getByRole("dialog"));
        const email = reopened.getByLabelText(/Account email for/);
        expect(email).toHaveValue("");
        expect(reopened.queryByRole("button", { name: "Select account" })).toBeNull();
        await user.type(email, "sam@example.test{Enter}");
        await user.click(await reopened.findByRole("button", { name: "Select account" }));
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(mocks.linkInstructor).not.toHaveBeenCalled();
        expect(mocks.replaceInstructors).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Save instructors" }));
        expect(mocks.replaceInstructors).toHaveBeenCalledWith("sess-1", [
            { display_name: "Sam", position: 0, link_account_id: "acct" },
        ], 3);
    });

    it("keeps removal and a new row's email selection in the draft until save", async () => {
        const user = userEvent.setup();
        mocks.useAuth.mockReturnValue(supervisorAuth());
        mocks.mine.mockResolvedValue({ sessions: [baseSession] });
        mocks.current.mockResolvedValue({
            session: baseSession, access: { mode: "responsible" },
            instructors: [{ id: "old", display_name: "Alex", position: 0, account_id: "linked" }],
        });
        mocks.lookupLinkAccount.mockResolvedValue({ account: { id: "acct", display_name: "Sam" } });
        mocks.replaceInstructors.mockResolvedValue({ instructors: [] });
        setCurrentSessionId(baseSession.id);
        renderPage();
        await user.click(await screen.findByRole("button", { name: "Add instructor" }));
        await user.click(screen.getByRole("button", { name: "Link account for instructor 2" }));
        await user.type(screen.getByLabelText("Account email for instructor 2"), "sam@example.test{Enter}");
        await user.click(await screen.findByRole("button", { name: "Select account" }));
        await user.click(screen.getByRole("button", { name: "Remove instructor 1" }));
        expect(screen.getByLabelText("Instructor 1 name")).toHaveValue("Sam");
        expect(mocks.linkInstructor).not.toHaveBeenCalled();
        expect(mocks.replaceInstructors).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Save instructors" }));
        expect(mocks.replaceInstructors).toHaveBeenCalledWith("sess-1", [
            { display_name: "Sam", position: 0, link_account_id: "acct" },
        ], 3);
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
        mocks.current.mockResolvedValueOnce({
            session: updated,
            classes: [{ id: "cls-1", code: "SW101", requested_instructor_label: "Alex" }],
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
        expect(screen.getByRole("heading", { name: /Spring.* - Cedar Centre$/ })).toBeVisible();
        expect(screen.getByLabelText("Season")).toHaveValue("Spring");
        expect(screen.getByLabelText("Instructor 1 name")).toHaveValue("Alex");
        await user.clear(screen.getByLabelText("Instructor 1 name"));
        await user.type(screen.getByLabelText("Instructor 1 name"), "Blair");
        expect(screen.getByText(/SW101 is locked to Alex/)).toBeVisible();
        expect(screen.getByRole("button", { name: "Save instructors" })).toBeDisabled();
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
        expect(await screen.findByText(/Upload a CSV on Home/)).toBeVisible();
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

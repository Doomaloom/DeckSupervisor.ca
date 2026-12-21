import { act, screen, waitFor } from "@testing-library/react";
import { customRender } from "../../../test/render";
import { readyStore } from "../../../test/readyStore";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import InstructorLayout from "../InstructorLayout/InstructorLayout.component";
import MyClasses from "../MyClasses/MyClasses.component";
const mock = vi.hoisted(() => ({
    auth: {
        user: { id: "account-a" } as { id: string } | null,
        loading: false,
        capabilities: undefined as undefined | { accountId: string },
        workflowCapabilities: { instructor: true, supervisor: false },
        signOut: vi.fn(),
    },
    fetchInstructorSessions: vi.fn(),
    fetchInstructorClasses: vi.fn(),
}));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => mock.auth }));
vi.mock(
    "../../../lib/serverApi",
    () => ({
        fetchInstructorSessions: mock.fetchInstructorSessions,
        fetchInstructorClasses: mock.fetchInstructorClasses,
    }),
);
const sessions = ["session-a", "session-b"].map((id) => ({
    id,
    session_day: "Mo",
    session_season: "Fall",
    session_year: 2026,
    start_date: "2026-10-05",
    end_date: "2026-10-26",
    location: id,
    weeks: ["2026-10-05"],
}));
const course = (id: string) => ({
    id,
    session_id: id,
    assignment_id: id,
    instructor: "Alex",
    code: id,
    level: id,
    start_time: "09:00:00",
    end_time: "09:30:00",
});
beforeEach(() => {
    mock.auth.user = { id: "account-a" };
    mock.auth.capabilities = undefined;
    sessionStorage.clear();
    mock.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions });
    mock.fetchInstructorClasses.mockReset().mockImplementation(async (
        id: string,
    ) => ({ classes: [course(id)] }));
});
function View() {
    return (
        <MemoryRouter initialEntries={["/instructor/my-classes"]}>
            <InstructorLayout>
                <MyClasses />
            </InstructorLayout>
        </MemoryRouter>
    );
}
it("keeps same-weekday sessions distinct, remembers selection on reload, and fetches metadata only", async () => {
    sessionStorage.setItem("instructor-session:account-a", "session-b");
    const view = customRender(<View />, { store: readyStore() });
    await screen.findByRole("link", { name: /Plan session-b/ });
    view.unmount();
    customRender(<View />, { store: readyStore() });
    await screen.findByRole("link", { name: /Plan session-b/ });
    expect(sessionStorage.getItem("instructor-session:account-a")).toBe(
        "session-b",
    );
});
it("remounts on account switch and rejects the previous account’s delayed class response", async () => {
    let finish: (value: unknown) => void = () => { };
    mock.fetchInstructorClasses.mockImplementationOnce(() =>
        new Promise((resolve) => {
            finish = resolve;
        })
    );
    sessionStorage.setItem("instructor-session:account-a", "session-a");
    const view = customRender(<View />, { store: readyStore() });
    await waitFor(() => expect(mock.fetchInstructorClasses).toHaveBeenCalled());
    mock.auth.user = { id: "account-b" };
    mock.fetchInstructorSessions.mockResolvedValue({ sessions: [] });
    view.rerender(<View />);
    await screen.findByRole("link", { name: "Choose a session" });
    await act(async () => finish({ classes: [course("private-account-a")] }));
    expect(screen.queryByRole("link", { name: /private-account-a/ })).not
        .toBeInTheDocument();
});
it("denies direct guest routes without instructor fetches", () => {
    mock.auth.user = null;
    customRender(<View />, { store: readyStore() });
    expect(screen.getByText("Sign in to Instructor View")).toBeVisible();
    expect(mock.fetchInstructorClasses).not.toHaveBeenCalled();
    expect(mock.fetchInstructorSessions).not.toHaveBeenCalled();
});

it("loads the selected schedule and classes together without retaining old assignments", async () => {
    mock.auth.capabilities = { accountId: "account-a" };
    sessionStorage.setItem("instructor-session:account-a", "session-b");
    mock.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [course("session-b")] });
    const view = customRender(<View />, { store: readyStore() });
    await screen.findByRole("link", { name: /Plan session-b/ });
    expect(mock.fetchInstructorSessions.mock.calls).toEqual([["session-b"]]);
    expect(mock.fetchInstructorClasses).not.toHaveBeenCalled();
    view.unmount();
    mock.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [] });
    customRender(<View />, { store: readyStore() });
    await screen.findByText(/No classes are linked/);
    expect(mock.fetchInstructorClasses).not.toHaveBeenCalled();
    expect(mock.fetchInstructorSessions).toHaveBeenCalledTimes(2);
});

it("rejects an embedded class from another session", async () => {
    mock.auth.capabilities = { accountId: "account-a" };
    sessionStorage.setItem("instructor-session:account-a", "session-b");
    mock.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [course("session-a")] });
    customRender(<View />, { store: readyStore() });
    await screen.findByText(/Unable to load classes/);
    expect(mock.fetchInstructorClasses).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: /Plan session-a/ })).toBeNull();
});

// Exercise the same instructor routing and membership rules with both fixture and UUID session IDs.
import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { InstructorSessionProvider, useInstructorSession } from "./InstructorSessionContext";

export type ReadApi = { fetchInstructorSessions: Mock; fetchInstructorClasses: Mock };
export type Context = {
    api: ReadApi;
    /** The signed-in account exposed by the auth provider. */
    auth: { userId: string };
    ids: { a: string; b: string };
    wrap: (children: React.ReactElement) => React.ReactElement;
    /** Runs before every test (signs the store in). */
    prepare: () => void;
    /** Switch both the auth provider and the store identity. */
    switchAccount: (userId: string) => void;
};

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

export function defineInstructorReadScenarios(name: string, ctx: Context) {
    const { api, auth, ids } = ctx;
    const sessions = [ids.a, ids.b].map((id) => ({
        id, session_day: "Monday", session_season: "Fall", session_year: 2026, location: `Pool ${id.slice(-2)}`,
        start_date: "2026-10-05", end_date: "2026-10-26", weeks: ["2026-10-05"],
    }));
    const course = (id: string) => ({
        id: `class-${id}`, session_id: id, assignment_id: `as-${id}`, instructor: "Alex", code: `code-${id.slice(-2)}`,
        level: "Splash 1", start_time: "09:00:00", end_time: "09:30:00",
    });
    let state: ReturnType<typeof useInstructorSession>;
    const renders: string[] = [];
    let navigateTo: (to: string) => void = () => {};

    function Probe() {
        state = useInstructorSession();
        renders.push(`${state.sessionId}|${state.loading ? "busy" : "idle"}|${state.classes.length}`);
        const navigate = useNavigate();
        navigateTo = (to) => navigate(to);
        return (
            <div data-testid="state">
                {[
                    state.sessionsLoading ? "loading" : "ready",
                    state.sessionId,
                    state.loading ? "busy" : "idle",
                    state.error,
                    state.classes.map((c) => c.code).join(","),
                ].join("|")}
            </div>
        );
    }
    const text = () => screen.getByTestId("state").textContent;
    const tree = (path: string, strict = false) => {
        const inner = ctx.wrap(
            <MemoryRouter initialEntries={[path]}>
                <InstructorSessionProvider>
                    <Probe />
                </InstructorSessionProvider>
            </MemoryRouter>,
        );
        return strict ? <React.StrictMode>{inner}</React.StrictMode> : inner;
    };
    const mount = (path = "/", strict = false) => render(tree(path, strict));

    describe(`instructor provider reads (${name})`, () => {
        let errors: ReturnType<typeof vi.spyOn>;
        beforeEach(() => {
            sessionStorage.clear();
            auth.userId = "user-a";
            api.fetchInstructorSessions.mockReset().mockResolvedValue({ sessions });
            api.fetchInstructorClasses.mockReset().mockImplementation(async (id: string) => ({ classes: [course(id)] }));
            errors = vi.spyOn(console, "error").mockImplementation(() => {});
            ctx.prepare();
        });
        afterEach(() => {
            errors.mockRestore();
        });

        it("opens the remembered session and its classes with one schedule request", async () => {
            sessionStorage.setItem("instructor-session:user-a", ids.b);
            api.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [course(ids.b)] });
            mount();
            await waitFor(() => expect(text()).toBe(`ready|${ids.b}|idle||code-${ids.b.slice(-2)}`));
            expect(api.fetchInstructorSessions).toHaveBeenCalledExactlyOnceWith(ids.b);
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        });

        it("ignores a remembered class if its session is absent from the fresh schedule", async () => {
            sessionStorage.setItem("instructor-session:user-a", ids.b);
            api.fetchInstructorSessions.mockResolvedValueOnce({ sessions: [sessions[0]], classes: [course(ids.b)] });
            mount();
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            expect(state.classes).toEqual([]);
            expect(sessionStorage.getItem("instructor-session:user-a")).toBeNull();
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        });

        it("makes no classes request while nothing is selected", async () => {
            mount();
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            expect(api.fetchInstructorSessions).toHaveBeenCalledExactlyOnceWith();
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        });

        it("shares one schedule read across StrictMode mounts and prefers the deep link", async () => {
            sessionStorage.setItem("instructor-session:user-a", ids.b);
            api.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [course(ids.a)] });
            mount(`/?session=${ids.a}`, true);
            await waitFor(() => expect(text()).toBe(`ready|${ids.a}|idle||code-${ids.a.slice(-2)}`));
            expect(api.fetchInstructorSessions).toHaveBeenCalledExactlyOnceWith(ids.a);
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        });

        it("shows the text of a failed sessions read, reads nothing else, and refresh() reads again and recovers", async () => {
            api.fetchInstructorSessions.mockReset().mockRejectedValueOnce(new Error("Sessions unavailable")).mockResolvedValue({ sessions });
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            mount();
            await waitFor(() => expect(text()).toBe("ready||idle|Sessions unavailable|"));
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
            act(() => state.refresh());
            await waitFor(() => expect(text()).toBe(`ready|${ids.a}|idle||code-${ids.a.slice(-2)}`));
            expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(2);
            expect(api.fetchInstructorClasses.mock.calls).toEqual([[ids.a]]);
        });

        it("shows the text of a failed classes read with an empty class list", async () => {
            api.fetchInstructorClasses.mockReset().mockRejectedValue(new Error("Classes unavailable"));
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            mount();
            await waitFor(() => expect(text()).toBe(`ready|${ids.a}|idle|Classes unavailable|`));
        });

        it("revalidates assignments on refresh and accepts an empty class list", async () => {
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            api.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [course(ids.a)] })
                .mockResolvedValueOnce({ sessions, classes: [] });
            mount();
            await waitFor(() => expect(text()).toContain("|idle||code-"));
            act(() => state.refresh());
            await waitFor(() => expect(text()).toBe(`ready|${ids.a}|idle||`));
            expect(api.fetchInstructorSessions.mock.calls).toEqual([[ids.a], [ids.a]]);
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        });

        it("consumes the opening classes once and rechecks each later selection, including a switch back", async () => {
            api.fetchInstructorSessions.mockResolvedValueOnce({ sessions, classes: [course(ids.a)] });
            mount(`/?session=${ids.a}`);
            await waitFor(() => expect(text()).toContain("|idle||code-"));
            act(() => state.selectSession(ids.b));
            await waitFor(() => expect(text()).toContain(`|${ids.b}|idle||code-`));
            api.fetchInstructorClasses.mockResolvedValueOnce({ classes: [] });
            act(() => state.selectSession(ids.a));
            await waitFor(() => expect(text()).toBe(`ready|${ids.a}|idle||`));
            expect(api.fetchInstructorClasses.mock.calls).toEqual([[ids.b], [ids.a]]);
        });

        it("classes are tied to the selected session: a late class list of the previous session is never shown", async () => {
            const late = deferred<{ classes: unknown[] }>();
            api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => late.promise)
                .mockImplementation(async (id: string) => ({ classes: [course(id)] }));
            mount();
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            act(() => state.selectSession(ids.a));
            await waitFor(() => expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(1));
            expect(state.loading).toBe(true);
            act(() => state.selectSession(ids.b));
            await waitFor(() => expect(text()).toBe(`ready|${ids.b}|idle||code-${ids.b.slice(-2)}`));
            await act(async () => late.resolve({ classes: [{ ...course(ids.a), code: "STALE-A" }] }));
            expect(text()).toBe(`ready|${ids.b}|idle||code-${ids.b.slice(-2)}`);
            expect(api.fetchInstructorClasses.mock.calls).toEqual([[ids.a], [ids.b]]);
        });

        it("the classes of a session never flash as 'loaded and empty': no render has the session selected, loading off and no classes before its list arrived", async () => {
            const hold = deferred<{ classes: unknown[] }>();
            api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => hold.promise);
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            renders.length = 0;
            mount();
            await waitFor(() => expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(1));
            expect(renders.filter((r) => r.startsWith(`${ids.a}|`))).not.toContain(`${ids.a}|idle|0`);
            await act(async () => hold.resolve({ classes: [course(ids.a)] }));
            await waitFor(() => expect(renders.at(-1)).toBe(`${ids.a}|idle|1`));
            expect(renders.filter((r) => r.startsWith(`${ids.a}|`))).not.toContain(`${ids.a}|idle|0`);
        });

        it("a late class FAILURE of the previous session is never shown either", async () => {
            const late = deferred<{ classes: unknown[] }>();
            api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => late.promise)
                .mockImplementation(async (id: string) => ({ classes: [course(id)] }));
            mount();
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            act(() => state.selectSession(ids.a));
            await waitFor(() => expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(1));
            act(() => state.selectSession(ids.b));
            await waitFor(() => expect(text()).toContain(`|${ids.b}|idle||`));
            await act(async () => late.reject(new Error("A broke")));
            expect(text()).not.toContain("A broke");
        });

        it("a ?session= link wins over the stored selection, is applied once per navigation and does not come back after a manual choice", async () => {
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            mount(`/?session=${ids.b}`);
            await waitFor(() => expect(text()).toBe(`ready|${ids.b}|idle||code-${ids.b.slice(-2)}`));
            act(() => state.selectSession(ids.a));
            await waitFor(() => expect(text()).toContain(`|${ids.a}|idle||code-`));
            // The same location (same key) must not re-apply the link when state changes again.
            act(() => state.refresh());
            await waitFor(() => expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(2));
            await waitFor(() => expect(text()).toContain(`|${ids.a}|idle||code-`));
            expect(state.sessionId).toBe(ids.a);
            expect(sessionStorage.getItem("instructor-session:user-a")).toBe(ids.a);
        });

        it("opening a different link navigates to that session and reads its classes only", async () => {
            mount(`/?session=${ids.a}`);
            await waitFor(() => expect(text()).toBe(`ready|${ids.a}|idle||code-${ids.a.slice(-2)}`));
            await act(async () => navigateTo(`/x?session=${ids.b}`));
            await waitFor(() => expect(text()).toBe(`ready|${ids.b}|idle||code-${ids.b.slice(-2)}`));
            expect(api.fetchInstructorClasses.mock.calls).toEqual([[ids.a], [ids.b]]);
            await act(async () => navigateTo("/y?session=unknown"));
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            expect(sessionStorage.getItem("instructor-session:user-a")).toBeNull();
        });

        it("a sessions answer for the previous account never reaches the next account's provider", async () => {
            const lateSessions = deferred<{ sessions: unknown[] }>();
            api.fetchInstructorSessions.mockReset().mockImplementationOnce(() => lateSessions.promise)
                .mockResolvedValue({ sessions: [] });
            const view = mount();
            await waitFor(() => expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1));
            ctx.switchAccount("user-b");
            view.rerender(tree("/"));
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            await act(async () => lateSessions.resolve({ sessions }));
            expect(text()).toBe("ready||idle||");
            expect(state.sessions).toEqual([]);
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
        });

        it("a classes answer for the previous account never reaches the next account's provider", async () => {
            const lateClasses = deferred<{ classes: unknown[] }>();
            api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => lateClasses.promise);
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            const view = mount();
            await waitFor(() => expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(1));
            api.fetchInstructorSessions.mockResolvedValue({ sessions: [] });
            ctx.switchAccount("user-b");
            view.rerender(tree("/"));
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            await act(async () => lateClasses.resolve({ classes: [{ ...course(ids.a), code: "PRIVATE-A" }] }));
            expect(text()).toBe("ready||idle||");
            expect(state.classes).toEqual([]);
        });

        it("unmounting while the sessions read is pending ends quietly: no classes request, no console error, no storage write", async () => {
            const pending = deferred<{ sessions: unknown[] }>();
            api.fetchInstructorSessions.mockReset().mockImplementationOnce(() => pending.promise);
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            const view = mount();
            await waitFor(() => expect(api.fetchInstructorSessions).toHaveBeenCalledTimes(1));
            view.unmount();
            await act(async () => pending.resolve({ sessions }));
            expect(api.fetchInstructorClasses).not.toHaveBeenCalled();
            expect(errors).not.toHaveBeenCalled();
            expect(sessionStorage.getItem("instructor-session:user-a")).toBe(ids.a);
        });

        it("unmounting while the classes read is pending ends quietly", async () => {
            const pending = deferred<{ classes: unknown[] }>();
            api.fetchInstructorClasses.mockReset().mockImplementationOnce(() => pending.promise);
            sessionStorage.setItem("instructor-session:user-a", ids.a);
            const view = mount();
            await waitFor(() => expect(api.fetchInstructorClasses).toHaveBeenCalledTimes(1));
            view.unmount();
            await act(async () => pending.resolve({ classes: [course(ids.a)] }));
            expect(errors).not.toHaveBeenCalled();
        });

        it("the instructor selection key is written only for the signed-in user and never prefixed with the storage scope", async () => {
            mount();
            await waitFor(() => expect(text()).toBe("ready||idle||"));
            act(() => state.selectSession(ids.b));
            await waitFor(() => expect(text()).toContain(`|${ids.b}|idle||code-`));
            const keys = Object.keys({ ...sessionStorage });
            expect(keys).toEqual(["instructor-session:user-a"]);
        });
    });
}

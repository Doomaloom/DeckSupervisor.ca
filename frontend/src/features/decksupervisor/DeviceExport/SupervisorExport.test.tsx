import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gate } from "../../../test/fakeBackend";
import { SupervisorExport } from "./SupervisorExport";

const mocks = vi.hoisted(() => ({
    setup: vi.fn(), registry: vi.fn(), roster: vi.fn(), plans: vi.fn(), publish: vi.fn(), renew: vi.fn(), close: vi.fn(),
    clear: () => {},
    workspace: { isLocked: false, accountId: "account", workspace: {}, onClear: (callback: () => void) => {
        mocks.clear = callback;
        return () => {};
    } },
}));
vi.mock("../../../app/providers/PrivateWorkspaceContext", () => ({ usePrivateWorkspace: () => mocks.workspace }));
vi.mock("../../../lib/api/devices/exports", () => ({ publishExports: mocks.publish, renewExports: mocks.renew, closeExports: mocks.close }));
vi.mock("../../../lib/api/sessions/setup", () => ({ getSessionSetup: mocks.setup }));
vi.mock("../../../lib/api/staffing/lessonPlanBatch", () => ({ fetchFreshLessonPlans: mocks.plans }));
vi.mock("../../../lib/api/results/results", () => ({ fetchResultRegistry: mocks.registry }));
vi.mock("../../../shared/rosters/privateRoster", () => ({ loadRostersFromWorkspace: mocks.roster }));

const names = ["Alex", "Sam"];
const makeDetail = (names: string[]) => ({
    session: { id: "session" }, pools: [],
    instructors: names.map(name => ({ id: name, display_name: name, active: true })),
    classes: names.map(name => ({
        id: name, session_instructor_id: name, code: name, level: "Swimmer 1", start_time: "09:00",
    })),
});
const detail = makeDetail(names);
const show = (id = "session") => <MemoryRouter><SupervisorExport key={id} sessionId={id} /></MemoryRouter>;
const host = { id: "room", hostToken: "host", expiresAt: "" };
const codes = [{ instructor: "Alex", code: "012345" }, { instructor: "Sam", code: "654321" }];
function mockSession(names: string[]) {
    mocks.setup.mockResolvedValue({ detail: makeDetail(names), progress: {}, record: {
        session_id: "session", revision: 1,
        data: { assignments: names.map(name => ({ instructorId: name, classIds: [name] })) },
    } });
    mocks.registry.mockResolvedValue({ sessionId: "session", datasetId: "dataset", courses: names.map(name => ({
        classId: name, instructorId: name, sourceId: name, lessonDates: ["2026-10-05"],
        swimmers: [{ sourceId: name, enrollmentId: name }],
    })) });
    mocks.roster.mockResolvedValue({ students: names.map(name => ({
        class_id: name, enrolment_id: name, name: name + " swimmer", phone: "private",
    })) });
}
beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    host.expiresAt = new Date(Date.now() + 300_000).toISOString();
    mockSession(names);
    mocks.plans.mockResolvedValue({ plans: [] });
    mocks.publish.mockResolvedValue({ ...host, codes });
    mocks.renew.mockResolvedValue(undefined);
    mocks.close.mockResolvedValue(undefined);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("requires the saved setup before reading a roster or publishing", async () => {
    mocks.setup.mockResolvedValueOnce({ detail, progress: {}, record: null });
    render(show());
    expect(await screen.findByRole("link", { name: "session setup" })).toBeVisible();
    expect(mocks.roster).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
});

it("identifies duplicate tablet profile names before reading a roster or publishing", async () => {
    mockSession(["Alex", " Alex "]);
    render(show());
    expect(await screen.findByRole("alert")).toHaveTextContent(/more than one instructor is named “Alex”/i);
    expect(screen.getByRole("link", { name: "Manage Session" })).toHaveAttribute("href", "/manage-sessions");
    expect(mocks.roster).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
});

it("supports the setup roster limit and rejects larger sessions before reading plans", async () => {
    const teachers = Array.from({ length: 100 }, (_, i) => "Teacher " + i);
    mockSession(teachers);
    const page = render(show());
    await screen.findByText("012345");
    expect(mocks.publish.mock.calls[0][1]).toHaveLength(100);
    page.unmount();
    mockSession([...teachers, "Extra"]);
    render(show());
    expect(await screen.findByRole("alert")).toHaveTextContent(/up to 100 assigned instructors/);
    expect(mocks.roster).toHaveBeenCalledTimes(1);
    expect(mocks.plans).toHaveBeenCalledTimes(100);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
});

it.each(["departure", "failure"])("limits simultaneous plan reads and aborts the batch on %s", async reason => {
    mockSession(Array.from({ length: 8 }, (_, i) => "Teacher " + i));
    const pending = gate<{ plans: [] }>();
    mocks.plans.mockReturnValue(pending.promise);
    const page = render(show());
    await waitFor(() => expect(mocks.plans).toHaveBeenCalledTimes(4));
    if (reason === "departure") {
        page.unmount();
        await act(async () => pending.release({ plans: [] }));
    } else {
        pending.fail(new Error());
        await screen.findByRole("alert");
    }
    expect(mocks.plans).toHaveBeenCalledTimes(4);
    for (const [, , options] of mocks.plans.mock.calls) expect(options.signal.aborted).toBe(true);
    expect(mocks.publish).not.toHaveBeenCalled();
});

it("publishes one package per teacher automatically and stops when switching sessions", async () => {
    const view = render(show());
    expect(await screen.findByText("012345")).toBeVisible();
    expect(screen.getByText("654321")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/swimmer/)).toBeNull();
    expect(mocks.publish.mock.calls[0][1].map((item: { package: { courses: unknown[] } }) => item.package.courses))
        .toEqual(names.map(name => [expect.objectContaining({ swimmers: [{ sourceId: name, name: name + " swimmer" }] })]));
    expect(sessionStorage.getItem("device-export:account:session")).toBe(JSON.stringify(host));
    view.rerender(show("new-session"));
    expect(screen.queryByText("012345")).toBeNull();
    expect(mocks.close).toHaveBeenCalledWith(host);
    await screen.findByRole("alert");
    expect(mocks.publish).toHaveBeenCalledTimes(1);
});

it("suspends on pagehide and resumes the same window on reload, then clears on lock", async () => {
    const page = render(show());
    await screen.findByText("012345");
    fireEvent(window, new Event("pagehide"));
    expect(mocks.close).toHaveBeenCalledWith(host, true);
    page.unmount();
    vi.stubGlobal("performance", { now: () => 1, getEntriesByType: () => [{ type: "reload" }] });
    const rotated = { ...host, hostToken: "replacement" };
    const confirming = gate<void>();
    mocks.publish.mockResolvedValueOnce({ ...rotated, codes });
    mocks.renew.mockReturnValueOnce(confirming.promise);
    render(show());
    await waitFor(() => expect(mocks.renew).toHaveBeenCalledWith("session", rotated, expect.any(AbortSignal)));
    expect(screen.queryByText("012345")).toBeNull();
    confirming.release();
    await screen.findByText("012345");
    expect(mocks.publish).toHaveBeenLastCalledWith("session", expect.any(Array), host);
    act(() => mocks.clear());
    expect(screen.queryByText("012345")).toBeNull();
    expect(mocks.close).toHaveBeenLastCalledWith(rotated);
});

it("closes the previous host if a reload response is lost after leaving", async () => {
    const delayed = gate<Response>();
    mocks.publish.mockReturnValueOnce(delayed.promise);
    sessionStorage.setItem("device-export:account:session", JSON.stringify(host));
    vi.stubGlobal("performance", { now: () => 1, getEntriesByType: () => [{ type: "reload" }] });
    const page = render(show());
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledWith("session", expect.any(Array), host));
    page.unmount();
    await act(async () => delayed.fail(new Error("Connection lost")));
    expect(mocks.close).toHaveBeenCalledWith(host);
    expect(mocks.renew).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("device-export:account:session")).toBeNull();
});

it("clears codes after a stalled heartbeat and stops renewing even if close fails", async () => {
    vi.useFakeTimers();
    mocks.renew.mockReturnValueOnce(gate<void>().promise);
    mocks.close.mockRejectedValueOnce(new Error("Connection lost"));
    await act(async () => { render(show()); });
    expect(screen.getByText("012345")).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(mocks.renew).toHaveBeenCalledTimes(1);
    expect(mocks.renew.mock.calls[0][2].aborted).toBe(true);
    expect(mocks.close).toHaveBeenCalledWith(host);
    expect(screen.queryByText("012345")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(/interrupted/);
    expect(sessionStorage.getItem("device-export:account:session")).toBeNull();
});

it("closes a late publication even if the page has already unmounted", async () => {
    let finish!: (result: unknown) => void;
    mocks.publish.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const page = render(show());
    await waitFor(() => expect(mocks.publish).toHaveBeenCalled());
    page.unmount();
    finish({ ...host, codes });
    await waitFor(() => expect(mocks.close).toHaveBeenCalled());
});

it("waits for an explicit refresh at five minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(host.expiresAt) - 300_000);
    await act(async () => { render(show()); });
    await act(async () => vi.advanceTimersByTimeAsync(299_999));
    expect(mocks.renew).toHaveBeenCalledTimes(14);
    expect(screen.getByText("012345")).toBeVisible();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("012345")).toBeNull();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    mocks.publish.mockResolvedValueOnce({ ...host, expiresAt: new Date(Date.now() + 300_000).toISOString(),
        codes: [{ instructor: "Sam", code: "000123" }] });
    await act(async () => { fireEvent.click(screen.getByText("Refresh codes")); });
    expect(screen.getByText("000123")).toBeVisible();
});

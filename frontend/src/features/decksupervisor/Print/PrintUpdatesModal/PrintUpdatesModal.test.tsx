import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PrintUpdatesModal from "./PrintUpdatesModal.component";

const m = vi.hoisted(() => ({ print: vi.fn(), close: vi.fn(), open: vi.fn() }));
vi.mock("../../../../workflows/swimming/print/attendance/openAttendancePrintWindow", () => ({
    openAttendancePrintWindow: m.open,
}));
vi.mock("../../../../workflows/swimming/print/attendance/printAttendanceHtml", () => ({ printAttendanceHtml: m.print }));

const id = "00000000-0000-4000-8000-0000000000e2";
const row = { class_id: "00000000-0000-4000-8000-0000000000e3", revision: "00000000-0000-4000-8000-0000000000e4", code: "A", changed_at: "2026-10-08T12:00:00Z" };
const path = `/api/sessions/${id}/print-updates`;
const request = vi.fn();
const setup = (revision = row.revision) => {
    const items = [{ template: "Splash1", roster: { code: "A", level: "Splash 1", serviceName: "Splash 1", time: "", instructor: "", location: "", schedule: "", students: [{ name: "Alice" }] } }];
    const sheets = new Map(revision ? [[row.class_id, { revision, items }]] : []);
    render(<PrintUpdatesModal sheets={sheets} sessionId={id} sessionTitle="Fall" isGuest={false} onClose={vi.fn()} />);
};
const button = (name: string) => screen.findByRole("button", { name });
const click = async (name: string) => fireEvent.click(await button(name));

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", request);
    request.mockImplementation(() => Response.json({ updates: [row] }));
    m.open.mockReturnValue({ close: m.close });
    m.print.mockResolvedValue({ status: "printed" });
});
afterEach(() => { vi.unstubAllGlobals(); });

it.each(["Mark printed", "Dismiss selected"])("sends the displayed revision on %s and reloads after 204", async action => {
    setup();
    await button("Print selected");
    if (action === "Mark printed") {
        await click("Print selected");
        await button(action);
        expect(m.print.mock.calls[0][0].rosters[0].roster.students).toEqual([{ name: "Alice" }]);
    }
    request.mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(Response.json({ updates: [{ ...row, revision: "next" }] }));
    await click(action);
    expect(await screen.findByText(/changed again/)).toHaveTextContent("Check A");
    const posts = request.mock.calls.filter(([, init]) => init.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toEqual(path + "/resolve");
    expect(JSON.parse(posts[0][1].body)).toEqual({ updates: [{ class_id: row.class_id, revision: row.revision }] });
    expect(await button("Print selected")).toBeDisabled();
});

it.each(["", "stale"])("permits dismissal without matching workspace proof (%s)", async revision => {
    setup(revision);
    expect(await button("Print selected")).toBeDisabled();
    request.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json({ updates: [] }));
    await click("Dismiss selected");
    expect(await screen.findByText(/1 class dismissed/)).toBeVisible();
});

it("rejects an intervening upload before printing", async () => {
    setup();
    await button("Print selected");
    request.mockResolvedValueOnce(Response.json({ updates: [{ ...row, revision: "next" }] }));
    await click("Print selected");
    expect(await screen.findByRole("alert")).toHaveTextContent("queue changed");
    expect(m.print).not.toHaveBeenCalled();
    expect(m.close).toHaveBeenCalled();
});

it("keeps cancelled print jobs queued and handles failures during resolve and reconciliation", async () => {
    setup();
    await click("Print selected");
    await click("Keep queued");
    expect(request.mock.calls.every(([, init]) => !init.method)).toBe(true);
    request.mockResolvedValueOnce(new Response("Offline", { status: 500 }));
    await click("Dismiss selected");
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    request.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(new Response("Offline", { status: 500 }));
    await click("Dismiss selected");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify");
    expect(screen.queryByText(/1 class dismissed/)).toBeNull();
    await click("Refresh");
    expect(await button("Print selected")).toBeEnabled();
});

it.each([{ sessionId: id, isGuest: true }, { sessionId: null, isGuest: false }])(
    "keeps the queue offline outside a signed-in session", props => {
        render(<PrintUpdatesModal {...props} sheets={new Map()} sessionTitle="Fall" onClose={vi.fn()} />);
        expect(request).not.toHaveBeenCalled();
    },
);

it("shows a load failure and retries with the same scoped endpoint", async () => {
    request.mockResolvedValueOnce(new Response("Offline", { status: 500 }));
    setup();
    expect(screen.getByRole("status")).toHaveTextContent("Loading updates");
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(screen.queryByText(/No classes are waiting/)).toBeNull();
    await click("Refresh");
    expect(await button("Print class A")).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, init] of request.mock.calls) {
        expect(url).toBe(path);
        expect(init.credentials).toBe("include");
    }
});

it("rejects duplicate IDs and untrusted metadata before opening a popup", async () => {
    request.mockResolvedValueOnce(Response.json({ updates: [row, row] }));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid print updates");
    expect(m.open).not.toHaveBeenCalled();
});

it("reserves the popup during the click and waits for explicit confirmation", async () => {
    setup();
    fireEvent.click(await button("Print class A"));
    expect(m.open).toHaveBeenCalledTimes(1);
    expect(await button("Mark printed")).toBeVisible();
    await click("Keep queued");
    expect(await button("Print class A")).toBeEnabled();
    expect(request.mock.calls.every(([, init]) => !init.method)).toBe(true);
});

it("keeps the queue intact when a popup is blocked or printing fails", async () => {
    setup();
    m.open.mockReturnValueOnce(null);
    await click("Print class A");
    expect(await screen.findByRole("alert")).toHaveTextContent(/popup was blocked/);
    expect(request).toHaveBeenCalledTimes(1);
    m.print.mockResolvedValueOnce({ status: "failed", error: new Error("Printer offline") });
    await click("Print class A");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Printer offline"));
    expect(m.close).toHaveBeenCalledOnce();
    expect(await button("Print class A")).toBeEnabled();
    expect(request.mock.calls.every(([, init]) => !init.method)).toBe(true);
});

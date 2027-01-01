import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import Requests from "./Requests.component";

vi.mock("../../../app/providers/AuthContext", () => {
    const auth = {
        user: { id: "programmer" },
        capabilities: {
            accountId: "programmer", emailConfirmed: true,
            roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "pool" }] }],
        },
    };
    return { useAuth: () => auth };
});
const program = "00000000-0000-0000-0000-000000005001";
const path = "/api/request-assignments?programId=" + program + "&centreId=pool&include=centres";
const centres = [{ centre_id: "pool", centre_name: "Pool" }];
const version = "2026-03-05T09:30:00.123456+00:00";
const row = (id: string, over: Record<string, unknown> = {}) => ({ id, program_id: program, centre_id: "pool", event_id: "1001", term: "Fall 2026", instructor_label: "Alex", updated_at: version, ...over });
let backend: ReturnType<typeof installFakeBackend>;
const gets = () => backend.calls.filter((c) => c.method === "GET" && c.path === path).length;
const writes = () => backend.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
    backend = installFakeBackend();
    backend.route("GET " + path, () => jsonResponse({ centres, assignments: [row("a1")] }));
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const open = async () => {
    const user = userEvent.setup();
    render(<Requests />);
    await user.click(screen.getByRole("button", { name: "Assignments" }));
    return user;
};

it("reads the assignments and centre names in one scoped GET with credentials", async () => {
    await open();
    await waitFor(() => expect(gets()).toBe(1));
    expect(backend.fetchMock.mock.calls[0][0]).toBe(path);
    expect(backend.fetchMock.mock.calls[0][1]).toEqual({ credentials: "include", headers: { "Content-Type": "application/json" }, body: undefined });
    expect(await screen.findByText(/Alex/)).toBeVisible();
});

it("shares one in-flight read during a StrictMode remount", async () => {
    render(<StrictMode><Requests /></StrictMode>);
    await waitFor(() => expect(gets()).toBeGreaterThanOrEqual(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(gets()).toBe(1);
});

it("a null list is the empty state; a failed read shows the server text", async () => {
    backend.route("GET " + path, () => jsonResponse({ centres, assignments: null }));
    const user = await open();
    expect(await screen.findByText(/No saved assignments/)).toBeVisible();
    expect(user).toBeDefined();
});

it("a failed read shows the server text", async () => {
    backend.route("GET " + path, () => textResponse("Offline", 503));
    render(<Requests />);
    expect(await screen.findByText("Offline")).toBeVisible();
});

it("posts a scoped assignment and lists it without another GET", async () => {
    backend.route("GET " + path, () => jsonResponse({ centres, assignments: [] }));
    backend.route("POST /api/request-assignments", () => jsonResponse({ assignment: row("a2", { instructor_label: "Casey" }) }));
    const user = await open();
    await screen.findByText(/No saved assignments/);
    await user.type(screen.getByLabelText("Event ID"), "1001");
    await user.type(screen.getByLabelText("Term"), "Fall 2026");
    await user.type(screen.getByLabelText("Location"), "Pool");
    await user.type(screen.getByLabelText("Instructor"), "Casey");
    await user.click(screen.getByRole("button", { name: /Save Assignment/i }));
    expect(await screen.findByText("Assignment saved.")).toBeVisible();
    expect(writes()).toEqual([{ method: "POST", path: "/api/request-assignments", body: { program_id: program, centre_id: "pool", event_id: "1001", term: "Fall 2026", instructor_label: "Casey" } }]);
    expect(gets()).toBe(1);
});

it("a refused create shows the server text and keeps the draft", async () => {
    backend.route("GET " + path, () => jsonResponse({ centres, assignments: [] }));
    backend.route("POST /api/request-assignments", () => textResponse("Duplicate assignment", 409));
    const user = await open();
    await screen.findByText(/No saved assignments/);
    await user.type(screen.getByLabelText("Event ID"), "1001");
    await user.type(screen.getByLabelText("Term"), "Fall 2026");
    await user.type(screen.getByLabelText("Location"), "Pool");
    await user.type(screen.getByLabelText("Instructor"), "Casey");
    await user.click(screen.getByRole("button", { name: /Save Assignment/i }));
    expect(await screen.findByText("Duplicate assignment")).toBeVisible();
    expect(writes()).toHaveLength(1);
    expect(screen.getByLabelText("Instructor")).toHaveValue("Casey");
});

it("delete after confirmation: DELETE /api/request-assignments/<id>; the row goes", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    backend.route("DELETE /api/request-assignments/a1", () => new Response(null, { status: 204 }));
    const user = await open();
    await screen.findByText(/Alex/);
    await user.click(screen.getByRole("button", { name: /Delete/i }));
    expect(await screen.findByText("Assignment deleted.")).toBeVisible();
    expect(writes()).toEqual([{ method: "DELETE", path: "/api/request-assignments/a1", body: { expected_updated_at: version } }]);
    expect(gets()).toBe(1);
});

it("refreshes the scoped list after an edit to an older version is refused", async () => {
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("Instructor"));
    await user.type(screen.getByLabelText("Instructor"), "Chris");
    backend.route("PATCH /api/request-assignments/a1", () => textResponse("not allowed", 403));
    backend.route("GET " + path, () => jsonResponse({
        centres, assignments: [row("a1", { instructor_label: "Lee", updated_at: "2026-03-06T09:30:00Z" })],
    }));
    await user.click(screen.getByRole("button", { name: "Update Assignment" }));
    expect(await screen.findByText("Lee")).toBeVisible();
    expect(screen.getByText(/assignment changed or is no longer available/i)).toBeVisible();
    expect(screen.getByLabelText("Instructor")).toHaveValue("");
    expect(writes()).toEqual([{
        method: "PATCH", path: "/api/request-assignments/a1",
        body: { event_id: "1001", term: "Fall 2026", instructor_label: "Chris", expected_updated_at: version },
    }]);
    expect(gets()).toBe(2);
});

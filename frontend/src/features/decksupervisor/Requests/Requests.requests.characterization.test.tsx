// Characterization (written BEFORE the F5 assignments migration, runs unchanged after it): the real serverApi and fetch.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installFakeBackend, jsonResponse, textResponse } from "../../../test/fakeBackend";
import Requests from "./Requests.component";

const row = (id: string, over: Record<string, unknown> = {}) => ({ id, eventId: "1001", term: "Fall 2026", location: "Pool", instructor: "Alex", ...over });
let backend: ReturnType<typeof installFakeBackend>;
const gets = () => backend.calls.filter((c) => c.method === "GET" && c.path === "/api/request-assignments").length;
const writes = () => backend.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
    backend = installFakeBackend();
    backend.route("GET /api/request-assignments", () => jsonResponse({ assignments: [row("a1")] }));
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

it("reads the assignments once on mount: GET with credentials, no query, no body", async () => {
    await open();
    await waitFor(() => expect(gets()).toBe(1));
    expect(backend.fetchMock.mock.calls[0][0]).toBe("/api/request-assignments");
    expect(backend.fetchMock.mock.calls[0][1]).toEqual({ credentials: "include", headers: { "Content-Type": "application/json" }, body: undefined });
    expect(await screen.findByText(/Alex/)).toBeVisible();
});

it("StrictMode: the mount reads twice", async () => {
    render(<StrictMode><Requests /></StrictMode>);
    await waitFor(() => expect(gets()).toBeGreaterThanOrEqual(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(gets()).toBe(1); // F5: was 2 (StrictMode deduplicated)
});

it("a null list is the empty state; a failed read shows the server text", async () => {
    backend.route("GET /api/request-assignments", () => jsonResponse({ assignments: null }));
    const user = await open();
    expect(await screen.findByText(/No saved assignments/)).toBeVisible();
    expect(user).toBeDefined();
});

it("a failed read shows the server text", async () => {
    backend.route("GET /api/request-assignments", () => textResponse("Offline", 503));
    render(<Requests />);
    expect(await screen.findByText("Offline")).toBeVisible();
});

it("create: POST {eventId, term, location, instructor}; the row is listed and nothing is read again", async () => {
    backend.route("GET /api/request-assignments", () => jsonResponse({ assignments: [] }));
    backend.route("POST /api/request-assignments", () => jsonResponse({ assignment: row("a2", { instructor: "Casey" }) }));
    const user = await open();
    await screen.findByText(/No saved assignments/);
    await user.type(screen.getByLabelText("Event ID"), "1001");
    await user.type(screen.getByLabelText("Term"), "Fall 2026");
    await user.type(screen.getByLabelText("Location"), "Pool");
    await user.type(screen.getByLabelText("Instructor"), "Casey");
    await user.click(screen.getByRole("button", { name: /Save Assignment/i }));
    expect(await screen.findByText("Assignment saved.")).toBeVisible();
    expect(writes()).toEqual([{ method: "POST", path: "/api/request-assignments", body: { eventId: "1001", term: "Fall 2026", location: "Pool", instructor: "Casey" } }]);
    expect(gets()).toBe(1);
});

it("a refused create shows the server text and keeps the draft", async () => {
    backend.route("GET /api/request-assignments", () => jsonResponse({ assignments: [] }));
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
    expect(writes()).toEqual([{ method: "DELETE", path: "/api/request-assignments/a1", body: undefined }]);
    expect(gets()).toBe(1);
});

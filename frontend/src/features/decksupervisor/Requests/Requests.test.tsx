import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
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
const api = vi.hoisted(() => ({ revision: () => 0, list: vi.fn(), create: vi.fn() }));
vi.mock("../../../lib/serverApi", () => ({ requestAssignmentsApi: api }));
beforeEach(() => {
    vi.resetAllMocks();
    api.list.mockResolvedValue({ assignments: [], centres: [{ centre_id: "pool", centre_name: "Pool" }] });
});
it("requires both files before analysis and shows the empty assignment state", async () => {
    render(<Requests />);
    expect(screen.getByRole("button", { name: "Build Summary" })).toBeDisabled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Assignments" }));
    expect(await screen.findByText(/No saved assignments/)).toBeVisible();
});
it("surfaces assignment loading failures", async () => { api.list.mockRejectedValue(new Error("Offline")); vi.spyOn(console, "error").mockImplementation(() => { }); render(<Requests />); expect(await screen.findByText("Offline")).toBeVisible(); });
it("creates an instructor assignment through the nested editor", async () => {
    api.create.mockResolvedValue({ assignment: { id: "a", event_id: "1001", term: "Fall 2026", centre_id: "pool", instructor_label: "Alex" } });
    const user = userEvent.setup();
    render(<Requests />);
    await user.click(screen.getByRole("button", { name: "Assignments" }));
    await user.type(screen.getByLabelText("Event ID"), "1001");
    await user.type(screen.getByLabelText("Term"), "Fall 2026");
    await user.type(screen.getByLabelText("Location"), "Pool");
    await user.type(screen.getByLabelText("Instructor"), "Alex");
    await user.click(screen.getByRole("button", { name: /Save Assignment/i }));
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ event_id: "1001", instructor_label: "Alex" }));
});

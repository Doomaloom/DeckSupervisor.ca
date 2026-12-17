import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import Staff from "./Staff";

const auth = vi.hoisted(() => ({ role: "instructor" }));
vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ capabilities: { accountId: "me", roles: [{ role: auth.role }] } }),
}));

const appointments = {
    programs: [{ id: "swim", name: "Swimming" }],
    centres: [{ id: "cedar", name: "Cedar", familyIds: ["north"] }],
    families: [{ id: "north", name: "North" }],
    programmers: [{ id: "role", displayName: "Jo", own: true, programId: "swim", scopes: [{ id: "scope", familyId: "north" }] }],
    supervisors: [{ id: "other", displayName: "Ali", programId: "swim", canRevoke: false }],
};

function mount(role: string, data = appointments) {
    auth.role = role;
    const fetch = vi.fn(async (url: string) => {
        const result = url === "/api/appointments" ? data
            : url.includes("staff-link-holds") ? { holds: [{ id: "h", reason: "Review", createdAt: "2026-01-01" }] }
            : url.includes("search?") ? { staff: [{ id: "alex", display_name: "Alex" }] }
            : url.includes("regular-lists") ? { lists: [{ familyId: "north", to: "2035-06-01T13:04:33Z" }] }
            : url.endsWith("/staff") ? { staff: { id: "saved" } }
            : url.endsWith("/link") ? { link: { id: "linked" } }
            : {};
        return Response.json(result);
    });
    vi.stubGlobal("fetch", fetch);
    render(<Staff />);
    return { user: userEvent.setup(), fetch };
}
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("does not read staff data for instructors", () => {
    const { fetch } = mount("instructor");
    expect(fetch).not.toHaveBeenCalled();
});

it("uses only the selected assignment, requires confirmation and preserves regular lists", async () => {
    const { user, fetch } = mount("programmer");
    await user.type(await screen.findByLabelText("Part-time employee name"), "Alex");
    await user.click(screen.getByText("Search"));
    await user.click(await screen.findByText(/Alex ·/));
    expect(screen.queryByText("Appoint programmer")).toBeNull();
    expect(screen.queryByText("Revoke designation")).toBeNull();
    expect(fetch).toHaveBeenCalledWith("/api/staff/search?programId=swim&term=Alex&limit=25", expect.anything());
    await user.click(screen.getByText("Designate supervisor"));
    expect(fetch.mock.calls.some(([path]) => path.includes("/supervisors"))).toBe(false);
    await user.click(screen.getByLabelText(/I confirm/));
    await user.click(screen.getByText("Designate supervisor"));
    expect(fetch).toHaveBeenCalledWith("/api/appointments/supervisors", expect.objectContaining({
        method: "POST", body: JSON.stringify({ staff_id: "alex", program_id: "swim", scope_id: "scope", part_time_confirmed: true }),
    }));
    await user.click(screen.getByLabelText("Cedar"));
    await user.click(screen.getByText("Save regular lists"));
    expect(fetch).toHaveBeenCalledWith("/api/staff/alex/regular-lists", expect.objectContaining({
        method: "PUT", body: JSON.stringify({ lists: [{ familyId: "north", effectiveTo: "2035-06-01T13:04:33Z" }, { centreId: "cedar" }] }),
    }));
});

it("uses the saved staff ID to link an account and requires confirmation before ending a role", async () => {
    const { user, fetch } = mount("central_admin");
    await user.type(screen.getByLabelText("Staff reference"), "S1");
    await user.type(screen.getByLabelText("Display name"), "Jo");
    await user.selectOptions(screen.getByLabelText("Employment"), "full_time");
    await user.click(screen.getByText("Save staff record"));
    await screen.findByDisplayValue("saved");
    await user.type(screen.getByLabelText("Account ID"), "account");
    await user.click(screen.getByLabelText("Identity verified"));
    await user.click(screen.getByText("Link account"));
    expect(fetch).toHaveBeenCalledWith("/api/admin/staff/saved/link", expect.objectContaining({
        method: "POST", body: JSON.stringify({ account_id: "account" }),
    }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    await user.click(screen.getByText("End appointment"));
    expect(confirm).toHaveBeenCalledOnce();
    expect(fetch.mock.calls.some(([path]) => path.endsWith("/end"))).toBe(false);
    await user.click(screen.getByText("End appointment"));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/admin/appointments/programmers/role/end", expect.anything()));
    expect(screen.queryByText("Search")).toBeNull();
});

it("warns about citywide consequences and submits a permitted revocation", async () => {
    const { user, fetch } = mount("programmer", {
        ...appointments, supervisors: [{ ...appointments.supervisors[0], canRevoke: true }],
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await user.click(await screen.findByText("Revoke designation"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("citywide Swimming"));
    expect(fetch).toHaveBeenCalledWith("/api/appointments/supervisors/other/revoke", expect.objectContaining({
        method: "POST", body: JSON.stringify({ reason: "citywide_revocation" }),
    }));
});

it("refreshes names and assignments after staff saves and link retirement", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const data = structuredClone(appointments);
    const { user, fetch } = mount("central_admin", data);
    await screen.findByText("Jo · Swimming");
    data.programmers[0].displayName = "Jordan";
    await user.type(screen.getByLabelText("Staff reference"), "S1");
    await user.type(screen.getByLabelText("Display name"), "Jordan");
    await user.selectOptions(screen.getByLabelText("Employment"), "full_time");
    await user.click(screen.getByText("Save staff record"));
    await screen.findByText("Jordan · Swimming");

    await user.type(screen.getByLabelText("Link ID"), "link1");
    await user.selectOptions(screen.getByLabelText("Reason"), "relinked");
    await user.click(screen.getByText("Retire link"));
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url === "/api/appointments")).toHaveLength(3));
    expect(screen.getByText("Jordan · Swimming")).toBeInTheDocument();
    expect(screen.getByText("End assignment")).toBeInTheDocument();

    data.programmers = [];
    await user.clear(screen.getByLabelText("Link ID"));
    await user.type(screen.getByLabelText("Link ID"), "link2");
    await user.selectOptions(screen.getByLabelText("Reason"), "employment_ended");
    await user.click(screen.getByText("Retire link"));
    await waitFor(() => expect(screen.queryByText("End appointment")).toBeNull());
    expect(screen.queryByText("End assignment")).toBeNull();
    expect(screen.queryByText("Jordan · Swimming")).toBeNull();
});

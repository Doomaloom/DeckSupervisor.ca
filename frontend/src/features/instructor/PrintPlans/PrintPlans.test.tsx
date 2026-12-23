import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { InstructorClass, InstructorSession } from "../../../lib/serverApi";
import { installFakeBackend, jsonResponse } from "../../../test/fakeBackend";
import { SavedPlanPrint } from "./PrintPlans.component";

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => ({ user: { id: "account" }, isGuest: false, capabilities: { accountId: "account" }, loading: false }),
}));
afterEach(() => vi.unstubAllGlobals());

it("checks the week once without loading roster identities or writing a missing lesson plan", async () => {
    const backend = installFakeBackend();
    backend.route("POST /api/instructor/sessions/s/plans/read", () => jsonResponse({ plans: [], rosters: [] }));
    render(
        <SavedPlanPrint
            session={{ id: "s" } as InstructorSession}
            course={{ id: "c" } as InstructorClass}
            week="2026-10-05"
        />,
    );
    expect(await screen.findByText(/No saved lesson plan/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Print PDF" })).not.toBeInTheDocument();
    expect(backend.calls).toEqual([{
        method: "POST", path: "/api/instructor/sessions/s/plans/read",
        body: { classes: [{ class_id: "c", weeks: ["2026-10-05"] }], include_rosters: false },
    }]);
});

import { render, screen } from "@testing-library/react";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { MemoryRouter, Navigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT route inventory and per-route access gates of AppRoutes (routes.tsx).
// Expected paths, outcomes and gates are literals read from the code; the real AppRoutes is imported only to render it.
import AppRoutes from "../../routes";

import type { AccountCapabilities } from "../../../lib/serverApi";

type Auth = { isGuest: boolean; accountType: string | null; loading: boolean; user: { id: string } | null; capabilities?: AccountCapabilities; workflowCapabilities: { instructor: boolean; supervisor: boolean } };
const auth = vi.hoisted(() => ({ value: null as unknown as Auth }));
vi.mock("../../providers/AuthContext", () => ({ useAuth: () => auth.value }));
const page = vi.hoisted(() => (name: string) => ({ default: () => <p>{name}</p> }));
vi.mock("../../../shared/pages/ForgotPassword/ForgotPassword.component", () => page("ForgotPasswordPage"));
vi.mock("../../../shared/pages/ResetPassword/ResetPassword.component", () => page("ResetPasswordPage"));
vi.mock("../../../features/instructor/PrintPlans/PrintPlans.component", () => page("PrintPlans"));
vi.mock("../../../features/instructor/ActivityLibrary/ActivityLibrary.component", () => page("ActivityLibrary"));
vi.mock("../../../features/instructor/LessonPlans/LessonPlans.component", () => page("LessonPlans"));
vi.mock("../../../features/instructor/MyClasses/MyClasses.component", () => page("MyClasses"));
vi.mock("../../../features/instructor/Attendance/Attendance.component", () => ({ default: ({ title }: { title?: string }) => <p>Attendance title={title}</p> }));
vi.mock("../../../features/decksupervisor/Setup/SessionSetup", () => ({
    SessionPage: ({ guided }: { guided: boolean }) => <p>{guided ? "GuidedSetup" : "SessionOpening"}</p>,
    SessionPrint: () => <p>SessionPrint</p>,
}));
vi.mock("../../../features/decksupervisor/Dashboard/Dashboard.component", () => page("DashboardPage"));
vi.mock("../../../features/decksupervisor/ManageSessions/ManageSessions.component", () => page("ManageSessionsPage"));
vi.mock("../../../features/decksupervisor/DeviceExport/DeviceExport.component", () => page("DeviceExportPage"));
vi.mock("../../../features/decksupervisor/Print/Print.component", () => page("PrintPage"));
vi.mock("../../../features/decksupervisor/Rosters/Rosters.component", () => page("RostersPage"));
vi.mock("../../../features/decksupervisor/Schematic/Schematic.component", () => page("SchematicPage"));
vi.mock("../../../features/decksupervisor/ReportCards/ReportCards.component", () => page("ReportCardsPage"));
vi.mock("../../../features/decksupervisor/StaffNotes/StaffNotes.component", () => page("StaffNotesPage"));
vi.mock("../../../features/decksupervisor/FullTimerTools/FullTimerTools.component", () => page("FullTimerToolsPage"));
vi.mock("../../../features/decksupervisor/Requests/Requests.component", () => page("RequestsPage"));
vi.mock("../../../shared/pages/SignIn/SignIn.component", () => page("SignInPage"));
vi.mock("../../../shared/pages/Account/Account.component", () => page("AccountPage"));
vi.mock("../../../features/decksupervisor/Staff/Staff", () => page("Staff"));
vi.mock("../../../features/decksupervisor/Team/Team.component", () => page("TeamPage"));
vi.mock("../../../features/decksupervisor/SessionPlanning/SessionPlanning.component", () => page("SessionPlanningPage"));
vi.mock("../../../features/coverage/CoveragePage", () => ({
    default: ({ workspace }: { workspace?: string }) => <p>{workspace === "instructor" ? "InstructorCoveragePage" : "CoveragePage"}</p>,
}));
vi.mock("../../../features/results/Results.component", () => ({ SupervisorResults: () => <p>SupervisorResults</p> }));

const on = { instructor: true, supervisor: true };
const off = { instructor: false, supervisor: false };
const kinds: Record<string, Auth> = {
    loading: { isGuest: true, accountType: null, loading: true, user: null, workflowCapabilities: off },
    guest: { isGuest: true, accountType: null, loading: false, user: null, workflowCapabilities: off },
    // signed in, profile not resolved yet (accountType null, capabilities still false)
    signedInNoProfile: { isGuest: false, accountType: null, loading: true, user: { id: "u" }, workflowCapabilities: off },
    partTime: { isGuest: false, accountType: "part_time", loading: false, user: { id: "u" }, workflowCapabilities: on },
    fullTime: { isGuest: false, accountType: "full_time", loading: false, user: { id: "u" }, workflowCapabilities: on },
    // capability flags are not read by routes.tsx
    fullTimeCapsOff: { isGuest: false, accountType: "full_time", loading: false, user: { id: "u" }, workflowCapabilities: off },
    partTimeCapsOff: { isGuest: false, accountType: "part_time", loading: false, user: { id: "u" }, workflowCapabilities: off },
};
beforeEach(() => {
    auth.value = kinds.fullTime;
});

// Literal inventory: path -> text rendered when the gate lets the caller through.
const inventory: Record<string, string> = {
    "/forgot-password": "ForgotPasswordPage",
    "/reset-password": "ResetPasswordPage",
    "/instructor/my-classes": "MyClasses",
    "/instructor/activity-library": "ActivityLibrary",
    "/instructor/lesson-plans": "LessonPlans",
    "/instructor/attendance": "Attendance title=Attendance",
    "/instructor/print": "PrintPlans",
    "/instructor/coverage": "InstructorCoveragePage",
    "/sign-in": "SignInPage",
    "/account": "AccountPage",
    // A1 (D3, D13, D22, Q20): /staff gated by StaffRoute (central_admin or Swimming programmer with scope).
    "/staff": "Staff",
    "/team": "TeamPage",
    "/": "DashboardPage",
    "/session": "SessionOpening",
    "/setup": "GuidedSetup",
    "/manage-sessions": "ManageSessionsPage",
    "/device-exports": "DeviceExportPage",
    "/results": "SupervisorResults",
    "/print": "PrintPage",
    "/rosters": "RostersPage",
    "/schematic": "SchematicPage",
    "/report-cards": "ReportCardsPage",
    "/staff-notes": "StaffNotesPage",
    "/coverage": "CoveragePage",
    "/session-planning": "SessionPlanningPage",
    "/full-time/schematics": "Schematics",
    "/full-time/rosters": "Rosters",
    "/full-time/report-cards": "Report Cards",
    "/requests": "RequestsPage",
    "/full-timer-tools": "FullTimerToolsPage",
};
const fullTimeOnly = ["/full-time/schematics", "/full-time/rosters", "/full-time/report-cards", "/requests", "/full-timer-tools"];
const staffOnly = ["/staff"];
const expectedPaths = [...Object.keys(inventory), "*"];

function setup(url: string) {
    return render(<MemoryRouter initialEntries={[url]}><AppRoutes /></MemoryRouter>);
}

describe("route inventory", () => {
    // Enumeration: AppRoutes is a hook-free function component, so it is called directly and the returned
    // <Routes> element's children (and nested children, if any ever appear) are walked as React elements.
    type Found = { path: string | undefined; index: boolean; elementType: unknown; wrapped: string | null };
    function walk(node: ReactNode, out: Found[] = []): Found[] {
        Children.forEach(node, (child) => {
            if (!isValidElement(child)) return;
            const props = child.props as { path?: string; index?: boolean; element?: ReactElement; children?: ReactNode };
            if (props.element !== undefined || props.path !== undefined || props.index !== undefined) {
                const el = props.element;
                const wrapper = el && typeof el.type === "function" ? (el.type as { name: string }).name : null;
                out.push({ path: props.path, index: Boolean(props.index), elementType: el?.type, wrapped: wrapper });
            }
            walk(props.children, out);
        });
        return out;
    }
    const routes = () => walk((AppRoutes() as ReactElement).props.children);

    it("defines exactly the expected set of paths", () => {
        const found = routes().map((r) => r.path);
        const missing = expectedPaths.filter((p) => !found.includes(p));
        const extra = found.filter((p) => !expectedPaths.includes(p as string));
        expect({ missing, extra }, "a route was added, removed or renamed in AppRoutes").toEqual({ missing: [], extra: [] });
        expect(new Set(found).size).toBe(found.length);
        // Includes both coverage workspaces and the session setup routes.
        expect(found).toHaveLength(31);
    });

    it("has no index routes, nested routes or redirects", () => {
        const all = routes();
        expect(all.filter((r) => r.index)).toEqual([]);
        expect(all.filter((r) => r.elementType === Navigate)).toEqual([]);
        // flat list: every Route is a direct child of <Routes>
        const direct = Children.toArray((AppRoutes() as ReactElement).props.children).length;
        expect(direct).toBe(all.length);
    });

    it("wraps all full-time routes in RequireFullTime and the wildcard comes last", () => {
        const gated = routes().filter((r) => r.wrapped === "RequireFullTime").map((r) => r.path).sort();
        expect(gated).toEqual([...fullTimeOnly].sort());
        expect(routes().at(-1)?.path).toBe("*");
    });
});

describe("route access gates", () => {
    const open = Object.keys(inventory).filter((p) => !fullTimeOnly.includes(p) && !staffOnly.includes(p));

    describe.each(Object.keys(kinds))("caller kind %s", (kind) => {
        it.each(open)("%s renders its page without any gate", async (path) => {
            auth.value = kinds[kind];
            setup(path);
            const page = path === "/print" && !auth.value.isGuest ? "SessionPrint" : inventory[path];
            expect(await screen.findByText(page)).toBeVisible();
            expect(screen.queryByText("Full-time access only")).toBeNull();
        });
    });

    it.each(fullTimeOnly)("%s requires confirmed permissions even with a full-time profile", (path) => {
        for (const kind of ["fullTime", "fullTimeCapsOff"]) {
            auth.value = kinds[kind];
            const { unmount } = setup(path);
            expect(screen.queryByText(inventory[path])).toBeNull();
            expect(screen.getByRole("heading", { name: "Full-time access only" })).toBeVisible();
            unmount();
        }
    });

    it.each(fullTimeOnly)("%s shows the sign-in page to guests and while auth is loading", (path) => {
        for (const kind of ["guest", "loading"]) {
            auth.value = kinds[kind];
            const { unmount } = setup(path);
            expect(screen.getByText("SignInPage")).toBeVisible();
            expect(screen.queryByText(inventory[path])).toBeNull();
            unmount();
        }
    });

    it.each(fullTimeOnly)("%s shows 'Full-time access only' (no redirect) to part-time accounts", (path) => {
        for (const kind of ["partTime", "partTimeCapsOff"]) {
            auth.value = kinds[kind];
            const { unmount } = setup(path);
            expect(screen.getByRole("heading", { name: "Full-time access only" })).toBeVisible();
            expect(screen.getByText(/only available to full-time accounts/)).toBeVisible();
            expect(screen.queryByText(inventory[path])).toBeNull();
            unmount();
        }
    });

    // characterization: current behaviour, see report
    it.each(fullTimeOnly)("%s denies a signed-in user whose profile has not resolved with the full-time message", (path) => {
        auth.value = kinds.signedInNoProfile;
        setup(path);
        expect(screen.getByRole("heading", { name: "Full-time access only" })).toBeVisible();
    });

    it("never reads `loading`: a guest and a signed-out loading caller are indistinguishable at the route level", () => {
        auth.value = { ...kinds.guest, loading: true };
        setup("/requests");
        expect(screen.getByText("SignInPage")).toBeVisible();
    });

    it.each(["/nope", "/roster", "/instructor/nope", "/requests/extra", "/results/1"])(
        "unknown path %s renders the not-found page for every caller kind",
        (path) => {
            for (const kind of Object.keys(kinds)) {
                auth.value = kinds[kind];
                const { unmount } = setup(path);
                expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
                expect(screen.getByRole("link", { name: "Go to home page" })).toHaveAttribute("href", "/");
                unmount();
            }
        },
    );

    it("returns to Home if a sign-in destination no longer matches a route", () => {
        render(<MemoryRouter initialEntries={[{ pathname: "/nope", state: { afterSignIn: true } }]}>
            <AppRoutes />
        </MemoryRouter>);
        expect(screen.getByText("DashboardPage")).toBeVisible();
        expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();
    });

    it("matches case-insensitively and ignores a trailing slash", () => {
        setup("/Sign-In/");
        expect(screen.getByText("SignInPage")).toBeVisible();
    });

    it("passes the literal title 'Attendance' to the instructor attendance page", () => {
        setup("/instructor/attendance");
        expect(screen.getByText("Attendance title=Attendance")).toBeVisible();
    });

    describe("/staff access gate", () => {
        it("shows loading status while auth is loading", () => {
            auth.value = kinds.loading;
            setup("/staff");
            expect(screen.getByText("Loading account…")).toBeVisible();
            expect(screen.queryByText("Staff")).toBeNull();
        });

        it("shows SignInPage to guests", () => {
            auth.value = kinds.guest;
            setup("/staff");
            expect(screen.getByText("SignInPage")).toBeVisible();
            expect(screen.queryByText("Staff")).toBeNull();
        });

        it("denies plain instructors, unconfirmed programmers, Camps programmers, and supervisors without programmer role", () => {
            const deniedCaps: AccountCapabilities[] = [
                { accountId: "u", emailConfirmed: true, roles: [{ role: "instructor", programId: null, scopes: [] }], designations: [], staffLinked: false },
                { accountId: "u", emailConfirmed: false, roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "c1" }] }], designations: [], staffLinked: true },
                { accountId: "u", emailConfirmed: true, roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005002", scopes: [{ centreId: "c1" }] }], designations: [], staffLinked: true },
                { accountId: "u", emailConfirmed: true, roles: [{ role: "instructor", programId: null, scopes: [] }], designations: [{ programId: "00000000-0000-0000-0000-000000005001" }], staffLinked: true },
            ];
            for (const capabilities of deniedCaps) {
                auth.value = { ...kinds.partTime, capabilities };
                const { unmount } = setup("/staff");
                expect(screen.getByText("Staff management is unavailable for this account.")).toBeVisible();
                expect(screen.queryByText("Staff")).toBeNull();
                unmount();
            }
        });

        it("allows confirmed central_admin and scoped Swimming programmer", () => {
            const allowedCaps: AccountCapabilities[] = [
                { accountId: "u", emailConfirmed: true, roles: [{ role: "central_admin", programId: null, scopes: [] }], designations: [], staffLinked: false },
                { accountId: "u", emailConfirmed: true, roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "c1" }] }], designations: [], staffLinked: true },
            ];
            for (const capabilities of allowedCaps) {
                auth.value = { ...kinds.fullTime, capabilities };
                const { unmount } = setup("/staff");
                expect(screen.getByText("Staff")).toBeVisible();
                unmount();
            }
        });
    });

    describe("capability gates on /requests and /full-timer-tools (FD-05)", () => {
        const programmerCaps: AccountCapabilities = {
            accountId: "u",
            emailConfirmed: true,
            roles: [{ role: "programmer", programId: "00000000-0000-0000-0000-000000005001", scopes: [{ centreId: "c1" }] }],
            designations: [],
            staffLinked: true,
        };
        const instructorCaps: AccountCapabilities = {
            accountId: "u",
            emailConfirmed: true,
            roles: [{ role: "instructor", programId: null, scopes: [] }],
            designations: [],
            staffLinked: false,
        };
        const supervisorCaps: AccountCapabilities = {
            accountId: "u",
            emailConfirmed: true,
            roles: [{ role: "instructor", programId: null, scopes: [] }],
            designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
            staffLinked: true,
        };

        it("allows scoped Swimming programmer on /requests and /full-timer-tools even with accountType null", () => {
            auth.value = { ...kinds.signedInNoProfile, loading: false, accountType: null, capabilities: programmerCaps, workflowCapabilities: { instructor: false, supervisor: true } };
            const r1 = setup("/requests");
            expect(screen.getByText("RequestsPage")).toBeVisible();
            r1.unmount();
            setup("/full-timer-tools");
            expect(screen.getByText("FullTimerToolsPage")).toBeVisible();
        });

        it("allows Swimming supervisor on /full-timer-tools but denies /requests, and denies plain Instructor on both", () => {
            auth.value = { ...kinds.partTime, accountType: null, capabilities: supervisorCaps, workflowCapabilities: { instructor: true, supervisor: true } };
            const s1 = setup("/full-timer-tools");
            expect(screen.getByText("FullTimerToolsPage")).toBeVisible();
            s1.unmount();
            const s2 = setup("/requests");
            expect(screen.getByRole("heading", { name: "Full-time access only" })).toBeVisible();
            s2.unmount();

            auth.value = { ...kinds.partTime, accountType: null, capabilities: instructorCaps, workflowCapabilities: { instructor: true, supervisor: false } };
            const i1 = setup("/requests");
            expect(screen.getByRole("heading", { name: "Full-time access only" })).toBeVisible();
            i1.unmount();
            setup("/full-timer-tools");
            expect(screen.getByRole("heading", { name: "Full-time access only" })).toBeVisible();
        });
    });
});

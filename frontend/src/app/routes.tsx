import {SupervisorResults} from "../features/results/Results.component";
import ForgotPasswordPage from "../shared/pages/ForgotPassword/ForgotPassword.component";
import ResetPasswordPage from "../shared/pages/ResetPassword/ResetPassword.component";
import PrintPlans from "../features/instructor/PrintPlans/PrintPlans.component";
import ActivityLibrary from "../features/instructor/ActivityLibrary/ActivityLibrary.component";
import LessonPlans from "../features/instructor/LessonPlans/LessonPlans.component";
import InstructorHome from "../features/instructor/InstructorHome/InstructorHome.component";
import MyClasses from "../features/instructor/MyClasses/MyClasses.component";
import InstructorPlaceholder from "../features/instructor/Attendance/Attendance.component";
import { Route, Routes } from "react-router-dom";
import { SessionPage, SessionPrint } from "../features/decksupervisor/Setup/SessionSetup";
import DashboardPage from "../features/decksupervisor/Dashboard/Dashboard.component";
import ManageSessionsPage from "../features/decksupervisor/ManageSessions/ManageSessions.component";
import DeviceExportPage from "../features/decksupervisor/DeviceExport/DeviceExport.component";
import PrintPage from "../features/decksupervisor/Print/Print.component";
import RostersPage from "../features/decksupervisor/Rosters/Rosters.component";
import SchematicPage from "../features/decksupervisor/Schematic/Schematic.component";
import ReportCardsPage from "../features/decksupervisor/ReportCards/ReportCards.component";
import StaffNotesPage from "../features/decksupervisor/StaffNotes/StaffNotes.component";
import FullTimerToolsPage from "../features/decksupervisor/FullTimerTools/FullTimerTools.component";
import RequestsPage from "../features/decksupervisor/Requests/Requests.component";
import NotFoundPage from "../shared/pages/NotFound/NotFound.component";
import SignInPage from "../shared/pages/SignIn/SignIn.component";
import AccountPage from "../shared/pages/Account/Account.component";
import Staff from "../features/decksupervisor/Staff/Staff";
import { canManageStaff, managesSwimming } from "../state/api/accounts/accountCapabilities";
import TeamPage from "../features/decksupervisor/Team/Team.component";
import SessionPlanningPage from "../features/decksupervisor/SessionPlanning/SessionPlanning.component";
import CoveragePage from "../features/coverage/CoveragePage";
import { useAuth } from "./providers/AuthContext";

function RequireFullTime({
    children,
    allowSupervisor = false,
}: {
    children: JSX.Element;
    allowSupervisor?: boolean;
}) {
    const { accountType, isGuest, capabilities, workflowCapabilities } = useAuth();
    if (isGuest) {
        return <SignInPage />;
    }
    const permitted = capabilities !== undefined
        ? managesSwimming(capabilities) || (allowSupervisor && Boolean(workflowCapabilities?.supervisor))
        : accountType === "full_time";
    if (!permitted) {
        return (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
                <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                    <h2 className="text-xl font-semibold">
                        Full-time access only
                    </h2>
                    <p className="mt-2 text-sm text-secondary/70">
                        This page is only available to full-time accounts. If
                        you need access, contact an administrator.
                    </p>
                </div>
            </div>
        );
    }
    return children;
}

function StaffRoute() {
    const { isGuest, loading, capabilities } = useAuth();
    if (loading) return <p role="status">Loading account…</p>;
    if (isGuest) return <SignInPage />;
    if (!canManageStaff(capabilities)) return <p>Staff management is unavailable for this account.</p>;
    return <Staff />;
}

function PrintRoute() {
    const { capabilities, isGuest } = useAuth();
    return capabilities && !isGuest ? <SessionPrint /> : <PrintPage />;
}

function AppRoutes() {
    return (
        <Routes>
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/instructor" element={<InstructorHome />} />
            <Route path="/instructor/coverage" element={<CoveragePage workspace="instructor" />} />
            <Route path="/instructor/my-classes" element={<MyClasses />} />
            <Route
                path="/instructor/activity-library"
                element={<ActivityLibrary />}
            />
            <Route path="/instructor/lesson-plans" element={<LessonPlans />} />
            <Route
                path="/instructor/attendance"
                element={<InstructorPlaceholder title="Attendance" />}
            />
            <Route path="/instructor/print" element={<PrintPlans />} />
            <Route path="/sign-in" element={<SignInPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/staff" element={<StaffRoute />} />
            <Route path="/team" element={<TeamPage />} />
            <Route path="/" element={<DashboardPage />} />
            <Route path="/coverage" element={<CoveragePage />} />
            <Route path="/session" element={<SessionPage guided={false} />} />
            <Route path="/setup" element={<SessionPage guided />} />
            <Route path="/manage-sessions" element={<ManageSessionsPage />} />
            <Route path="/device-exports" element={<DeviceExportPage />} />
            <Route path="/results" element={<SupervisorResults />} />
            <Route path="/print" element={<PrintRoute />} />
            <Route path="/rosters" element={<RostersPage />} />
            <Route path="/schematic" element={<SchematicPage />} />
            <Route path="/report-cards" element={<ReportCardsPage />} />
            <Route path="/staff-notes" element={<StaffNotesPage />} />
            <Route path="/session-planning" element={<SessionPlanningPage />} />
            <Route
                path="/requests"
                element={
                    <RequireFullTime>
                        <RequestsPage />
                    </RequireFullTime>
                }
            />
            <Route
                path="/full-timer-tools"
                element={
                    <RequireFullTime allowSupervisor>
                        <FullTimerToolsPage />
                    </RequireFullTime>
                }
            />
            <Route path="*" element={<NotFoundPage />} />
        </Routes>
    );
}

export default AppRoutes;

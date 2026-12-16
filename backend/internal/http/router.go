package httpapi

import (
	"net/http"

	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/newmode"
	"github.com/gorilla/mux"
)

// NewRouter returns the route table over a fresh API that reads the process
// environment and owns its own stores. It exists for tests that walk or exercise
// the routes; the server builds its stack through internal/app.
func NewRouter() *mux.Router {
	return NewRouterFor(handlers.NewAPI(handlers.Deps{}))
}

// NewRouterFor registers every route against api. It is the only route
// inventory.
func NewRouterFor(api *handlers.API) *mux.Router {
	r := mux.NewRouter()

	// Auth and account
	r.HandleFunc("/api/auth/sign-in", api.SignIn).Methods("POST")
	r.HandleFunc("/api/auth/sign-up", api.SignUp).Methods("POST")
	r.HandleFunc("/api/auth/session", api.Session).Methods("GET")
	r.HandleFunc("/api/auth/sign-out", api.SignOut).Methods("POST")
	r.HandleFunc("/api/account", api.AccountData).Methods("GET")
	r.HandleFunc("/api/profile", api.UpdateProfile).Methods("PUT")

	r.HandleFunc("/api/auth/recovery/request", api.RequestPasswordRecovery).Methods("POST")
	r.HandleFunc("/api/auth/recovery/verify", api.VerifyPasswordRecovery).Methods("POST")
	r.HandleFunc("/api/auth/recovery/status", api.PasswordRecoveryStatus).Methods("GET")
	r.HandleFunc("/api/auth/recovery/reset", api.ResetRecoveredPassword).Methods("POST")

	// Teams, memberships, and invites
	r.HandleFunc("/api/teams/current", api.CurrentTeams).Methods("GET")
	r.HandleFunc("/api/request-assignments", api.GetRequestAssignments).Methods("GET")
	r.HandleFunc("/api/request-assignments", api.CreateRequestAssignment).Methods("POST")
	r.HandleFunc("/api/request-assignments/{id}", api.UpdateRequestAssignment).Methods("PATCH")
	r.HandleFunc("/api/request-assignments/{id}", api.DeleteRequestAssignment).Methods("DELETE")
	r.HandleFunc("/api/teams/owned", api.OwnedTeams).Methods("GET")
	r.HandleFunc("/api/teams/member", api.MemberTeams).Methods("GET")
	r.HandleFunc("/api/teams", api.CreateTeam).Methods("POST")
	r.HandleFunc("/api/teams/{id}", api.UpdateTeam).Methods("PATCH")
	r.HandleFunc("/api/teams/{id}/details", api.TeamDetails).Methods("GET")
	r.HandleFunc("/api/teams/{id}/members", api.TeamMembers).Methods("GET")
	r.HandleFunc("/api/teams/{id}/members/{userId}", api.RemoveTeamMember).Methods("DELETE")
	r.HandleFunc("/api/teams/{id}/invitable-profiles", api.SearchInvitableProfiles).Methods("GET")
	r.HandleFunc("/api/teams/{id}/invites", api.CreateTeamInvite).Methods("POST")
	r.HandleFunc("/api/team-invites/{id}/accept", api.AcceptTeamInvite).Methods("POST")
	r.HandleFunc("/api/team-invites/{id}/decline", api.DeclineTeamInvite).Methods("POST")
	r.HandleFunc("/api/team-invites/{id}/revoke", api.RevokeTeamInvite).Methods("POST")

	// Session sharing and session management
	r.HandleFunc("/api/session-shares", api.CreateSessionShare).Methods("POST")
	r.HandleFunc("/api/session-shares/today", api.SharedSessionsToday).Methods("GET")
	r.HandleFunc("/api/sessions/mine", api.MySessions).Methods("GET")
	r.HandleFunc("/api/sessions", api.CreateSession).Methods("POST")
	r.HandleFunc("/api/sessions/current/{id}", api.CurrentSession).Methods("GET")
	r.HandleFunc("/api/sessions/{id}", api.UpdateSession).Methods("PATCH")
	r.HandleFunc("/api/sessions/{id}", api.DeleteSession).Methods("DELETE")
	r.HandleFunc("/api/teams/{id}/sessions", api.TeamSessions).Methods("GET")

	// Session notes
	r.HandleFunc("/api/session-notes", api.SessionNotes).Methods("GET")
	r.HandleFunc("/api/session-notes", api.CreateSessionNote).Methods("POST")
	r.HandleFunc("/api/session-notes/{id}", api.UpdateSessionNote).Methods("PATCH")
	r.HandleFunc("/api/session-notes/{id}", api.DeleteSessionNote).Methods("DELETE")

	// Session reports use the same cookie-authenticated, RLS-bound client as notes.
	r.HandleFunc("/api/session-reports", api.SessionReports).Methods("GET")
	r.HandleFunc("/api/session-reports", api.CreateSessionReport).Methods("POST")
	r.HandleFunc("/api/session-reports/{id}", api.UpdateSessionReport).Methods("PATCH")
	r.HandleFunc("/api/session-reports/{id}", api.DeleteSessionReport).Methods("DELETE")

	// Report cards and schematics
	r.HandleFunc("/api/report-cards/totals", api.ReportCardTotals).Methods("GET")
	r.HandleFunc("/api/report-cards/sync", api.SyncReportCards).Methods("POST")
	r.HandleFunc("/api/schematics/{sessionId}", api.GetSchematic).Methods("GET")
	r.HandleFunc("/api/schematics/{sessionId}", api.UpsertSchematic).Methods("PUT")
	r.HandleFunc("/api/schematics", api.GetSchematics).Methods("GET")

	// Roster edits
	r.HandleFunc("/api/sessions/{sessionId}/roster-hashes", api.SyncRosterClassHashes).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/print-updates", api.GetRosterPrintUpdates).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/print-updates/resolve", api.ResolveRosterPrintUpdates).Methods("POST")
	r.HandleFunc("/api/roster-edits", api.GetRosterEdits).Methods("GET")
	r.HandleFunc("/api/roster-edits/level", api.UpsertRosterLevelEdit).Methods("POST")
	r.HandleFunc("/api/roster-edits/student", api.UpsertRosterStudentLevelEdit).Methods("POST")
	r.HandleFunc("/api/roster-edits/student", api.DeleteRosterStudentLevelEdit).Methods("DELETE")
	r.HandleFunc("/api/roster-edits/class", api.SetRosterClassLevel).Methods("POST")

	// CSV import and export flows
	r.HandleFunc("/api/analyzeCSV", api.AnalyzeCSV).Methods("POST")
	r.HandleFunc("/api/session-planner/analyze", handlers.AnalyzeSessionPlannerCSV).Methods("POST")

	// Spreadsheet and ZIP exports remain server-side. PDFs are generated in the SPA.
	r.HandleFunc("/api/schematic-maker", handlers.SchematicMaker).Methods("POST")

	// Custom rosters
	r.HandleFunc("/api/custom-rosters", api.SaveCustomRoster).Methods("POST")
	r.HandleFunc("/api/custom-rosters/resolve", api.ResolveCustomRosters).Methods("POST")
	r.HandleFunc("/api/custom-rosters/{id}", api.DeleteCustomRoster).Methods("DELETE")

	// Temporary Rec Tablet data sharing
	r.HandleFunc("/api/device-shares", api.CreateDeviceShare).Methods("POST")
	r.HandleFunc("/api/device-shares/redeem", api.RedeemDeviceShare).Methods("POST")
	r.HandleFunc("/api/device-shares/{id}/heartbeat", api.HeartbeatDeviceShare).Methods("POST")
	r.HandleFunc("/api/device-shares/{id}/close", api.CloseDeviceShare).Methods("POST")

	r.HandleFunc("/api/device-results/upload", api.Results).Methods("POST")
	r.HandleFunc("/api/device-results", api.Results).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/result-identities", api.ResultsRegistry).Methods("GET", "PUT")
	r.HandleFunc("/api/sessions/{sessionId}/result-identities/reconcile", api.ResultsRegistry).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/result-classes", api.ResultsAdmin).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/results", api.Results).Methods("GET", "POST")
	r.HandleFunc("/api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve", api.ResultsAdmin).Methods("POST")
	r.HandleFunc("/api/sessions/{sessionId}/result-grants", api.ResultsAdmin).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/result-grants/{grantId}", api.ResultsAdmin).Methods("DELETE")
	// Planner sharing
	r.HandleFunc("/api/planner-shares", api.CreatePlannerShare).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}", api.GetPlannerShare).Methods("GET")
	r.HandleFunc("/api/planner-shares/{code}/join", api.JoinPlannerShare).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/heartbeat", api.HeartbeatPlannerShare).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/leave", api.LeavePlannerShare).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/close", api.ClosePlannerShare).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/class-status", api.UpdatePlannerShareClassStatus).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/class-lanes", api.UpdatePlannerShareClassLanes).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/class-move", api.UpdatePlannerShareClassMove).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/class-metadata", api.UpdatePlannerShareClassMetadata).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/call-record", api.UpdatePlannerShareCallRecord).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/details", api.UpdatePlannerShareDetails).Methods("POST")
	r.HandleFunc("/api/planner-shares/{code}/save-state", api.ApplyPlannerShareSaveState).Methods("POST")

	r.HandleFunc("/api/instructor/sessions", api.InstructorSessions).Methods("GET")
	r.HandleFunc("/api/instructor/sessions/{sessionId}/classes", api.InstructorClasses).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/instructors", api.SessionInstructorRoster).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/linkable-profiles", api.SearchLinkableProfiles).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/device-lesson-plans", api.DeviceLessonPlans).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/instructor-assignments", api.InstructorAssignments).Methods("GET")
	r.HandleFunc("/api/sessions/{sessionId}/instructor-assignments/{assignmentId}", api.InstructorAssignments).Methods("PATCH")

	r.HandleFunc("/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}", api.InstructorPlan).Methods("GET", "PUT")

	// Health
	var version string
	r.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("include") == "data-version" && version != "" {
			w.Header().Set("X-Data-Version", version)
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Add("Access-Control-Expose-Headers", "X-Data-Version")
		}
		handlers.Health(w, r)
	}).Methods("GET")
	version = newmode.Install(r, api)
	return r
}

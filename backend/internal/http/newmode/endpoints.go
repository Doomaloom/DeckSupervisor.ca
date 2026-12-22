package newmode

import (
	"bytes"
	"cob-aquatics/internal/services/tabletrendezvous"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/guard"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/routeparams"
	authsvc "cob-aquatics/internal/services/auth"
	"cob-aquatics/internal/services/supabase"
)

type server struct {
	guard         *guard.Guard
	api           *handlers.API
	lookups       *limiter
	tablet        *tabletrendezvous.Store
	tabletMu      sync.Mutex
	tabletPending map[string]tabletApproval
}

func (s *server) register(r *mux.Router) {
	// Replacing a legacy route keeps its path and method: the handler is swapped in Install via own.
	replace := map[string]http.HandlerFunc{
		"/api/teams/current":                               s.teamList("current"),
		"/api/teams/member":                                s.teamList("member"),
		"/api/teams/owned":                                 s.teamList("owned"),
		"/api/teams":                                       s.createTeam,
		"/api/teams/{id}":                                  s.updateTeam,
		"/api/teams/{id}/details":                          s.teamDetails,
		"/api/teams/{id}/invites":                          s.createInvite,
		"/api/teams/{id}/members":                          s.teamMembers,
		"/api/teams/{id}/members/{userId}":                 s.removeTeamMember,
		"/api/team-invites/{id}/accept":                    s.respondToInvite("accept"),
		"/api/team-invites/{id}/decline":                   s.respondToInvite("decline"),
		"/api/team-invites/{id}/revoke":                    s.respondToInvite("revoke"),
		"/api/instructor/sessions":                         s.instructorSessions,
		"/api/instructor/sessions/{sessionId}/classes":     s.instructorClasses,
		"/api/sessions/mine":                               s.sessionsMine,
		"/api/sessions/current/{id}":                       s.currentSession,
		"/api/sessions":                                    s.createSession,
		"/api/sessions/{id}":                               s.sessionByID,
		"/api/teams/{id}/sessions":                         s.teamSessions,
		"/api/sessions/{sessionId}/instructors":            s.sessionInstructors,
		"/api/sessions/{sessionId}/instructor-assignments": s.retiredRoute,
		"/api/sessions/{sessionId}/linkable-profiles":      s.retiredRoute,
		"/api/session-shares/today":                        s.retiredRoute,
		"/api/session-shares":                              s.retiredRoute,
		"/api/device-shares/redeem":                        s.retiredTabletRedeem,
		"/api/report-cards/totals":                         s.reportCardTotals,
		"/api/sessions/{sessionId}/result-identities":      s.resultsRegistry,
		"/api/session-notes":                               s.sessionNoteCollection,
		"/api/session-notes/{id}":                          s.sessionNoteByID,
		"/api/analyzeCSV":                                  s.retiredRoute,
		"/api/session-planner/analyze":                     s.retiredRoute,
		"/api/account":                                     s.account, "/api/profile": s.updateProfile,
		"/api/auth/sign-in": s.signIn, "/api/auth/sign-up": s.signUp}
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		if tpl, err := route.GetPathTemplate(); err == nil {
			if h, ok := replace[tpl]; ok {
				route.HandlerFunc(h)
			}
		}
		return nil
	})
	add := func(path, method string, h http.HandlerFunc) {
		r.HandleFunc(path, h).Methods(method)
	}
	s.registerStaff(r)
	s.registerSessions(r)
	s.registerReports(r)
	s.registerCoverage(r)
	s.registerRosters(r)
	s.registerShortLived(r)
	s.registerTablet(r)
	s.registerSchematics(r)
	s.registerLessonPlans(r)
	s.registerDeviceLessonPlans(r)
	r.HandleFunc("/api/curriculum/{programId}", s.curriculum).Methods("GET")
	s.registerPlanner(r)
	s.registerResults(r)
	add("/api/staff/link", "GET", s.staffLink)
	add("/api/account/bootstrap", "GET", s.bootstrap)
	add("/api/accounts/lookup", "GET", s.lookup)
	add("/api/admin/appointments/programmers", "POST", s.appointProgrammer)
	add("/api/admin/appointments/programmers/{id}/end", "POST", s.endProgrammer)
	add("/api/admin/management-scopes", "POST", s.addScope)
	add("/api/admin/management-scopes/{id}/end", "POST", s.endScope)
	add("/api/appointments/supervisors", "POST", s.designate)
	add("/api/appointments/supervisors/{id}/revoke", "POST", s.revoke)
}

// caller is the signed-in account's own client: its token goes to the data API,
// so the database decides. A failure is answered here.
func (s *server) caller(w http.ResponseWriter, r *http.Request) (*supabase.Client, bool) {
	c, err := s.api.Clients().FromRequest(r)
	switch {
	case err == nil:
		return c, true
	case errors.Is(err, authsvc.ErrAuthUnavailable):
		fail(w, authz.ErrUnavailable)
	default:
		fail(w, authz.ErrUnauthorized)
	}
	return nil, false
}

func fail(w http.ResponseWriter, e *authz.Error) {
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(e.Status)
	_, _ = w.Write(e.Body())
}

func ok(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func noContent(w http.ResponseWriter) { w.WriteHeader(http.StatusNoContent) }

// decode reads one JSON object of at most 8 KiB. Unknown fields are refused
// unless lenient (the profile form, whose legacy contract ignores extras).
func decode(w http.ResponseWriter, r *http.Request, v any, lenient bool) bool {
	return decodeLimit(w, r, v, lenient, 8<<10)
}

func decodeLimit(w http.ResponseWriter, r *http.Request, v any, lenient bool, limit int64) bool {
	raw, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil || int64(len(raw)) > limit {
		fail(w, authz.ErrInvalid)
		return false
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		fail(w, authz.ErrInvalid)
		return false
	}
	d := json.NewDecoder(bytes.NewReader(trimmed))
	if !lenient {
		d.DisallowUnknownFields()
	}
	if err := d.Decode(v); err != nil || d.Decode(&struct{}{}) != io.EOF {
		fail(w, authz.ErrInvalid)
		return false
	}
	return true
}

// account is the successor of GET /api/account: the caller's profile and
// capabilities. Capabilities describe screens; they never authorize.
func (s *server) account(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	data, err := readAccount(r, c, r.URL.Query().Get("include") == "home")
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, data)
}

// bootstrap is a foreground account read. The ordinary background session
// check stays separate and never counts as user activity. Reuse the verified
// provider session here so both the browser and the server save a round trip.
func (s *server) bootstrap(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	session := s.api.RefreshBrowserSession(w, r)
	if session == nil {
		return
	}
	s.writeAccountSession(w, r, session, r.URL.Query().Get("include") == "home")
}

func (s *server) writeAccountSession(w http.ResponseWriter, r *http.Request, session *authsvc.Session, withHome bool) {
	w.Header().Set("Cache-Control", "no-store")
	response := map[string]any{"session": toBrowserSession(session), "user": session.User}
	// A failed account read must not sign out a valid browser session.
	// Omit the snapshot and let the normal account loader handle that case.
	if c, err := s.api.Clients().ForSession(session); err == nil {
		if data, err := readAccount(r, c, withHome); err == nil {
			response["account"] = data
		}
	}
	ok(w, http.StatusOK, response)
}

func readAccount(r *http.Request, c *supabase.Client, withHome bool) (*authz.AccountData, error) {
	data, err := authz.ReadAccount(r.Context(), c, c.User.ID, withHome)
	if err == authz.ErrUpstream && withHome && r.Context().Err() == nil {
		// An unavailable schedule must not prevent access to the account.
		// The dashboard can still request the two feeds together on its own.
		return authz.ReadAccount(r.Context(), c, c.User.ID, false)
	}
	return data, err
}

func (s *server) updateProfile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		FirstName string  `json:"first_name"`
		LastName  string  `json:"last_name"`
		Location  *string `json:"location"`
		Include   string  `json:"include"`
	}
	if !decode(w, r, &body, true) {
		return
	}
	var loc any
	if body.Location != nil {
		loc = *body.Location
	}
	var row authz.AccountProfile
	if err := c.RPC(r.Context(), "update_my_profile", map[string]any{"p_first_name": body.FirstName, "p_last_name": body.LastName, "p_preferred_location": loc}, &row); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if body.Include == "account" {
		if row.ID != c.User.ID {
			fail(w, authz.ErrNotAllowed)
			return
		}
		// The write has committed. If the fresh account read fails, return the
		// saved profile alone so the browser can retry only the read.
		if data, err := readAccount(r, c, false); err == nil && data.Profile != nil {
			ok(w, http.StatusOK, map[string]any{"profile": data.Profile, "capabilities": data.Capabilities})
			return
		}
	}
	ok(w, http.StatusOK, map[string]any{"profile": row})
}

func (s *server) staffLink(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	l, err := authz.GetStaffLink(r.Context(), c)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, l)
}

func (s *server) lookup(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if ok, wait := s.lookups.allow(c.User.ID); !ok {
		w.Header().Set("Retry-After", strconv.Itoa(wait))
		fail(w, authz.ErrRateLimited)
		return
	}
	q := r.URL.Query()
	a, err := authz.LookupAccount(r.Context(), c, q.Get("email"), q.Get("purpose"), q.Get("context"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"account": a})
}

func (s *server) appointProgrammer(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		StaffID   string `json:"staff_id"`
		ProgramID string `json:"program_id"`
	}
	if !decode(w, r, &b, false) {
		return
	}
	id, err := authz.AppointProgrammer(r.Context(), c, b.StaffID, b.ProgramID)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"staffRole": map[string]string{"id": id}})
}

type reasonBody struct {
	Reason string `json:"reason"`
}

func (s *server) endProgrammer(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b reasonBody
	if !decode(w, r, &b, false) {
		return
	}
	if err := authz.EndProgrammerAppointment(r.Context(), c, routeparams.Param(r, "id"), b.Reason); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) addScope(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		StaffRoleID string     `json:"staff_role_id"`
		CentreID    string     `json:"centre_id"`
		FamilyID    string     `json:"family_id"`
		EffectiveTo *time.Time `json:"effective_to"`
	}
	if !decode(w, r, &b, false) {
		return
	}
	id, err := authz.AddManagementScope(r.Context(), c, b.StaffRoleID, b.CentreID, b.FamilyID, b.EffectiveTo)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"scope": map[string]string{"id": id}})
}

func (s *server) endScope(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b reasonBody
	if !decode(w, r, &b, false) {
		return
	}
	if err := authz.EndManagementScope(r.Context(), c, routeparams.Param(r, "id"), b.Reason); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) designate(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		StaffID           string `json:"staff_id"`
		ProgramID         string `json:"program_id"`
		ScopeID           string `json:"scope_id"`
		PartTimeConfirmed bool   `json:"part_time_confirmed"`
	}
	if !decode(w, r, &b, false) {
		return
	}
	id, err := authz.DesignateSupervisor(r.Context(), c, b.StaffID, b.ProgramID, b.ScopeID, b.PartTimeConfirmed)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"designation": map[string]string{"id": id}})
}

func (s *server) revoke(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b reasonBody
	if !decode(w, r, &b, false) {
		return
	}
	if err := authz.RevokeDesignation(r.Context(), c, routeparams.Param(r, "id"), b.Reason); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) instructorSessions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	session := r.URL.Query().Get("classesFor")
	rows, err := authz.ReadInstructorSchedule(r.Context(), c, session, true)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	// An empty classes array tells the browser the selected session has no
	// assignments. Omit it when the caller only requested the session list.
	if session != "" {
		ok(w, http.StatusOK, rows)
		return
	}
	ok(w, http.StatusOK, map[string]any{"sessions": rows.Sessions})
}

func (s *server) instructorClasses(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rows, err := authz.ReadInstructorSchedule(r.Context(), c, routeparams.Param(r, "sessionId"), false)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"classes": rows.Classes})
}

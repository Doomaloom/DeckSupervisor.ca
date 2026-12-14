package newmode

import (
	"net/http"
	"strconv"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

func (s *server) registerStaff(r *mux.Router) {
	r.HandleFunc("/api/admin/staff", s.upsertStaff).Methods("POST")
	r.HandleFunc("/api/admin/staff/{staffId}/link", s.linkStaff).Methods("POST")
	r.HandleFunc("/api/admin/staff-links/{linkId}/retire", s.retireStaffLink).Methods("POST")
	r.HandleFunc("/api/admin/staff-link-holds", s.linkHolds).Methods("GET")
	r.HandleFunc("/api/admin/staff-link-holds/{holdId}/resolve", s.resolveHold).Methods("POST")
	r.HandleFunc("/api/staff/search", s.searchStaff).Methods("GET")
	r.HandleFunc("/api/staff/{staffId}/regular-lists", s.staffLists).Methods("GET", "PUT")
	r.HandleFunc("/api/appointments", s.appointments).Methods("GET")
}

func (s *server) upsertStaff(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b authz.StaffInput
	if !decode(w, r, &b, false) {
		return
	}
	id, err := authz.UpsertStaff(r.Context(), c, b)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"staff": map[string]string{"id": id}})
}

func (s *server) linkStaff(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		Account string `json:"account_id"`
	}
	if !decode(w, r, &b, false) {
		return
	}
	id, err := authz.LinkStaff(r.Context(), c, routeparams.Param(r, "staffId"), b.Account)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"link": map[string]string{"id": id}})
}

func (s *server) retireStaffLink(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		Reason string `json:"reason"`
	}
	if !decode(w, r, &b, false) {
		return
	}
	if err := authz.RetireStaffLink(r.Context(), c, routeparams.Param(r, "linkId"), b.Reason); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) linkHolds(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	holds, err := authz.LinkHolds(r.Context(), c, r.URL.Query().Get("status"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"holds": holds})
}

func (s *server) resolveHold(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		Outcome string `json:"outcome"`
	}
	if !decode(w, r, &b, false) {
		return
	}
	if err := authz.ResolveHold(r.Context(), c, routeparams.Param(r, "holdId"), b.Outcome); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) searchStaff(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if allowed, wait := s.lookups.allow(c.User.ID); !allowed {
		w.Header().Set("Retry-After", strconv.Itoa(wait))
		fail(w, authz.ErrRateLimited)
		return
	}
	q := r.URL.Query()
	limit := 25
	if q.Has("limit") {
		n, err := strconv.Atoi(q.Get("limit"))
		if err != nil {
			fail(w, authz.ErrInvalid)
			return
		}
		limit = n
	}
	rows, err := authz.SearchStaff(r.Context(), c, q.Get("programId"), q.Get("term"), limit)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"staff": rows})
}

func (s *server) staffLists(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var b struct {
		Lists []authz.ListInput `json:"lists"`
	}
	if r.Method == http.MethodPut {
		if !decode(w, r, &b, false) {
			return
		}
		if b.Lists == nil {
			fail(w, authz.ErrInvalid)
			return
		}
	}
	rows, err := authz.StaffLists(r.Context(), c, routeparams.Param(r, "staffId"), b.Lists)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"lists": rows})
}

func (s *server) appointments(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rows, err := authz.ListAppointments(r.Context(), c)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, rows)
}

package httpapi

import (
	"net/http"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

func (s *server) materialiseShifts(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Dates []string `json:"dates"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	if body.Dates == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	created, err := authz.MaterialiseShifts(r.Context(), c, routeparams.Param(r, "sessionId"), body.Dates)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"created": created})
}

func (s *server) sessionShifts(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	res, err := authz.SessionShifts(r.Context(), c, routeparams.Param(r, "sessionId"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, res)
}

func (s *server) cancelShift(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if err := authz.CancelShift(r.Context(), c, routeparams.Param(r, "shiftId")); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) coverageMine(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	res, err := authz.CoverageMine(r.Context(), c, c.User.ID)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, res)
}

func (s *server) offerCoverage(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		SubstituteAccountID string   `json:"substitute_account_id"`
		MeetingIDs          []string `json:"meeting_ids"`
		ReplacesID          *string  `json:"replaces_id"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	req, err := authz.OfferCoverage(r.Context(), c, routeparams.Param(r, "dutyId"), body.SubstituteAccountID, body.MeetingIDs, body.ReplacesID)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"coverage": req})
}

func (s *server) actOnCoverage(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		var body struct {
			ExpectedVersion *int `json:"expected_version"`
		}
		if !decode(w, r, &body, false) {
			return
		}
		if body.ExpectedVersion == nil {
			fail(w, authz.ErrInvalid)
			return
		}
		req, err := authz.ActOnCoverage(r.Context(), c, routeparams.Param(r, "id"), action, *body.ExpectedVersion)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		if action == "accept" {
			ok(w, http.StatusOK, map[string]any{"coverage": req})
			return
		}
		noContent(w)
	}
}

func queryOne(r *http.Request, keys ...string) string {
	q := r.URL.Query()
	for _, k := range keys {
		if v := q.Get(k); v != "" {
			return v
		}
	}
	return ""
}

func (s *server) coverageHistory(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rows, err := authz.CoverageHistory(
		r.Context(),
		c,
		queryOne(r, "programId", "program_id"),
		queryOne(r, "centreId", "centre_id"),
		queryOne(r, "familyId", "family_id"),
		queryOne(r, "from"),
		queryOne(r, "to"),
	)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	families, err := authz.CoverageFamilies(r.Context(), c)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"history": rows, "families": families})
}

func (s *server) listVacancies(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rows, err := authz.ListVacancies(
		r.Context(),
		c,
		queryOne(r, "programId", "program_id"),
		queryOne(r, "from"),
		queryOne(r, "to"),
	)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"vacancies": rows})
}

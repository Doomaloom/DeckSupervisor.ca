package httpapi

import (
	"net/http"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/services/supabase"
)

func (s *server) teamList(view string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		query := r.URL.Query()
		if view == "current" && query.Get("include") == "management" {
			w.Header().Set("Cache-Control", "private, no-store")
			page, err := authz.ReadSwimmingTeams(r.Context(), c, c.User.ID, query.Get("selected"), query.Get("manage") == "1")
			if err != nil {
				fail(w, authz.Map(err))
				return
			}
			ok(w, http.StatusOK, map[string]any{"management": page})
			return
		}
		teams, err := authz.Teams(r.Context(), c, c.User.ID, view, "")
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		data := map[string]any{"teams": teams}
		if view == "owned" {
			centres, err := authz.SwimmingCentres(r.Context(), c)
			if err != nil {
				fail(w, authz.Map(err))
				return
			}
			data["centres"] = centres
		}
		ok(w, http.StatusOK, data)
	}
}

func writeTeam(w http.ResponseWriter, r *http.Request, c *supabase.Client, id string, details bool) {
	teams, err := authz.Teams(r.Context(), c, c.User.ID, "details", id)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	data := map[string]any{"team": teams[0]}
	if details {
		invites, err := authz.PendingInvites(r.Context(), c, c.User.ID, id)
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		data["invites"] = invites
	}
	ok(w, http.StatusOK, data)
}

func (s *server) teamDetails(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	writeTeam(w, r, c, routeparams.Param(r, "id"), true)
}
func (s *server) createTeam(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Name    string   `json:"name"`
		Program string   `json:"program_id"`
		Centres []string `json:"centre_ids"`
	}
	if !decode(w, r, &body, true) {
		return
	}
	id, err := authz.CreateTeam(r.Context(), c, body.Name, body.Program, body.Centres)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	writeTeam(w, r, c, id, false)
}
func (s *server) updateTeam(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if !decode(w, r, &body, true) {
		return
	}
	id := routeparams.Param(r, "id")
	if err := authz.UpdateTeam(r.Context(), c, id, body.Name); err != nil {
		fail(w, authz.Map(err))
		return
	}
	writeTeam(w, r, c, id, false)
}
func (s *server) teamMembers(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rows, err := authz.TeamMembers(r.Context(), c, routeparams.Param(r, "id"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"members": rows})
}
func (s *server) removeTeamMember(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if err := authz.RemoveTeamMember(r.Context(), c, routeparams.Param(r, "id"), routeparams.Param(r, "userId")); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}
func (s *server) createInvite(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Invitee string `json:"invitee_id"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	invite, err := authz.CreateInvite(r.Context(), c, routeparams.Param(r, "id"), body.Invitee)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"invite": invite})
}
func (s *server) respondToInvite(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		if err := authz.RespondToInvite(r.Context(), c, routeparams.Param(r, "id"), action); err != nil {
			fail(w, authz.Map(err))
			return
		}
		noContent(w)
	}
}

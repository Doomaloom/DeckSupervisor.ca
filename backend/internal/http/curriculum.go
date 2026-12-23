package httpapi

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

// curriculum uses caller RLS for both version and skill reads.
func (s *server) curriculum(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	program := routeparams.Param(r, "programId")
	version := r.URL.Query().Get("version")
	if !lessonUUID.MatchString(program) || len(version) > 100 || strings.ContainsAny(version, "\r\n\x00") {
		fail(w, authz.ErrInvalid)
		return
	}
	q := url.Values{"select": {"id,version"}, "program_id": {"eq." + program}, "order": {"created_at.desc,version.desc"}, "limit": {"1"}}
	if version != "" {
		q.Set("version", "eq."+version)
	} else {
		q.Set("retired_at", "is.null")
	}
	var versions []struct {
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if err := c.Get(r.Context(), "/rest/v1/curriculum_versions", q, &versions); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if len(versions) == 0 {
		fail(w, authz.ErrNotFound)
		return
	}
	var skills []json.RawMessage
	q = url.Values{"select": {"skill_id,level,criteria"}, "curriculum_version_id": {"eq." + versions[0].ID}, "order": {"level,skill_id"}}
	if err := c.Get(r.Context(), "/rest/v1/curriculum_skills", q, &skills); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if skills == nil {
		skills = []json.RawMessage{}
	}
	ok(w, http.StatusOK, map[string]any{"version": versions[0].Version, "skills": skills})
}

package newmode

import (
	"net/http"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

func (s *server) registerShortLived(r *mux.Router) {
	r.HandleFunc("/api/workspace-keys", s.issueWorkspaceKey).Methods("POST")
	r.HandleFunc("/api/workspace-keys/rosters", s.rosterWorkspaceKeys).Methods("POST")
	r.HandleFunc("/api/workspace-keys/revoke", s.revokeWorkspaceKeys).Methods("POST")
	r.HandleFunc("/api/workspace-keys/{id}/release", s.releaseWorkspaceKey).Methods("POST")

	r.HandleFunc("/api/handoffs", s.createHandoff).Methods("POST")
	r.HandleFunc("/api/handoffs/claim", s.claimHandoff).Methods("POST")
	r.HandleFunc("/api/handoffs/{id}/content", s.storeHandoffContent).Methods("PUT")
	r.HandleFunc("/api/handoffs/{id}/content", s.readHandoffContent).Methods("GET")
	r.HandleFunc("/api/handoffs/{id}/cancel", s.cancelHandoff).Methods("POST")
	r.HandleFunc("/api/handoffs/{id}", s.getHandoff).Methods("GET")
}

func (s *server) rosterWorkspaceKeys(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.RosterKeyBatchInput
	if !decodeLimit(w, r, &body, false, 8<<10) {
		return
	}
	keys, err := authz.RosterWorkspaceKeys(r.Context(), c, c.User.ID, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"keys": keys})
}

func (s *server) issueWorkspaceKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.IssueWorkspaceKeyInput
	if !decode(w, r, &body, false) {
		return
	}
	key, err := authz.IssueWorkspaceKey(r.Context(), c, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, key)
}

func (s *server) releaseWorkspaceKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Kind string `json:"kind"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	key, err := authz.ReleaseWorkspaceKey(r.Context(), c, routeparams.Param(r, "id"), body.Kind)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, key)
}

func (s *server) revokeWorkspaceKeys(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Reason string  `json:"reason"`
		Kind   *string `json:"kind"`
		WorkID *string `json:"work_id"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	revoked, err := authz.RevokeWorkspaceKeys(r.Context(), c, body.Reason, body.Kind, body.WorkID)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"revoked": revoked})
}

func (s *server) createHandoff(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body authz.CreateHandoffInput
	if !decode(w, r, &body, false) {
		return
	}
	handoff, err := authz.PrepareAndIssueHandoff(r.Context(), c, body)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusCreated, handoff)
}

func (s *server) storeHandoffContent(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Ciphertext string `json:"ciphertext"`
	}
	if !decodeLimit(w, r, &body, false, 2<<20) {
		return
	}
	if err := authz.StoreHandoffContent(r.Context(), c, routeparams.Param(r, "id"), body.Ciphertext); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) claimHandoff(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Ref string `json:"ref"`
	}
	if !decode(w, r, &body, false) {
		return
	}
	claimed, err := authz.ClaimHandoff(r.Context(), c, body.Ref)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, claimed)
}

func (s *server) readHandoffContent(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	ct, err := authz.ReadHandoffContent(r.Context(), c, routeparams.Param(r, "id"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"ciphertext": ct})
}

func (s *server) cancelHandoff(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct{}
	if _, valid := decodeOptionalStrictJSON(r, &body); !valid {
		fail(w, authz.ErrInvalid)
		return
	}
	if err := authz.CancelHandoff(r.Context(), c, routeparams.Param(r, "id")); err != nil {
		fail(w, authz.Map(err))
		return
	}
	noContent(w)
}

func (s *server) getHandoff(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	status, err := authz.GetHandoff(r.Context(), c, routeparams.Param(r, "id"), s.api.Now().UTC())
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, status)
}

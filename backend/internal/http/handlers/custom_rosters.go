package handlers

import (
	"encoding/json"
	"net/http"

	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/services/customrosters"
)

type saveCustomRosterRequest struct {
	SessionID string `json:"sessionId"`
	Day       string `json:"day"`
	Roster    struct {
		ID           string   `json:"id"`
		ServiceName  string   `json:"serviceName"`
		Instructor   string   `json:"instructor"`
		SourceCodes  []string `json:"sourceCodes"`
		StudentNames []string `json:"studentNames"`
		CreatedAt    string   `json:"createdAt"`
	} `json:"roster"`
}

type resolveCustomRosterRequest struct {
	SessionID string `json:"sessionId"`
	Day       string `json:"day"`
	Students  []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"students"`
}

type resolveCustomRosterResponse struct {
	Rosters []customrosters.ResolvedRoster `json:"rosters"`
}

func (h *API) SaveCustomRoster(w http.ResponseWriter, r *http.Request) {
	service, err := customrosters.NewService(h.cfg.Load(), h.httpClient)
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}
	userID, requestToken, err := service.UserIDFromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req saveCustomRosterRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	input := customrosters.SaveRosterInput{
		SessionID:    req.SessionID,
		ID:           req.Roster.ID,
		Day:          req.Day,
		ServiceName:  req.Roster.ServiceName,
		Instructor:   req.Roster.Instructor,
		SourceCodes:  req.Roster.SourceCodes,
		StudentNames: req.Roster.StudentNames,
	}

	if err := service.SaveRoster(r.Context(), requestToken, userID, input); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

func (h *API) ResolveCustomRosters(w http.ResponseWriter, r *http.Request) {
	service, err := customrosters.NewService(h.cfg.Load(), h.httpClient)
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}
	userID, requestToken, err := service.UserIDFromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req resolveCustomRosterRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	students := make([]customrosters.StudentRef, 0, len(req.Students))
	for _, student := range req.Students {
		students = append(students, customrosters.StudentRef{ID: student.ID, Name: student.Name})
	}

	rosters, err := service.ResolveRosters(r.Context(), requestToken, userID, req.SessionID, req.Day, students)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resolveCustomRosterResponse{Rosters: rosters})
}

func (h *API) DeleteCustomRoster(w http.ResponseWriter, r *http.Request) {
	service, err := customrosters.NewService(h.cfg.Load(), h.httpClient)
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}
	userID, requestToken, err := service.UserIDFromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	vars := func(name string) string { return routeparams.Param(r, name) }
	rosterID := vars("id")
	if rosterID == "" {
		http.Error(w, "Missing roster id", http.StatusBadRequest)
		return
	}

	sessionID := r.URL.Query().Get("sessionId")
	if sessionID == "" {
		http.Error(w, "Missing session id", http.StatusBadRequest)
		return
	}

	if err := service.DeleteRoster(r.Context(), requestToken, userID, sessionID, rosterID); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

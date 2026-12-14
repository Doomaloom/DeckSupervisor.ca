package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/services/plannershare"
)

type createPlannerShareRequest struct {
	DisplayName         string                      `json:"displayName"`
	LocationOverrides   map[string]string           `json:"locationOverrides"`
	CallbackPhoneNumber string                      `json:"callbackPhoneNumber"`
	CCEmail             string                      `json:"ccEmail"`
	Dataset             plannershare.PlannerDataset `json:"dataset"`
}

type joinPlannerShareRequest struct {
	DisplayName string `json:"displayName"`
}

type participantRequest struct {
	ParticipantID string `json:"participantId"`
}

type updatePlannerClassStatusRequest struct {
	ParticipantID string `json:"participantId"`
	ClassKey      string `json:"classKey"`
	Status        string `json:"status"`
}

type updatePlannerClassLanesRequest struct {
	ParticipantID    string         `json:"participantId"`
	ClassLaneIndexes map[string]int `json:"classLaneIndexes"`
}

type updatePlannerClassMoveRequest struct {
	ParticipantID        string `json:"participantId"`
	ClassKey             string `json:"classKey"`
	PlannedMoveType      string `json:"plannedMoveType"`
	PlannedMoveTime      string `json:"plannedMoveTime"`
	PlannedMoveTargetKey string `json:"plannedMoveTargetClassKey"`
}

type updatePlannerClassMetadataRequest struct {
	ParticipantID      string `json:"participantId"`
	ClassKey           string `json:"classKey"`
	BarcodeCancelledAt string `json:"barcodeCancelledAt"`
}

type updatePlannerCallRecordRequest struct {
	ParticipantID       string                               `json:"participantId"`
	ParticipantRecordID string                               `json:"participantRecordId"`
	Update              plannershare.PlannerCallRecordUpdate `json:"update"`
}

type updatePlannerShareDetailsRequest struct {
	ParticipantID       string            `json:"participantId"`
	LocationOverrides   map[string]string `json:"locationOverrides"`
	CallbackPhoneNumber string            `json:"callbackPhoneNumber"`
	CCEmail             string            `json:"ccEmail"`
}

type applyPlannerShareSaveStateRequest struct {
	ParticipantID           string                                          `json:"participantId"`
	ClassStatuses           map[string]string                               `json:"classStatuses"`
	ClassLaneIndexes        map[string]int                                  `json:"classLaneIndexes"`
	ClassMoves              map[string]plannershare.PlannerClassMoveUpdate  `json:"classMoves"`
	ClassBarcodeCancelledAt map[string]string                               `json:"classBarcodeCancelledAt"`
	CallRecordUpdates       map[string]plannershare.PlannerCallRecordUpdate `json:"callRecords"`
	LocationOverrides       map[string]string                               `json:"locationOverrides"`
	CallbackPhoneNumber     string                                          `json:"callbackPhoneNumber"`
}

func (h *API) CreatePlannerShare(w http.ResponseWriter, r *http.Request) {
	var req createPlannerShareRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	participantID, session, err := h.planner.Create(
		requestBaseURL(r),
		req.Dataset,
		req.DisplayName,
		req.LocationOverrides,
		req.CallbackPhoneNumber,
		req.CCEmail,
		h.isGuestRequest(r),
	)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	writePlannerShareResponse(w, participantID, session)
}

func (h *API) JoinPlannerShare(w http.ResponseWriter, r *http.Request) {
	var req joinPlannerShareRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	code := routeparams.Param(r, "code")
	participantID, session, err := h.planner.Join(requestBaseURL(r), code, req.DisplayName, h.isGuestRequest(r))
	if err != nil {
		writePlannerShareError(w, err)
		return
	}

	writePlannerShareResponse(w, participantID, session)
}

func (h *API) GetPlannerShare(w http.ResponseWriter, r *http.Request) {
	code := routeparams.Param(r, "code")
	participantID := r.URL.Query().Get("participantId")
	session, err := h.planner.Get(requestBaseURL(r), code, participantID)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) HeartbeatPlannerShare(w http.ResponseWriter, r *http.Request) {
	var req participantRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.Heartbeat(requestBaseURL(r), code, req.ParticipantID)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) LeavePlannerShare(w http.ResponseWriter, r *http.Request) {
	var req participantRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	if err := h.planner.Leave(code, req.ParticipantID); err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *API) ClosePlannerShare(w http.ResponseWriter, r *http.Request) {
	var req participantRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	if err := h.planner.Close(code, req.ParticipantID); err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *API) UpdatePlannerShareClassStatus(w http.ResponseWriter, r *http.Request) {
	var req updatePlannerClassStatusRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.UpdateClassStatus(requestBaseURL(r), code, req.ParticipantID, req.ClassKey, req.Status)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) UpdatePlannerShareClassLanes(w http.ResponseWriter, r *http.Request) {
	var req updatePlannerClassLanesRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.UpdateClassLanes(requestBaseURL(r), code, req.ParticipantID, req.ClassLaneIndexes)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) UpdatePlannerShareClassMove(w http.ResponseWriter, r *http.Request) {
	var req updatePlannerClassMoveRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.UpdateClassMove(
		requestBaseURL(r),
		code,
		req.ParticipantID,
		req.ClassKey,
		plannershare.PlannerClassMoveUpdate{
			PlannedMoveType:      &req.PlannedMoveType,
			PlannedMoveTime:      &req.PlannedMoveTime,
			PlannedMoveTargetKey: &req.PlannedMoveTargetKey,
		},
	)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) UpdatePlannerShareClassMetadata(w http.ResponseWriter, r *http.Request) {
	var req updatePlannerClassMetadataRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.UpdateClassMetadata(
		requestBaseURL(r),
		code,
		req.ParticipantID,
		req.ClassKey,
		plannershare.PlannerClassMetadataUpdate{
			BarcodeCancelledAt: &req.BarcodeCancelledAt,
		},
	)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) UpdatePlannerShareCallRecord(w http.ResponseWriter, r *http.Request) {
	var req updatePlannerCallRecordRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.UpdateCallRecord(requestBaseURL(r), code, req.ParticipantID, req.ParticipantRecordID, req.Update)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) UpdatePlannerShareDetails(w http.ResponseWriter, r *http.Request) {
	var req updatePlannerShareDetailsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.UpdateSessionDetails(
		requestBaseURL(r),
		code,
		req.ParticipantID,
		req.LocationOverrides,
		req.CallbackPhoneNumber,
		req.CCEmail,
	)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func (h *API) ApplyPlannerShareSaveState(w http.ResponseWriter, r *http.Request) {
	var req applyPlannerShareSaveStateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	code := routeparams.Param(r, "code")
	session, err := h.planner.ApplySavedState(
		requestBaseURL(r),
		code,
		req.ParticipantID,
		plannershare.SavedStateApplyInput{
			ClassStatuses:           req.ClassStatuses,
			ClassLaneIndexes:        req.ClassLaneIndexes,
			ClassMoves:              req.ClassMoves,
			ClassBarcodeCancelledAt: req.ClassBarcodeCancelledAt,
			CallRecords:             req.CallRecordUpdates,
			LocationOverrides:       req.LocationOverrides,
			CallbackPhoneNumber:     req.CallbackPhoneNumber,
		},
	)
	if err != nil {
		writePlannerShareError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"session": session})
}

func writePlannerShareResponse(w http.ResponseWriter, participantID string, session plannershare.ShareSession) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"participantId": participantID,
		"session":       session,
	})
}

func writePlannerShareError(w http.ResponseWriter, err error) {
	switch err {
	case plannershare.ErrSessionNotFound:
		http.Error(w, err.Error(), http.StatusNotFound)
	case plannershare.ErrParticipantNotFound:
		http.Error(w, err.Error(), http.StatusUnauthorized)
	case plannershare.ErrForbidden:
		http.Error(w, err.Error(), http.StatusForbidden)
	default:
		http.Error(w, err.Error(), http.StatusBadRequest)
	}
}

func requestBaseURL(r *http.Request) string {
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		return strings.TrimRight(origin, "/")
	}
	if referer := strings.TrimSpace(r.Header.Get("Referer")); referer != "" {
		if parsed, err := url.Parse(referer); err == nil && parsed.Scheme != "" && parsed.Host != "" {
			return parsed.Scheme + "://" + parsed.Host
		}
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (h *API) isGuestRequest(r *http.Request) bool {
	service, err := h.clients.AuthService()
	if err != nil {
		return true
	}
	session, _, err := service.SessionFromRequest(r)
	return err != nil || session == nil || strings.TrimSpace(session.User.ID) == ""
}

package handlers

import (
	"encoding/json"
	"errors"
	"net/http"

	authsvc "cob-aquatics/internal/services/auth"
)

type authCredentialsRequest struct {
	Email             string `json:"email"`
	Password          string `json:"password"`
	ExpectedAccountID string `json:"expected_account_id,omitempty"`
}

type browserSessionResponse struct {
	TokenType string       `json:"token_type"`
	ExpiresIn int          `json:"expires_in"`
	ExpiresAt int64        `json:"expires_at"`
	User      authsvc.User `json:"user"`
}

func (h *API) SignIn(w http.ResponseWriter, r *http.Request) {
	service, err := h.clients.AuthService()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}

	var req authCredentialsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	session, refreshToken, err := service.SignIn(r.Context(), req.Email, req.Password)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnauthorized)
		return
	}

	if req.ExpectedAccountID != "" && session.User.ID != req.ExpectedAccountID {
		http.Error(w, "Invalid credentials", http.StatusUnauthorized)
		return
	}
	service.SetSessionCookies(w, r, session, refreshToken)
	writeJSON(w, map[string]any{"session": toBrowserSession(session), "user": session.User})
}

func (h *API) SignUp(w http.ResponseWriter, r *http.Request) {
	service, err := h.clients.AuthService()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}

	var req authCredentialsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	result, refreshToken, err := service.SignUp(r.Context(), req.Email, req.Password)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	if result.Session != nil {
		service.SetSessionCookies(w, r, result.Session, refreshToken)
	}

	if result.Session != nil {
		writeJSON(w, map[string]any{
			"session": toBrowserSession(result.Session),
			"message": result.Message,
		})
		return
	}
	writeJSON(w, result)
}

func (h *API) Session(w http.ResponseWriter, r *http.Request) {
	service, err := h.clients.AuthService()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}

	session, refreshToken, err := service.SessionFromRequest(r)
	if errors.Is(err, authsvc.ErrAuthUnavailable) {
		// An outage is not a refusal: keep the cookies so the sign-in survives it.
		http.Error(w, authsvc.ErrAuthUnavailable.Error(), http.StatusServiceUnavailable)
		return
	}
	if err != nil {
		authsvc.ClearSessionCookies(w, r)
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	service.SetSessionCookies(w, r, session, refreshToken)
	writeJSON(w, map[string]any{"session": toBrowserSession(session), "user": session.User})
}

func (h *API) SignOut(w http.ResponseWriter, r *http.Request) {
	service, err := h.clients.AuthService()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return
	}

	session, _, _ := service.SessionFromRequest(r)
	if session != nil {
		_ = service.SignOutLocal(r.Context(), session.AccessToken)
	}

	authsvc.ClearSessionCookies(w, r)
	w.WriteHeader(http.StatusNoContent)
}

func toBrowserSession(session *authsvc.Session) *browserSessionResponse {
	if session == nil {
		return nil
	}
	return &browserSessionResponse{
		TokenType: session.TokenType,
		ExpiresIn: session.ExpiresIn,
		ExpiresAt: session.ExpiresAt,
		User:      session.User,
	}
}

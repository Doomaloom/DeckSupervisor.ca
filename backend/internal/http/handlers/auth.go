package handlers

import (
	"errors"
	"net/http"

	authsvc "cob-aquatics/internal/services/auth"
)

// BrowserSession deliberately excludes access and refresh tokens.
type BrowserSession struct {
	TokenType string       `json:"token_type"`
	ExpiresIn int          `json:"expires_in"`
	ExpiresAt int64        `json:"expires_at"`
	User      authsvc.User `json:"user"`
}

func (h *API) Session(w http.ResponseWriter, r *http.Request) {
	if session := h.RefreshBrowserSession(w, r); session != nil {
		writeJSON(w, map[string]any{"session": ToBrowserSession(session), "user": session.User})
	}
}

// RefreshBrowserSession verifies the cookies and stores any rotation for
// both background checks and foreground account bootstrap. Keep the returned
// provider session on the server. A nil result has already been answered.
func (h *API) RefreshBrowserSession(w http.ResponseWriter, r *http.Request) *authsvc.Session {
	service, err := h.clients.AuthService()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return nil
	}

	session, refreshToken, err := service.SessionFromRequest(r)
	if errors.Is(err, authsvc.ErrAuthUnavailable) {
		// An outage is not a refusal: keep the cookies so the sign-in survives it.
		http.Error(w, authsvc.ErrAuthUnavailable.Error(), http.StatusServiceUnavailable)
		return nil
	}
	if err != nil {
		authsvc.ClearSessionCookies(w, r)
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return nil
	}

	service.SetSessionCookies(w, r, session, refreshToken)
	return session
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

func ToBrowserSession(session *authsvc.Session) *BrowserSession {
	if session == nil {
		return nil
	}
	return &BrowserSession{
		TokenType: session.TokenType,
		ExpiresIn: session.ExpiresIn,
		ExpiresAt: session.ExpiresAt,
		User:      session.User,
	}
}

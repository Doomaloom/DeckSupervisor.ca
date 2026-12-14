package newmode

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	authsvc "cob-aquatics/internal/services/auth"
)

// Sign-in and sign-up in the new mode: the same provider calls and cookies as the
// legacy handlers (internal/http/handlers/auth.go), with a request cap and fixed
// codes instead of provider text. The default mode keeps the legacy handlers.

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type browserSession struct {
	TokenType string       `json:"token_type"`
	ExpiresIn int          `json:"expires_in"`
	ExpiresAt int64        `json:"expires_at"`
	User      authsvc.User `json:"user"`
}

func toBrowserSession(s *authsvc.Session) *browserSession {
	return &browserSession{TokenType: s.TokenType, ExpiresIn: s.ExpiresIn, ExpiresAt: s.ExpiresAt, User: s.User}
}

func (s *server) credentials(w http.ResponseWriter, r *http.Request) (*authsvc.Service, credentials, bool) {
	var req credentials
	svc, err := s.api.Clients().AuthService()
	if err != nil {
		http.Error(w, "Server configuration error", http.StatusInternalServerError)
		return nil, req, false
	}
	if !decode(w, r, &req, true) {
		return nil, req, false
	}
	return svc, req, true
}

// signIn answers a refusal of any kind (wrong password, unknown account,
// unconfirmed, disabled) with the same 401 and a fixed code.
func (s *server) signIn(w http.ResponseWriter, r *http.Request) {
	svc, req, ok := s.credentials(w, r)
	if !ok {
		return
	}
	session, refresh, err := svc.SignIn(r.Context(), req.Email, req.Password)
	if errors.Is(err, authsvc.ErrAuthUnavailable) {
		failCode(w, http.StatusServiceUnavailable, "unavailable")
		return
	}
	if err != nil {
		failCode(w, http.StatusUnauthorized, "invalid_credentials")
		return
	}
	svc.SetSessionCookies(w, r, session, refresh)
	ok2(w, map[string]any{"session": toBrowserSession(session), "user": session.User})
}

// signUp does not reveal whether an address is registered: a refusal because
// the address exists gets the response of a sign-up that awaits confirmation.
func (s *server) signUp(w http.ResponseWriter, r *http.Request) {
	svc, req, ok := s.credentials(w, r)
	if !ok {
		return
	}
	result, refresh, err := svc.SignUp(r.Context(), req.Email, req.Password)
	switch {
	case errors.Is(err, authsvc.ErrAuthUnavailable):
		failCode(w, http.StatusServiceUnavailable, "unavailable")
		return
	case err != nil && strings.Contains(strings.ToLower(err.Error()), "already"):
		ok2(w, map[string]string{"message": confirmMessage})
		return
	case err != nil:
		failCode(w, http.StatusBadRequest, "sign_up_rejected")
		return
	}
	if result.Session != nil {
		svc.SetSessionCookies(w, r, result.Session, refresh)
		ok2(w, map[string]any{"session": toBrowserSession(result.Session), "message": result.Message})
		return
	}
	ok2(w, map[string]string{"message": confirmMessage})
}

const confirmMessage = "Check your email for a confirmation link."

func failCode(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(`{"error":"` + code + `"}` + "\n"))
}

func ok2(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

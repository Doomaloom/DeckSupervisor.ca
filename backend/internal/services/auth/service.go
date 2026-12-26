package auth

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"cob-aquatics/internal/config"
)

const (
	AccessCookieName  = "decksupervisor_access_token"
	RefreshCookieName = "decksupervisor_refresh_token"
)

// ErrAuthUnavailable means the sign-in provider could not be reached or failed
// on its side (network error, timeout, 5xx, rate limit). It says nothing about
// whether the caller's sign-in is valid, so callers must not sign the user out
// on it. Its text is written for the user.
var ErrAuthUnavailable = errors.New("Sign-in service is unavailable right now. Try again in a moment.")

// ErrConfirmationRequired prompts the same next step for pending and existing accounts.
var ErrConfirmationRequired = errors.New("email confirmation required")

// providerFailed reports a response status that is the provider's own trouble.
func providerFailed(status int) bool {
	return status >= 500 || status == http.StatusTooManyRequests
}

type Service struct {
	supabaseURL string
	anonKey     string
	httpClient  *http.Client
}

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}

type Session struct {
	AccessToken string `json:"access_token"`
	TokenType   string `json:"token_type"`
	ExpiresIn   int    `json:"expires_in"`
	ExpiresAt   int64  `json:"expires_at"`
	User        User   `json:"user"`
}

type authResponse struct {
	SignupID     string `json:"id"`
	SignupEmail  string `json:"email"`
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int    `json:"expires_in"`
	ExpiresAt    int64  `json:"expires_at"`
	RefreshToken string `json:"refresh_token"`
	User         User   `json:"user"`
}

// NewService builds an auth client from one snapshot of the configuration. It is
// cheap and holds no request state; callers build one per use so that a missing
// value is noticed at the point of use.
func NewService(cfg config.Config, httpClient *http.Client) (*Service, error) {
	supabaseURL := cfg.SupabaseURL
	anonKey := cfg.SupabaseAnonKey
	if supabaseURL == "" || anonKey == "" {
		return nil, errors.New("missing supabase auth env config")
	}
	return &Service{
		supabaseURL: strings.TrimSuffix(supabaseURL, "/"),
		anonKey:     anonKey,
		httpClient:  httpClient,
	}, nil
}

func (s *Service) SignIn(ctx context.Context, email, password string) (*Session, string, error) {
	payload, err := s.authRequest(ctx, "/auth/v1/token?grant_type=password", map[string]string{
		"email":    strings.TrimSpace(email),
		"password": password,
	})
	if err != nil {
		return nil, "", err
	}
	session := payload.toSession()
	return &session, payload.RefreshToken, nil
}

func (s *Service) SignUp(ctx context.Context, email, password string) (*Session, string, error) {
	payload, err := s.authRequest(ctx, "/auth/v1/signup", map[string]string{
		"email":    strings.TrimSpace(email),
		"password": password,
	})
	if err != nil {
		return nil, "", err
	}

	// With email confirmation enabled Supabase returns a top-level user.
	// Never reflect provider identity details or issue cookies for this response.
	if strings.TrimSpace(payload.SignupID) != "" && strings.EqualFold(payload.SignupEmail, strings.TrimSpace(email)) &&
		payload.AccessToken == "" && payload.RefreshToken == "" && payload.User.ID == "" && payload.ExpiresAt == 0 && payload.ExpiresIn == 0 {
		return nil, "", ErrConfirmationRequired
	}
	session := payload.toSession()
	if strings.TrimSpace(session.AccessToken) == "" || strings.TrimSpace(session.User.ID) == "" || session.ExpiresAt <= time.Now().Unix() {
		return nil, "", errors.New("signup did not establish a session")
	}
	return &session, payload.RefreshToken, nil
}

func (s *Service) SessionFromCookies(ctx context.Context, accessToken, refreshToken string) (*Session, string, error) {
	// accessUnchecked: the provider could not say whether an access token that
	// has not expired yet is still good.
	accessUnchecked := false
	if strings.TrimSpace(accessToken) != "" {
		user, err := s.fetchUser(ctx, accessToken)
		if err == nil {
			return &Session{
				AccessToken: accessToken,
				TokenType:   "bearer",
				ExpiresAt:   parseJWTExpiry(accessToken),
				User:        user,
			}, refreshToken, nil
		}
		accessUnchecked = errors.Is(err, ErrAuthUnavailable) && parseJWTExpiry(accessToken) > time.Now().Unix()
	}
	if strings.TrimSpace(refreshToken) == "" {
		if accessUnchecked {
			return nil, "", ErrAuthUnavailable
		}
		return nil, "", errors.New("missing refresh token")
	}
	payload, err := s.authRequest(ctx, "/auth/v1/token?grant_type=refresh_token", map[string]string{
		"refresh_token": refreshToken,
	})
	if err != nil {
		if accessUnchecked {
			// The sign-in was never shown to be bad: report the outage instead.
			return nil, "", ErrAuthUnavailable
		}
		return nil, "", err
	}
	session := payload.toSession()
	return &session, payload.RefreshToken, nil
}

func (s *Service) SessionFromRequest(r *http.Request) (*Session, string, error) {
	accessToken := readCookie(r, AccessCookieName)
	refreshToken := readCookie(r, RefreshCookieName)
	return s.SessionFromCookies(r.Context(), accessToken, refreshToken)
}

// SignOut ends every session of the token's user (the provider's default
// "global" scope). Used after a password reset, where that is intended.
func (s *Service) SignOut(ctx context.Context, accessToken string) error {
	return s.signOut(ctx, accessToken, "")
}

// SignOutLocal ends only the session the access token belongs to, so other
// browsers and devices signed in to the same account stay signed in.
func (s *Service) SignOutLocal(ctx context.Context, accessToken string) error {
	return s.signOut(ctx, accessToken, "local")
}

func (s *Service) signOut(ctx context.Context, accessToken, scope string) error {
	if strings.TrimSpace(accessToken) == "" {
		return nil
	}
	endpoint := s.supabaseURL + "/auth/v1/logout"
	if scope != "" {
		endpoint += "?scope=" + scope
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("apikey", s.anonKey)
	req.Header.Set("Authorization", "Bearer "+accessToken)
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("logout failed: %s", resp.Status)
	}
	return nil
}

func (s *Service) authRequest(ctx context.Context, path string, payload map[string]string) (*authResponse, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.supabaseURL+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("apikey", s.anonKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, ErrAuthUnavailable
	}
	defer resp.Body.Close()

	if providerFailed(resp.StatusCode) {
		return nil, ErrAuthUnavailable
	}
	// Supabase can return an explicit duplicate instead of an obfuscated user.
	// Match only the structured signup code, never provider message text.
	if path == "/auth/v1/signup" && (resp.StatusCode == http.StatusUnprocessableEntity || resp.StatusCode == http.StatusBadRequest) {
		const limit = 8 << 10
		data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
		var failure struct {
			Code string `json:"error_code"`
		}
		if err == nil && len(data) <= limit && json.Unmarshal(data, &failure) == nil && failure.Code == "user_already_exists" {
			return nil, ErrConfirmationRequired
		}
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("auth request failed: %s", resp.Status)
	}

	var result authResponse
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, err
	}
	return &result, nil
}

func (s *Service) fetchUser(ctx context.Context, accessToken string) (User, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.supabaseURL+"/auth/v1/user", nil)
	if err != nil {
		return User{}, err
	}
	req.Header.Set("apikey", s.anonKey)
	req.Header.Set("Authorization", "Bearer "+accessToken)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return User{}, ErrAuthUnavailable
	}
	defer resp.Body.Close()
	if providerFailed(resp.StatusCode) {
		return User{}, ErrAuthUnavailable
	}
	if resp.StatusCode >= 400 {
		return User{}, fmt.Errorf("user lookup failed: %s", resp.Status)
	}

	var user User
	if err := json.NewDecoder(resp.Body).Decode(&user); err != nil {
		return User{}, err
	}
	if user.ID == "" {
		return User{}, errors.New("missing user id")
	}
	return user, nil
}

func (s *Service) SetSessionCookies(w http.ResponseWriter, r *http.Request, session *Session, refreshToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     AccessCookieName,
		Value:    session.AccessToken,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isSecureRequest(r),
		Expires:  expiryTime(session.ExpiresAt, session.ExpiresIn),
	})
	if strings.TrimSpace(refreshToken) != "" {
		http.SetCookie(w, &http.Cookie{
			Name:     RefreshCookieName,
			Value:    refreshToken,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			Secure:   isSecureRequest(r),
			Expires:  time.Now().Add(30 * 24 * time.Hour),
		})
	}
}

func ClearSessionCookies(w http.ResponseWriter, r *http.Request) {
	for _, name := range []string{AccessCookieName, RefreshCookieName} {
		http.SetCookie(w, &http.Cookie{
			Name:     name,
			Value:    "",
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			Secure:   isSecureRequest(r),
			MaxAge:   -1,
			Expires:  time.Unix(0, 0),
		})
	}
}

func (a *authResponse) toSession() Session {
	expiresAt := a.ExpiresAt
	if expiresAt == 0 {
		expiresAt = time.Now().Add(time.Duration(a.ExpiresIn) * time.Second).Unix()
	}
	return Session{
		AccessToken: a.AccessToken,
		TokenType:   firstNonEmpty(a.TokenType, "bearer"),
		ExpiresIn:   a.ExpiresIn,
		ExpiresAt:   expiresAt,
		User:        a.User,
	}
}

func readCookie(r *http.Request, name string) string {
	cookie, err := r.Cookie(name)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(cookie.Value)
}

func parseJWTExpiry(token string) int64 {
	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return 0
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return 0
	}
	var claims struct {
		Exp int64 `json:"exp"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil {
		return 0
	}
	return claims.Exp
}

func expiryTime(expiresAt int64, expiresIn int) time.Time {
	if expiresAt > 0 {
		return time.Unix(expiresAt, 0)
	}
	if expiresIn > 0 {
		return time.Now().Add(time.Duration(expiresIn) * time.Second)
	}
	return time.Now().Add(time.Hour)
}

func isSecureRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
)

var ErrPasswordPolicy = errors.New("password rejected by policy")

// RequestRecovery asks the provider to email a reset link. redirect is the
// server-configured redirect (config.Config.RecoveryRedirectURL), validated by
// the caller.
func (s *Service) RequestRecovery(ctx context.Context, redirect, email string) error {
	return s.recoveryRequest(ctx, http.MethodPost, "/auth/v1/recover?redirect_to="+url.QueryEscape(redirect), "", map[string]string{"email": email})
}
func (s *Service) VerifyRecovery(ctx context.Context, hash string) (*Session, error) {
	payload, err := s.authRequest(ctx, "/auth/v1/verify", map[string]string{"token_hash": hash, "type": "recovery"})
	if err != nil {
		return nil, err
	}
	session := payload.toSession()
	if session.User.ID == "" || session.AccessToken == "" {
		return nil, errors.New("invalid recovery session")
	}
	return &session, nil
}
func (s *Service) UpdateRecoveredPassword(ctx context.Context, token, password string) error {
	return s.recoveryRequest(ctx, http.MethodPut, "/auth/v1/user", token, map[string]string{"password": password})
}
func (s *Service) recoveryRequest(ctx context.Context, method, path, token string, payload map[string]string) error {
	data, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, method, s.supabaseURL+path, bytes.NewReader(data))
	if err != nil {
		return ErrAuthUnavailable
	}
	req.Header.Set("apikey", s.anonKey)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := s.httpClient.Do(req)
	if err != nil {
		return ErrAuthUnavailable
	}
	defer res.Body.Close()
	if providerFailed(res.StatusCode) || res.StatusCode == http.StatusRequestTimeout {
		return ErrAuthUnavailable
	}
	if res.StatusCode >= 400 {
		if method == http.MethodPut && (res.StatusCode == http.StatusUnprocessableEntity || res.StatusCode == http.StatusBadRequest) {
			var rejection struct {
				Code    string `json:"error_code"`
				Message string `json:"msg"`
			}
			_ = json.NewDecoder(res.Body).Decode(&rejection)
			if rejection.Code == "weak_password" || rejection.Code == "same_password" || rejection.Message == "Weak password" {
				return ErrPasswordPolicy
			}
		}
		return errors.New("provider rejected password recovery request")
	}
	return nil
}

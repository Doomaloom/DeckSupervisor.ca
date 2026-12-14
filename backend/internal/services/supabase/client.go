package supabase

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"cob-aquatics/internal/config"
	authsvc "cob-aquatics/internal/services/auth"
)

type Client struct {
	supabaseURL string
	apiKey      string
	httpClient  *http.Client
	accessToken string
	User        authsvc.User
}

// APIError preserves PostgREST's permission status for HTTP handlers.
type APIError struct {
	StatusCode int
	Message    string
	// Code is the PostgreSQL SQLSTATE (or PostgREST code) of the error body,
	// empty when the body had none. It is never shown to a caller.
	Code string
}

func (e *APIError) Error() string { return e.Message }

// Factory builds per-request clients. It holds only the configuration source and
// the shared outbound client; every credential lives in the Client it returns,
// which belongs to one request.
type Factory struct {
	cfg        config.Source
	httpClient *http.Client
}

func NewFactory(cfg config.Source, httpClient *http.Client) *Factory {
	return &Factory{cfg: cfg, httpClient: httpClient}
}

// AuthService builds the sign-in provider client from the current configuration.
func (f *Factory) AuthService() (*authsvc.Service, error) {
	return authsvc.NewService(f.cfg.Load(), f.httpClient)
}

// FromRequest verifies the caller's cookies and returns a client bound to that
// caller's token.
func (f *Factory) FromRequest(r *http.Request) (*Client, error) {
	cfg := f.cfg.Load()
	authService, err := authsvc.NewService(cfg, f.httpClient)
	if err != nil {
		return nil, err
	}
	session, _, err := authService.SessionFromRequest(r)
	if errors.Is(err, authsvc.ErrAuthUnavailable) {
		// Let callers tell a sign-in outage from a real refusal.
		return nil, err
	}
	if err != nil || session == nil {
		return nil, errors.New("unauthorized")
	}

	return newClientForSession(cfg, f.httpClient, session)
}

// ForSession is used only after the auth provider verifies a session. No service-role credential.
func (f *Factory) ForSession(session *authsvc.Session) (*Client, error) {
	return newClientForSession(f.cfg.Load(), f.httpClient, session)
}

func newClientForSession(cfg config.Config, httpClient *http.Client, session *authsvc.Session) (*Client, error) {
	if session == nil || session.User.ID == "" || session.AccessToken == "" {
		return nil, errors.New("unauthorized")
	}
	supabaseURL := cfg.SupabaseURL
	anonKey := cfg.SupabaseAnonKey
	if supabaseURL == "" || anonKey == "" {
		return nil, errors.New("missing supabase env config")
	}

	return &Client{
		supabaseURL: strings.TrimSuffix(supabaseURL, "/"),
		apiKey:      anonKey,
		httpClient:  httpClient,
		accessToken: session.AccessToken,
		User:        session.User,
	}, nil
}

// Service returns a client that uses the service-role credential.
func (f *Factory) Service() (*Client, error) {
	cfg := f.cfg.Load()
	supabaseURL := cfg.SupabaseURL
	serviceRoleKey, err := cfg.ServiceRoleKey()
	if supabaseURL == "" || err != nil {
		return nil, errors.New("missing supabase service env config")
	}

	return &Client{
		supabaseURL: strings.TrimSuffix(supabaseURL, "/"),
		apiKey:      serviceRoleKey,
		httpClient:  f.httpClient,
	}, nil
}

func (c *Client) Get(ctx context.Context, path string, query url.Values, out any) error {
	return c.request(ctx, http.MethodGet, path, query, nil, "", out)
}

func (c *Client) Post(ctx context.Context, path string, query url.Values, body any, prefer string, out any) error {
	return c.request(ctx, http.MethodPost, path, query, body, prefer, out)
}

func (c *Client) Patch(ctx context.Context, path string, query url.Values, body any, prefer string, out any) error {
	return c.request(ctx, http.MethodPatch, path, query, body, prefer, out)
}

func (c *Client) Delete(ctx context.Context, path string, query url.Values, prefer string, out any) error {
	return c.request(ctx, http.MethodDelete, path, query, nil, prefer, out)
}

func (c *Client) RPC(ctx context.Context, name string, body any, out any) error {
	return c.request(ctx, http.MethodPost, "/rest/v1/rpc/"+name, nil, body, "", out)
}

func (c *Client) request(
	ctx context.Context,
	method string,
	path string,
	query url.Values,
	body any,
	prefer string,
	out any,
) error {
	fullURL := c.supabaseURL + path
	if len(query) > 0 {
		fullURL += "?" + query.Encode()
	}

	var reader *bytes.Reader
	if body == nil {
		reader = bytes.NewReader(nil)
	} else {
		payload, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(payload)
	}

	req, err := http.NewRequestWithContext(ctx, method, fullURL, reader)
	if err != nil {
		return err
	}
	req.Header.Set("apikey", c.apiKey)
	if strings.TrimSpace(c.accessToken) != "" {
		req.Header.Set("Authorization", "Bearer "+c.accessToken)
	} else if looksLikeJWT(c.apiKey) {
		req.Header.Set("Authorization", "Bearer "+c.apiKey)
	}
	req.Header.Set("Content-Type", "application/json")
	if prefer != "" {
		req.Header.Set("Prefer", prefer)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		var apiErr map[string]any
		if err := json.NewDecoder(resp.Body).Decode(&apiErr); err == nil {
			if message, ok := apiErr["message"].(string); ok && strings.TrimSpace(message) != "" {
				code, _ := apiErr["code"].(string)
				return &APIError{StatusCode: resp.StatusCode, Message: message, Code: code}
			}
			if message, ok := apiErr["msg"].(string); ok && strings.TrimSpace(message) != "" {
				return &APIError{StatusCode: resp.StatusCode, Message: message}
			}
			if message, ok := apiErr["error"].(string); ok && strings.TrimSpace(message) != "" {
				return &APIError{StatusCode: resp.StatusCode, Message: message}
			}
		}
		return &APIError{StatusCode: resp.StatusCode, Message: fmt.Sprintf("supabase request failed: %s", resp.Status)}
	}

	if out == nil || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func looksLikeJWT(value string) bool {
	parts := strings.Split(strings.TrimSpace(value), ".")
	return len(parts) == 3
}

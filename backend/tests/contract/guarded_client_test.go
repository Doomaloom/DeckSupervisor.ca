package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"strings"
	"testing"
)

// Exercise the target's actual sign-in and cookie rotation. Each account gets a
// separate browser cookie jar even when a test shares one server among users.
type guardedClient struct {
	target Target
	fake   *Fake
	client *http.Client
}

func guardedToken(accountID string) string {
	return syntheticJWT(farFutureExp) + "-" + accountID
}

func newGuardedClient(t *testing.T, tg targetSpec, fake *Fake, accountID string) *guardedClient {
	t.Helper()
	fake.On("POST", "/auth/v1/token", func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Email string }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || !strings.HasSuffix(body.Email, "@example.invalid") {
			http.Error(w, "bad synthetic sign-in", http.StatusBadRequest)
			return
		}
		id := strings.TrimSuffix(body.Email, "@example.invalid")
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"access_token":%q,"refresh_token":"test-refresh","expires_in":3600,"user":{"id":%q,"email":%q}}`, guardedToken(id), id, body.Email)
	})
	fake.On("GET", "/auth/v1/user", func(w http.ResponseWriter, r *http.Request) {
		id, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "+guardedToken(""))
		if !ok || id == "" {
			http.Error(w, "invalid synthetic session", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"id":%q,"email":%q}`, id, id+"@example.invalid")
	})
	c := &guardedClient{target: tg.Factory(t, fake), fake: fake}
	return c.signInAs(t, accountID)
}

func (c *guardedClient) signInAs(t *testing.T, accountID string) *guardedClient {
	t.Helper()
	client := newClient(nil)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client.Jar = jar
	next := &guardedClient{target: c.target, fake: c.fake, client: client}
	body := fmt.Sprintf(`{"email":%q,"password":"synthetic"}`, accountID+"@example.invalid")
	login := next.json(t, "POST", "/api/auth/sign-in", body)
	if login.Status != http.StatusOK {
		t.Fatalf("test sign-in returned %d", login.Status)
	}
	for _, cookie := range (&http.Response{Header: login.Headers}).Cookies() {
		if cookie.Name == "decksupervisor_session" && cookie.Value != "" && cookie.HttpOnly {
			return next
		}
	}
	t.Fatal("test sign-in omitted the signed session cookie")
	return nil
}

func (c *guardedClient) json(t *testing.T, method, path, body string) probeResult {
	t.Helper()
	return c.request(t, method, path, "application/json", body)
}

// The upstream slice records one serial request. Concurrent tests should use
// client.Do directly and check the full fake log after the workers finish.
func (c *guardedClient) request(t *testing.T, method, path, contentType, body string) probeResult {
	t.Helper()
	req, err := http.NewRequest(method, c.target.BaseURL()+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", contractOrigin)
	if strings.HasPrefix(contentType, "multipart/") {
		// Retired upload endpoints can reject the headers without reading a
		// multi-megabyte request body. Wait for that decision before sending.
		req.Header.Set("Expect", "100-continue")
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	before := len(c.fake.Ops())
	resp, err := c.client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return probeResult{Pair: method + " " + path, Status: resp.StatusCode, Body: string(raw), Headers: resp.Header, Upstream: c.fake.Ops()[before:]}
}

// A signed-in call authenticates against the provider before any database
// operation. Reject extra requests as well as changes in credential class.
func checkGuardedCalls(t *testing.T, got probeResult, status int, data ...string) {
	t.Helper()
	if got.Status != status {
		t.Fatalf("%s returned %d, want %d (upstream %v)", got.Pair, got.Status, status, got.Upstream)
	}
	if code := map[int]string{400: "invalid_request", 403: "not_allowed", 404: "not_found", 502: "upstream_error"}[status]; code != "" {
		if got.Body != fmt.Sprintf("{\"error\":%q}\n", code) || got.Headers.Get("Content-Type") != "application/json" {
			t.Fatalf("%s: expected the fixed %s response", got.Pair, code)
		}
	}
	want := append([]string{"GET /auth/v1/user"}, data...)
	if len(got.Upstream) != len(want) {
		t.Fatalf("%s: upstream %v, want %v", got.Pair, got.Upstream, want)
	}
	for i, op := range got.Upstream {
		apiKey, bearer := "anon", "user"
		if want[i] == "POST /rest/v1/rpc/resolve_roster_batch" {
			apiKey, bearer = "service", "none"
		}
		if op.Method+" "+op.Path != want[i] || op.APIKey != apiKey || op.Bearer != bearer {
			t.Fatalf("%s: upstream call %d was %v, want %s (%s/%s)", got.Pair, i, op, want[i], apiKey, bearer)
		}
	}
}

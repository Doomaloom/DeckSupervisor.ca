package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
)

// Synthetic credential placeholders. They only let the fake classify which
// class of credential the code under test presented; they are not secrets and
// are never written to a golden.
const (
	contractOrigin = "http://localhost:3000"
	contractKey    = "VGVzdCBrZXkgZm9yIEhUVFAgcm91dGVzIG9ubHkhITE="
	fakeAnonKey    = "contract-anon-placeholder"
	fakeServiceKey = "sb_secret_contract_placeholder"
)

// UpstreamOp is one recorded call from the backend to the fake Auth or
// PostgREST service. It holds the credential CLASS, never a credential value.
type UpstreamOp struct {
	Method string `json:"method"`
	Path   string `json:"path"`
	Query  string `json:"query"`
	// APIKey is the class of the apikey header: anon, service, other or none.
	APIKey string `json:"apikey"`
	// Bearer is the class of the Authorization bearer: user, anon, service or none.
	Bearer string `json:"bearer"`
	// Fields are the sorted, comma-joined top-level JSON field NAMES of the
	// request body (never values); empty when the body is not a JSON object.
	Fields string `json:"fields,omitempty"`
}

func (o UpstreamOp) String() string {
	target := o.Path
	if o.Query != "" {
		target += "?" + o.Query
	}
	if o.Fields != "" {
		return fmt.Sprintf("%s %s [apikey=%s bearer=%s fields=%s]", o.Method, target, o.APIKey, o.Bearer, o.Fields)
	}
	return fmt.Sprintf("%s %s [apikey=%s bearer=%s]", o.Method, target, o.APIKey, o.Bearer)
}

// Fake is a deterministic stand-in for Supabase Auth and PostgREST. Every
// request is recorded. A request with no registered handler is answered 501 and
// fails the test immediately: there are no implicit upstream calls.
// errorer is the part of *testing.T the fake needs, so tests can observe failures.
type errorer interface {
	Errorf(format string, args ...any)
}

type Fake struct {
	t      errorer
	server *httptest.Server
	mu     sync.Mutex
	ops    []UpstreamOp
	routes map[string]http.HandlerFunc
	vars   map[string]string
	// Overrides are extra environment variables Env sets after the standard
	// ones (set before the target starts).
	Overrides map[string]string
	// RecordFields turns on UpstreamOp.Fields. Off by default so older goldens,
	// which predate the field, keep matching byte for byte.
	RecordFields bool
}

func NewFake(t *testing.T) *Fake {
	t.Helper()
	f := &Fake{t: t, routes: map[string]http.HandlerFunc{}, vars: map[string]string{}}
	f.server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.server.Close)
	return f
}

// On registers the response for "METHOD /path" (the query string is recorded
// but not part of the key).
func (f *Fake) On(method, path string, handler http.HandlerFunc) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.routes[method+" "+path] = handler
}

// JSON registers a fixed JSON response.
func (f *Fake) JSON(method, path string, status int, body string) {
	f.On(method, path, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	})
}

// Ops returns a copy of the recorded upstream operations in arrival order.
func (f *Fake) Ops() []UpstreamOp {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]UpstreamOp(nil), f.ops...)
}

// SetVar records a run value a fake handler observed (for example a generated
// grant id) so goldens can hold {{VAR:name}} for it. Values are never stored.
func (f *Fake) SetVar(name, value string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.vars[name] = value
}

// Vars returns a copy of the recorded run values.
func (f *Fake) Vars() map[string]string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := map[string]string{}
	for k, v := range f.vars {
		out[k] = v
	}
	return out
}

// EnvMap is the complete environment of the server under test: this fake's
// location and placeholder credentials, then Overrides. A key with an empty
// value is set and empty. Targets give the server exactly this (plus what they
// need to run), so nothing leaks in from the test process.
func (f *Fake) EnvMap() map[string]string {
	env := map[string]string{
		"ALLOWED_ORIGINS":           contractOrigin,
		"SESSION_ENVELOPE_KEY":      contractKey,
		"SUPABASE_URL":              f.server.URL,
		"SUPABASE_ANON_KEY":         fakeAnonKey,
		"VITE_SUPABASE_ANON_KEY":    "",
		"SUPABASE_SERVICE_ROLE_KEY": fakeServiceKey,
		"SUPABASE_SERVICE_KEY":      "",
	}
	for name, value := range f.Overrides {
		env[name] = value
	}
	return env
}

func (f *Fake) serve(w http.ResponseWriter, r *http.Request) {
	op := UpstreamOp{
		Method: r.Method,
		Path:   r.URL.Path,
		Query:  r.URL.RawQuery,
		APIKey: classifyKey(r.Header.Get("apikey")),
		Bearer: classifyBearer(r.Header.Get("Authorization")),
	}
	if r.Body != nil && f.RecordFields {
		raw, _ := io.ReadAll(r.Body)
		r.Body = io.NopCloser(bytes.NewReader(raw))
		var fields map[string]json.RawMessage
		if json.Unmarshal(raw, &fields) == nil && len(fields) > 0 {
			names := make([]string, 0, len(fields))
			for name := range fields {
				names = append(names, name)
			}
			sort.Strings(names)
			op.Fields = strings.Join(names, ",")
		}
	}
	f.mu.Lock()
	f.ops = append(f.ops, op)
	handler := f.routes[r.Method+" "+r.URL.Path]
	f.mu.Unlock()
	if handler == nil {
		f.t.Errorf("unexpected upstream call: %s", op)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotImplemented)
		_, _ = w.Write([]byte(`{"error":"unexpected upstream call"}`))
		return
	}
	handler(w, r)
}

func classifyKey(value string) string {
	switch value {
	case "":
		return "none"
	case fakeAnonKey:
		return "anon"
	case fakeServiceKey:
		return "service"
	}
	return "other"
}

func classifyBearer(header string) string {
	if header == "" {
		return "none"
	}
	token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
	switch token {
	case fakeAnonKey:
		return "anon"
	case fakeServiceKey:
		return "service"
	}
	return "user"
}

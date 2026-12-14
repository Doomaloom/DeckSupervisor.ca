package candidate

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	httpapi "cob-aquatics/internal/http"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/transport"
)

func TestParsePrefixes(t *testing.T) {
	for _, tc := range []struct {
		in      string
		want    []string
		wantErr string
	}{
		{"", nil, ""},
		{"   ", nil, ""},
		{"/api/auth", []string{"/api/auth"}, ""},
		{" /api/auth , /api/teams ", []string{"/api/auth", "/api/teams"}, ""},
		{"/api/planner-shares/{code}", []string{"/api/planner-shares/{code}"}, ""},
		{"api/auth", nil, "must start with"},
		{"/api/auth,teams", nil, `"teams": must start with`},
		{"/api/auth,,/api/teams", nil, "element 2 is empty"},
		{"/api/auth,", nil, "element 2 is empty"},
		{",/api/auth", nil, "element 1 is empty"},
		{"/api/a b", nil, "whitespace"},
		{"/api/a\tb", nil, "whitespace"},
		{"/api/a?x=1", nil, "must not contain"},
		{"/api/a#x", nil, "must not contain"},
		{"/api/a\x00", nil, "must not contain"},
	} {
		got, err := ParsePrefixes(tc.in)
		if tc.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("%q: error %v, want one containing %q", tc.in, err, tc.wantErr)
			}
			continue
		}
		if err != nil || strings.Join(got, "|") != strings.Join(tc.want, "|") {
			t.Errorf("%q: got %v, %v want %v", tc.in, got, err, tc.want)
		}
	}
}

// newTestAPI is a handlers.API with no upstream configured and its own
// stores, released at cleanup.
func newTestAPI(t *testing.T) *handlers.API {
	t.Helper()
	tf := transport.NewWithRoundTripper(nil)
	api := handlers.NewAPI(handlers.Deps{Config: config.Static(config.Config{Port: "0"}), HTTPClient: tf.Client()})
	t.Cleanup(func() { api.Release(); tf.Close() })
	return api
}

// TestLegacyPrefixValidation: with the real inventory, a prefix that is
// malformed or matches no route is a construction error (the binary exits),
// never a silent fall-through to the framework; valid prefixes report how many
// pairs each side owns.
func TestLegacyPrefixValidation(t *testing.T) {
	api := newTestAPI(t)
	all, err := InventoryOf(httpapi.NewRouterFor(api))
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 100 {
		t.Fatalf("inventory has %d pairs", len(all))
	}
	for _, tc := range []struct {
		name     string
		prefixes []string
		wantErr  string
	}{
		{"no leading slash", []string{"api/teams"}, "must start with"},
		{"empty element", []string{""}, "must start with"},
		{"typo matches nothing", []string{"/api/teamz"}, "matches no route"},
		{"one good one typo", []string{"/api/teams", "/api/healthh"}, `"/api/healthh" matches no route`},
		{"longer than any template", []string{"/api/health/x"}, "matches no route"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, err := New(api, Options{StaticDir: filepath.Join(t.TempDir(), "none"), LegacyPrefixes: tc.prefixes})
			if err == nil {
				_ = a.Close()
				t.Fatalf("New accepted %v", tc.prefixes)
			}
			if !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("error %q does not contain %q", err, tc.wantErr)
			}
		})
	}
	t.Run("counts", func(t *testing.T) {
		want := 0
		for _, e := range all {
			if strings.HasPrefix(e.Template, "/api/auth") || strings.HasPrefix(e.Template, "/api/health") {
				want++
			}
		}
		a, err := New(api, Options{StaticDir: filepath.Join(t.TempDir(), "none"), LegacyPrefixes: []string{"/api/auth", "/api/health"}})
		if err != nil {
			t.Fatal(err)
		}
		defer a.Close()
		fw, lg := a.Ownership()
		if lg != want || fw != 100-want || want == 0 {
			t.Errorf("Ownership() = framework %d legacy %d, want %d and %d", fw, lg, 100-want, want)
		}
		a2, err := New(api, Options{StaticDir: filepath.Join(t.TempDir(), "none")})
		if err != nil {
			t.Fatal(err)
		}
		defer a2.Close()
		if fw, lg := a2.Ownership(); fw != 100 || lg != 0 {
			t.Errorf("default Ownership() = %d, %d", fw, lg)
		}
	})
}

// stackRecorder notes which stack ran each real handler.
type stackRecorder struct {
	mu   sync.Mutex
	runs []string
}

func (s *stackRecorder) take() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.runs
	s.runs = nil
	return r
}

// recordedHandler builds the candidate over the REAL route inventory (the
// legacy router over one real handlers.API) with every real handler wrapped to
// record "METHOD template@stack", where stack is "framework" when the request
// came through the framework kernel and "legacy" when the legacy router served
// it. legacy picks the owner as in production.
func recordedHandler(t *testing.T, api *handlers.API, legacy func(Entry) bool) (http.Handler, *stackRecorder) {
	t.Helper()
	rec := &stackRecorder{}
	router := httpapi.NewRouterFor(api)
	err := router.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		tpl, _ := route.GetPathTemplate()
		inner := route.GetHandler()
		route.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			stack := "legacy"
			if r.Context().Value(originalRequest{}) != nil {
				stack = "framework"
			}
			rec.mu.Lock()
			rec.runs = append(rec.runs, r.Method+" "+tpl+"@"+stack)
			rec.mu.Unlock()
			inner.ServeHTTP(w, r)
		}))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	entries, err := InventoryOf(router)
	if err != nil {
		t.Fatal(err)
	}
	static := http.FileServer(http.Dir(filepath.Join(t.TempDir(), "none")))
	router.PathPrefix("/").Handler(static)
	a, err := assemble(entries, router, static, Options{Legacy: legacy})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a.Handler(), rec
}

const sharePayload = `{"displayName":"Host","dataset":{"classes":[{"classKey":"c1","serviceName":"Splash"}]}}`

type shareReply struct {
	ParticipantID string `json:"participantId"`
	Session       struct {
		Code         string `json:"code"`
		Participants []struct {
			ID          string `json:"id"`
			DisplayName string `json:"displayName"`
		} `json:"participants"`
	} `json:"session"`
}

func call(t *testing.T, h http.Handler, method, path, body string) (int, []byte) {
	t.Helper()
	rec := httptest.NewRecorder()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.1:1"
	h.ServeHTTP(rec, r)
	return rec.Code, rec.Body.Bytes()
}

// TestMixedOwnershipSharesStores runs the real inventory with a mixed
// Options.Legacy over one handlers.API. State written through a route one
// stack owns (a planner share created or joined) is read through a route the
// other stack owns, in both directions, and the recorder proves each request
// ran on the intended stack.
func TestMixedOwnershipSharesStores(t *testing.T) {
	for _, tc := range []struct {
		name                    string
		legacy                  func(Entry) bool
		createStack, otherStack string
	}{
		// framework creates (POST /api/planner-shares), legacy owns every
		// /api/planner-shares/{code}... route (read, join, leave).
		{"framework writes, legacy reads", PrefixOwner("/api/planner-shares/{code}"), "framework", "legacy"},
		// legacy creates, the framework owns every route under {code}.
		{"legacy writes, framework reads", func(e Entry) bool { return e.Pair() == "POST /api/planner-shares" }, "legacy", "framework"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, rec := recordedHandler(t, newTestAPI(t), tc.legacy)

			code, body := call(t, h, "POST", "/api/planner-shares", sharePayload)
			if code < 200 || code > 299 {
				t.Fatalf("create share: %d %s", code, body)
			}
			if got := rec.take(); len(got) != 1 || got[0] != "POST /api/planner-shares@"+tc.createStack {
				t.Fatalf("create ran %v, want the %s stack", got, tc.createStack)
			}
			var host shareReply
			if err := json.Unmarshal(body, &host); err != nil || host.Session.Code == "" || host.ParticipantID == "" {
				t.Fatalf("bad create reply %s: %v", body, err)
			}

			// Read through the other stack.
			path := "/api/planner-shares/" + host.Session.Code + "?participantId=" + host.ParticipantID
			code, body = call(t, h, "GET", path, "")
			if code != 200 {
				t.Fatalf("read through the %s stack: %d %s", tc.otherStack, code, body)
			}
			if got := rec.take(); len(got) != 1 || got[0] != "GET /api/planner-shares/{code}@"+tc.otherStack {
				t.Fatalf("read ran %v, want the %s stack", got, tc.otherStack)
			}
			if !bytes.Contains(body, []byte(host.Session.Code)) {
				t.Errorf("the other stack did not see the share: %s", body)
			}

			// Write through the other stack (join): the new participant is in
			// the share the creating stack made.
			code, body = call(t, h, "POST", "/api/planner-shares/"+host.Session.Code+"/join", `{"displayName":"Guest"}`)
			if code != 200 {
				t.Fatalf("join: %d %s", code, body)
			}
			if got := rec.take(); len(got) != 1 || got[0] != "POST /api/planner-shares/{code}/join@"+tc.otherStack {
				t.Fatalf("join ran %v, want the %s stack", got, tc.otherStack)
			}
			var guest shareReply
			if err := json.Unmarshal(body, &guest); err != nil || guest.ParticipantID == "" || guest.ParticipantID == host.ParticipantID {
				t.Fatalf("bad join reply %s: %v", body, err)
			}
			if len(guest.Session.Participants) != 2 {
				t.Errorf("joined share lists %d participants, want 2", len(guest.Session.Participants))
			}

			// The host reads the share again and sees the guest the other
			// stack added.
			code, body = call(t, h, "GET", path, "")
			if code != 200 || !strings.Contains(string(body), "Guest") {
				t.Fatalf("host share after join: %d %s", code, body)
			}
			rec.take()

			// A share that was never created is unknown to both stacks.
			if code, _ := call(t, h, "GET", "/api/planner-shares/NOSUCH?participantId=x", ""); code != 404 {
				t.Errorf("unknown code: %d", code)
			}
			if got := fmt.Sprint(rec.take()); !strings.Contains(got, "@"+tc.otherStack) {
				t.Errorf("unknown code ran %s", got)
			}
		})
	}
}

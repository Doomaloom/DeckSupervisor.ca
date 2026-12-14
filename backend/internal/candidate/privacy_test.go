package candidate

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}
func (s *syncBuffer) String() string { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

var secrets = []string{"SECRET-PATH", "SECRET-QUERY", "SECRET-COOKIE", "SECRET-AUTH", "SECRET-BODY", "SECRET-HEADER"}

func secretRequests() []request {
	hdr := http.Header{
		"Cookie":        {"decksupervisor_access_token=SECRET-COOKIE"},
		"Authorization": {"Bearer SECRET-AUTH"},
		"X-Custom":      {"SECRET-HEADER"},
		"Content-Type":  {"application/json"},
	}
	body := []byte(`{"password":"SECRET-BODY"}`)
	return []request{
		{Method: "POST", Path: "/api/teams/SECRET-PATH/members?token=SECRET-QUERY", Header: hdr, Body: body},
		{Method: "GET", Path: "/api/teams/SECRET-PATH/details?token=SECRET-QUERY", Header: hdr},
		{Method: "GET", Path: "/nope/SECRET-PATH?token=SECRET-QUERY", Header: hdr},
		{Method: "DELETE", Path: "/api/health/SECRET-PATH?token=SECRET-QUERY", Header: hdr, Body: body},
		{Method: "POST", Path: "/panic/SECRET-PATH?token=SECRET-QUERY", Header: hdr, Body: body},
		{Method: "POST", Path: "/native-panic/SECRET-PATH?token=SECRET-QUERY", Header: hdr, Body: body},
		{Method: "POST", Path: "/native-big/SECRET-PATH?token=SECRET-QUERY", Header: hdr, Body: bytes.Repeat([]byte("a"), 3<<20)},
	}
}

// TestProbeResponseLogPrivacy: capture EVERYTHING the framework logs, at the
// most verbose level, for requests carrying a secret in the path, query,
// cookie, Authorization header, another header and the JSON body, including a
// 404, a panic in a standard handler and a panic and a 413 in a native route.
// Production (warn level, the candidate default) logs nothing for any of
// them. At debug level the framework logs one line per request with the path
// (so a secret path segment appears) and never the query, headers, cookies or
// body.
func TestProbeResponseLogPrivacy(t *testing.T) {
	for _, mode := range []struct {
		name     string
		level    slog.Level
		redacted bool
	}{{"raw warn", slog.LevelWarn, false}, {"raw debug", slog.LevelDebug - 4, false}, {"redacted warn", slog.LevelWarn, true}, {"redacted debug", slog.LevelDebug - 4, true}, {"candidate default warn", slog.LevelWarn, true}} {
		level := mode.level
		var out syncBuffer
		logger := slog.New(slog.NewTextHandler(&out, &slog.HandlerOptions{Level: level, AddSource: true}))
		if mode.redacted {
			logger = NewLogger(&out, level)
		}
		// The candidate's own configuration (frameworkOptions: its env map,
		// middleware removal, disk unmounting, no limits on mounted routes and
		// catch-all); only the logger is swapped, plus three probe routes.
		static := http.NotFoundHandler()
		oo := Options{Logger: logger}
		if mode.name == "candidate default warn" {
			oo = Options{LogWriter: &out}
		}
		fo := frameworkOptions(nil, static, oo)
		mounted := fo.Routes.Bare
		fo.Routes.Bare = func(route *routing.Router, cfg *config.Config) {
			mounted(route, cfg)
			route.Handle("/panic/{id}", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { panic("handler panic") }))
			route.Post("/native-panic/{id}", func(r *web.Request) *web.Response { panic("native panic") })
			route.Post("/native-big/{id}", func(r *web.Request) *web.Response { return web.Text("x") })
		}
		fw, err := laravel.New(fo)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = fw.Close() })
		p := pairOf(t, http.NotFoundHandler(), &kernelHandler{app: fw, static: static}, nil)
		for _, rq := range secretRequests() {
			do(t, p.cand.URL, rq)
		}
		log := out.String()
		for _, s := range secrets {
			if strings.Contains(log, s) {
				if !mode.redacted && s == "SECRET-PATH" {
					t.Logf("%s: %s appears in the framework log (the path is logged)", mode.name, s)
				} else {
					t.Errorf("%s: secret %s found in framework log:\n%s", mode.name, s, log)
				}
			} else if !mode.redacted && s == "SECRET-PATH" {
				t.Logf("%s: %s not logged", mode.name, s)
			}
		}
		t.Logf("%s: %d bytes, %d lines logged for %d requests", mode.name, len(log), strings.Count(log, "\n"), len(secretRequests()))
		if mode.name == "redacted debug" {
			for _, l := range strings.Split(strings.TrimSpace(log), "\n") {
				t.Logf("  %s", clip([]byte(l)))
			}
		}
	}
}

var _ = io.Discard

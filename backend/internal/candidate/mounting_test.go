package candidate

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cob-aquatics/internal/http/routeparams"
)

func echoParams(names ...string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var parts []string
		for _, n := range names {
			parts = append(parts, fmt.Sprintf("%s=%q", n, routeparams.Param(r, n)))
		}
		fmt.Fprintf(w, "%s %s path=%q raw=%q params %s", r.Method, r.RequestURI, r.URL.Path, r.URL.RawPath, strings.Join(parts, " "))
	})
}

// TestProbeMountingParameters: values read through routeparams.WithSource,
// fed by the framework's path variables, equal the legacy router's value by
// value, together with what the handler sees in r.URL and r.RequestURI.
func TestProbeMountingParameters(t *testing.T) {
	p := miniPair(t, "",
		Entry{Method: "GET", Template: "/p/{a}", Handler: echoParams("a")},
		Entry{Method: "POST", Template: "/p/{a}", Handler: echoParams("a")},
		Entry{Method: "GET", Template: "/q/{a}/r/{b}", Handler: echoParams("a", "b")},
	)
	n := 0
	for _, v := range variants {
		for _, tpl := range []string{"/p/{a}", "/q/{a}/r/{b}", "/p/{a}/", "/p/x{a}", "/q/{a}/r/"} {
			path := expand(tpl, v.value)
			for _, m := range []string{"GET", "POST", "PUT", "HEAD"} {
				n++
				if d := p.compare(t, request{Method: m, Path: path}); d != "" {
					t.Errorf("%s %s: %s", m, path, d)
				}
			}
		}
	}
	t.Logf("%d parameter requests identical", n)
}

// TestProbeMountingMixedMethods: the same path with different methods reaches
// different handlers; an unregistered method yields the static fallback's 404
// (not 405), HEAD on a GET route is the fallback too.
func TestProbeMountingMixedMethods(t *testing.T) {
	h := func(name string) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, name) })
	}
	p := miniPair(t, "",
		Entry{Method: "GET", Template: "/m/{id}", Handler: h("get")},
		Entry{Method: "PUT", Template: "/m/{id}", Handler: h("put")},
		Entry{Method: "POST", Template: "/m/{id}", Handler: h("post")},
	)
	for _, m := range allMethods {
		if d := p.compare(t, request{Method: m, Path: "/m/1"}); d != "" {
			t.Errorf("%s: %s", m, d)
		}
	}
	for m, want := range map[string]string{"GET": "get", "PUT": "put", "POST": "post"} {
		o := do(t, p.cand.URL, request{Method: m, Path: "/m/1"})
		if string(o.Body) != want {
			t.Errorf("%s reached %q", m, o.Body)
		}
	}
	for _, m := range []string{"DELETE", "PATCH", "HEAD", "OPTIONS"} {
		o := do(t, p.cand.URL, request{Method: m, Path: "/m/1"})
		if o.Status != 404 {
			t.Errorf("%s: status %d, want the fallback's 404", m, o.Status)
		}
	}
}

// TestProbeMountingFallback: static dir missing, present, directory listing.
func TestProbeMountingFallback(t *testing.T) {
	dir := t.TempDir()
	must := func(err error) {
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(filepath.Join(dir, "assets", "sub"), 0o755))
	must(os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>index</html>"), 0o644))
	must(os.WriteFile(filepath.Join(dir, "assets", "app.js"), []byte("js"), 0o644))
	must(os.WriteFile(filepath.Join(dir, "assets", "sub", "b.css"), []byte("css"), 0o644))
	must(os.WriteFile(filepath.Join(dir, "plain.txt"), []byte("0123456789"), 0o644))

	for name, static := range map[string]string{"missing": filepath.Join(t.TempDir(), "nope"), "present": dir} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("SUPABASE_URL", "")
			p := newPair(t, static, nil, Options{})
			paths := []string{"/", "/index.html", "/index.html/", "/assets", "/assets/", "/assets/app.js", "/assets/sub/", "/assets/missing.js", "/plain.txt", "/sign-in", "/api/unknown", "/api/health/", "/assets/../index.html", "/%2e%2e/etc/passwd", "/plain.txt/"}
			for _, path := range paths {
				for _, m := range []string{"GET", "HEAD", "POST", "OPTIONS"} {
					if d := p.compare(t, request{Method: m, Path: path}); d != "" {
						t.Errorf("%s %s: %s", m, path, d)
					}
				}
			}
			for _, h := range []http.Header{
				{"Range": {"bytes=0-3"}},
				{"If-Modified-Since": {"Mon, 02 Jan 2090 15:04:05 GMT"}},
				{"Accept-Encoding": {"gzip, br"}},
			} {
				if d := p.compare(t, request{Method: "GET", Path: "/plain.txt", Header: h}); d != "" {
					t.Errorf("%v: %s", h, d)
				}
			}
			if name == "missing" {
				o := do(t, p.cand.URL, request{Method: "GET", Path: "/nothing"})
				if o.Status != 404 || !bytes.Equal(o.Body, []byte("404 page not found\n")) || o.Header.Get("Content-Type") != "text/plain; charset=utf-8" || o.Header.Get("X-Content-Type-Options") != "nosniff" {
					t.Errorf("fallback 404 shape: %d %q %v", o.Status, o.Body, o.Header)
				}
			}
		})
	}
}

// TestProbeMountingStaticOrder: API routes win over files of the same name.
func TestProbeMountingStaticOrder(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "api"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "api", "health"), []byte("file"), 0o644); err != nil {
		t.Fatal(err)
	}
	p := newPair(t, dir, nil, Options{})
	for _, m := range []string{"GET", "POST", "HEAD"} {
		if d := p.compare(t, request{Method: m, Path: "/api/health"}); d != "" {
			t.Errorf("%s: %s", m, d)
		}
	}
	if o := do(t, p.cand.URL, request{Method: "GET", Path: "/api/health"}); string(o.Body) != `{"status":"ok"}` {
		t.Errorf("health body %q", o.Body)
	}
}

// TestProbeMountingPrefixOnce: /api is part of each template; the framework
// adds no prefix of its own (Routes.Bare), so /api/api/health is not a route.
func TestProbeMountingPrefixOnce(t *testing.T) {
	t.Setenv("SUPABASE_URL", "")
	p := newPair(t, "", nil, Options{})
	for _, path := range []string{"/api/health", "/api/api/health", "/health", "/api/v1/health"} {
		if d := p.compare(t, request{Method: "GET", Path: path}); d != "" {
			t.Errorf("%s: %s", path, d)
		}
	}
	if o := do(t, p.cand.URL, request{Method: "GET", Path: "/api/api/health"}); o.Status != 404 {
		t.Errorf("/api/api/health: %d", o.Status)
	}
}

// TestProbeMountingHeadersAndCookies on a real server: repeated Set-Cookie
// values, header casing, multi-valued headers and the status line survive in
// order through the framework.
func TestProbeMountingHeadersAndCookies(t *testing.T) {
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "decksupervisor_access_token", Value: "a1", Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: 60})
		http.SetCookie(w, &http.Cookie{Name: "decksupervisor_refresh_token", Value: "r1", Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: 60})
		http.SetCookie(w, &http.Cookie{Name: "decksupervisor_recovery", Value: "x", Path: "/api/auth/recovery", HttpOnly: true, MaxAge: -1})
		w.Header().Add("Vary", "Origin")
		w.Header().Add("Vary", "Accept")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Disposition", `attachment; filename="x.xlsx"`)
		w.Header().Set("X-Custom", "1")
		w.Header()["x-lower"] = []string{"raw"}
		w.Header().Set("Location", "/elsewhere")
		w.WriteHeader(http.StatusCreated)
		io.WriteString(w, "body")
	})
	p := miniPair(t, "", Entry{Method: "POST", Template: "/c", Handler: h})
	if d := p.compare(t, request{Method: "POST", Path: "/c"}); d != "" {
		t.Error(d)
	}
	o := do(t, p.cand.URL, request{Method: "POST", Path: "/c"})
	if len(o.Cookies) != 3 || !strings.HasPrefix(o.Cookies[0], "decksupervisor_access_token=") || !strings.HasPrefix(o.Cookies[2], "decksupervisor_recovery=") {
		t.Errorf("cookie order: %q", o.Cookies)
	}
	if _, bad := o.Header["X-Request-Id"]; bad {
		t.Error("X-Request-Id leaked")
	}
}

var _ = httptest.NewRecorder

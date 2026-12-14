// Command metrics is a TEST-ONLY sampler for the B5 rehearsal. It builds the
// legacy production stack in process (app.New, which owns Metrics()), serves it
// on a loopback test server, sends a short synthetic batch twice and prints the
// route-template status counts before and after the second batch. Nothing here
// is served by the real binaries: Metrics() has no HTTP route.
package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"

	"cob-aquatics/internal/app"
)

func do(c *http.Client, base, method, path, body string, cookie *http.Cookie) {
	req, _ := http.NewRequest(method, base+path, strings.NewReader(body))
	if cookie != nil {
		req.AddCookie(cookie)
	}
	resp, err := c.Do(req)
	if err == nil {
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
	}
}

func counts(a *app.App) map[string]uint64 {
	m := map[string]uint64{}
	for _, r := range a.Metrics().Requests {
		m[fmt.Sprintf("%-6s %-50s %s", r.Method, r.Template, r.Status)] = r.Count
	}
	return m
}

func main() {
	a, err := app.New(nil, app.Deps{StaticDir: os.TempDir()})
	if err != nil {
		fmt.Println("metrics: app.New:", err)
		os.Exit(1)
	}
	defer a.Close()
	srv := httptest.NewServer(a.Handler())
	defer srv.Close()
	c := srv.Client()
	cred := `{"email":"supervisor@example.invalid","password":"Synthetic-test-only-42!"}`
	// batch 1: healthy traffic
	for i := 0; i < 5; i++ {
		do(c, srv.URL, "GET", "/api/health", "", nil)
	}
	do(c, srv.URL, "POST", "/api/auth/sign-in", cred, nil)
	do(c, srv.URL, "GET", "/api/account", "", nil)
	before := counts(a)
	// batch 2: more traffic including expected 401/404 and a bad credential
	for i := 0; i < 3; i++ {
		do(c, srv.URL, "GET", "/api/health", "", nil)
	}
	do(c, srv.URL, "POST", "/api/auth/sign-in", `{"email":"supervisor@example.invalid","password":"wrong"}`, nil)
	do(c, srv.URL, "GET", "/api/account", "", nil)
	do(c, srv.URL, "GET", "/api/sessions/00000000-0000-0000-0000-000000000009", "", &http.Cookie{Name: "decksupervisor_access_token", Value: "qa-token-02"})
	do(c, srv.URL, "GET", "/api/nope/with/a/secret-looking-id-123", "", nil)
	do(c, srv.URL, "POST", "/api/planner-shares/ABC123/join", `{"displayName":"x"}`, nil)
	after := counts(a)
	keys := map[string]bool{}
	for k := range before {
		keys[k] = true
	}
	for k := range after {
		keys[k] = true
	}
	sorted := make([]string, 0, len(keys))
	for k := range keys {
		sorted = append(sorted, k)
	}
	sort.Strings(sorted)
	fmt.Printf("%-6s %-50s %-6s %6s %6s\n", "method", "route template", "status", "before", "after")
	for _, k := range sorted {
		fmt.Printf("%s %6d %6d\n", k, before[k], after[k])
	}
	leak := false
	for k := range after {
		if strings.Contains(k, "secret-looking") || strings.Contains(k, "ABC123") || strings.Contains(k, "00000000-0000") {
			leak = true
		}
	}
	fmt.Println("raw paths, ids or share codes in any label:", leak)
}

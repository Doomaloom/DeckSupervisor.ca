package contract

import (
	"net/http"
	"strings"
	"testing"
)

// Signed-in browsers use a session-scoped registry. Tablet endpoints accept a
// separate grant, even when the browser happens to have valid session cookies.
func TestResultsCredentialBoundaries(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		resRPC("prepare_result_registry", http.StatusOK, "{}")(fake)
		resRPC("result_registry", http.StatusOK, resRegistry)(fake)
		browser := newGuardedClient(t, tg, fake, "00000000-0000-4000-8000-000000000001")
		loaded := browser.json(t, http.MethodGet, "/api/sessions/"+resSession+"/result-identities", "")
		if loaded.Status != http.StatusOK || strings.TrimSpace(loaded.Body) != resRegistry ||
			loaded.Headers.Get("Cache-Control") != "no-store, private" {
			t.Fatalf("registry read: status %d, cache policy %q", loaded.Status, loaded.Headers.Get("Cache-Control"))
		}
		want := []string{"/auth/v1/user", "/rest/v1/rpc/prepare_result_registry", "/rest/v1/rpc/result_registry"}
		if len(loaded.Upstream) != len(want) {
			t.Fatalf("registry calls: %+v", loaded.Upstream)
		}
		for i, op := range loaded.Upstream {
			if op.Path != want[i] || op.Bearer != "user" || op.APIKey != "anon" {
				t.Errorf("unexpected registry request %d: %+v", i, op)
			}
		}
		tablet := "/api/tablet/" + strings.Repeat("a", 64) + "/api/device-results"
		for _, path := range []string{"/api/device-results", tablet} {
			for _, item := range []struct{ method, suffix string }{{"GET", ""}, {"POST", "/upload"}} {
				denied := browser.json(t, item.method, path+item.suffix, "")
				if denied.Status != http.StatusUnauthorized || len(denied.Upstream) != 0 {
					t.Fatalf("browser cookie reached tablet API: %s status %d", denied.Pair, denied.Status)
				}
			}
		}
		// A signed-in caller cannot publish a package through the old code
		// exchange or use a code to retrieve a package.
		for _, item := range []struct {
			path, body string
			status     int
		}{
			{resSharesPath, resCreateBody("", resPackage("Synthetic Instructor")), http.StatusNotImplemented},
			{resSharesPath + "/redeem", `{"code":"123456"}`, http.StatusNotFound},
		} {
			denied := browser.json(t, http.MethodPost, item.path, item.body)
			if denied.Status != item.status || len(denied.Upstream) != 0 || strings.Contains(denied.Body, "Synthetic") {
				t.Fatalf("unexpected response for %s: %d", item.path, denied.Status)
			}
		}
	})
}

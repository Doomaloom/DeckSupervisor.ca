package contract

import (
	"encoding/json"
	"net/http"
	"reflect"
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
		// Reject the old unscoped publish after the account check. A browser
		// cookie cannot substitute for a valid public import code.
		invalid := browser.json(t, http.MethodPost, resSharesPath, resCreateBody("", resPackage("Synthetic Instructor")))
		checkGuardedCalls(t, invalid, http.StatusBadRequest)
		unknown := browser.json(t, http.MethodPost, resSharesPath+"/redeem", `{"code":"123456"}`)
		if unknown.Status != http.StatusNotFound || len(unknown.Upstream) != 0 || strings.Contains(unknown.Body, "Synthetic") {
			t.Fatalf("unexpected response for %s: %d", unknown.Pair, unknown.Status)
		}
	})
}

func TestSupervisorPublishesPublicImportOnlyCode(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		const account = "00000000-0000-4000-8000-000000000001"
		fake := NewFake(t)
		resRPC("my_setup_snapshot", http.StatusOK, `{"detail":{"account_id":"`+account+`",
			"sessions":[{"id":"`+resSession+`","responsible":true}],"centres":[],
			"instructors":[{"id":"instructor-a","display_name":"Alex Example","active":true}],
			"classes":[{"id":"`+resClass+`","session_instructor_id":"instructor-a","active":true}]},
			"progress":{},"record":{"session_id":"`+resSession+`","revision":1,
			"data":{"assignments":[{"instructorId":"instructor-a","classIds":["`+resClass+`"]}]}}}`)(fake)
		resRPC("result_registry", http.StatusOK, resRegistry)(fake)
		browser := newGuardedClient(t, tg, fake, account)
		pkg := resPackage("Alex Example", `{"sourceId":"course-a","name":"Synthetic Course A","level":"Swimmer 1",
			"startTime":"09:00","lessonDates":["2026-10-05","2026-10-12"],
			"swimmers":[{"sourceId":"swimmer-a","name":"Swimmer Example One"}]}`)
		body := `{"sessionId":"` + resSession + `","packages":[{"instructorId":"instructor-a","package":` + pkg + `}]}`
		published := browser.json(t, http.MethodPost, resSharesPath, body)
		checkGuardedCalls(t, published, http.StatusOK, "POST /rest/v1/rpc/my_setup_snapshot", "POST /rest/v1/rpc/result_registry")
		var room struct{ Codes []struct{ Code string } }
		if json.Unmarshal([]byte(published.Body), &room) != nil || len(room.Codes) != 1 || len(room.Codes[0].Code) != 6 {
			t.Fatal("expected one supervisor code")
		}
		tablet := &guardedClient{target: browser.target, fake: fake, client: newClient(nil)}
		got := tablet.json(t, http.MethodPost, resSharesPath+"/redeem", `{"code":"`+room.Codes[0].Code+`"}`)
		if got.Status != http.StatusOK || len(got.Upstream) != 0 || len(got.Headers.Values("Set-Cookie")) != 0 {
			t.Fatalf("public redemption: status %d, upstream %v", got.Status, got.Upstream)
		}
		var actual, expected any
		if json.Unmarshal([]byte(got.Body), &actual) != nil || json.Unmarshal([]byte(`{"package":`+pkg+`}`), &expected) != nil || !reflect.DeepEqual(actual, expected) {
			t.Fatal("expected only the selected instructor's package, without sync or host credentials")
		}
	})
}

package authzqa

import (
	"testing"
	"time"
)

func TestInstructorNameSearchAndEmailFallback(t *testing.T) {
	for _, stack := range stacks {
		t.Run(stack, func(t *testing.T) {
			clk := newClock()
			srv := startApp(t, stack, serverOpts{clock: clk, env: map[string]string{"LOOKUP_RATE_PER_MINUTE": "3"}})
			persona := "search-" + stack
			if _, err := W.control("POST", "/__control/accounts", map[string]any{
				"email": email(persona), "password": password, "confirmed": true,
			}); err != nil {
				t.Fatal(err)
			}
			b := signedIn(t, srv.URL, persona)
			id := idOf(t, b.do("POST", "/api/sessions", map[string]any{
				"program_id": swimming, "csv_facility": "Search Pool", "csv": true,
				"start_date": "2040-01-07", "end_date": "2040-01-28", "weekday": 6,
				"start_time": "09:00", "end_time": "12:00",
			}), "session")
			base := "/api/accounts/lookup?purpose=session_link&context=" + id
			name := base + "&name=leslie+" + stack
			if r := newBrowser(t, srv.URL).do("GET", name, nil); r.Status != 401 {
				t.Fatalf("guest lookup: %d %s", r.Status, r.Body)
			}
			if r := b.do("GET", name, nil); r.Status != 403 {
				t.Fatalf("default-off lookup: %d %s", r.Status, r.Body)
			}
			profile := map[string]any{"first_name": "Leslie", "last_name": stack, "instructor_search": true}
			accountID := idOf(t, b.do("PUT", "/api/profile", profile), "profile")
			b = signedIn(t, srv.URL, persona)
			clk.Advance(4 * time.Second)
			want := `{"accounts":[{"id":"` + accountID + `","display_name":"Leslie ` + stack + `","detail":"se•••` + persona[len(persona)-1:] + `@example.test"}]}` + "\n"
			if r := b.do("GET", name, nil); r.Status != 200 || r.Body != want || r.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("name search after sign-in: %d %s", r.Status, r.Body)
			}
			if r := b.do("GET", base+"&name=nobody", nil); r.Status != 200 || r.Body != "{\"accounts\":[]}\n" {
				t.Fatalf("no matches: %d %s", r.Status, r.Body)
			}
			if r := b.do("GET", name, nil); r.Status != 429 || r.Header.Get("Retry-After") != "60" {
				t.Fatalf("suggestion limit: %d retry after %s", r.Status, r.Header.Get("Retry-After"))
			}
			if got := idOf(t, b.do("GET", base+"&email="+email("plain"), nil), "account"); got != W.accounts["plain"] {
				t.Fatalf("exact email returned %q", got)
			}
			const matches = "/api/accounts/instructor-matches"
			if r := b.do("POST", matches, map[string]any{"names": []string{"Leslie " + stack}}); r.Status != 429 {
				t.Fatalf("pre-creation batch must share the name rate limit: %d %s", r.Status, r.Body)
			}
			if r := b.do("POST", matches, map[string]string{"email": email("plain")}); r.Status != 403 {
				t.Fatalf("owning a CSV session does not grant pre-creation lookup: %d %s", r.Status, r.Body)
			}
			supervisor := signedIn(t, srv.URL, "supv")
			if r := supervisor.do("POST", matches, map[string]string{"email": email(persona)}); r.Status != 200 || r.Body != want || r.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("supervisor exact email: %d %s", r.Status, r.Body)
			}
			clk.Advance(time.Minute)
			if r := b.do("GET", name, nil); r.Status != 200 {
				t.Fatalf("retry after advertised delay: %d %s", r.Status, r.Body)
			}

			save := func(revision int, roster ...map[string]string) reply {
				return b.do("PUT", "/api/sessions/"+id+"/instructors", map[string]any{
					"expected_revision": revision, "roster": roster,
				})
			}
			selected := map[string]string{"display_name": "Leslie", "link_account_id": accountID}
			if r := save(1, selected, selected); r.Status != 409 || decodeJSON(t, r.Body)["error"] != "conflict" {
				t.Fatalf("duplicate links: %d %s", r.Status, r.Body)
			}
			if r := save(1, selected); r.Status != 200 {
				t.Fatalf("corrected roster: %d %s", r.Status, r.Body)
			}
			if r := save(1, selected); r.Status != 409 || decodeJSON(t, r.Body)["error"] != "stale" {
				t.Fatalf("stale roster: %d %s", r.Status, r.Body)
			}
			// Omitting the old row retires it, so the new row can take over the link.
			if r := save(2, selected); r.Status != 200 || decodeJSON(t, r.Body)["instructors"].([]any)[0].(map[string]any)["account_id"] != accountID {
				t.Fatalf("moving a link: %d %s", r.Status, r.Body)
			}
		})
	}
}

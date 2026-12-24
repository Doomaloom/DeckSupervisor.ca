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
			want := `{"accounts":[{"id":"` + accountID + `","display_name":"Leslie ` + stack + `"}]}` + "\n"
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
			clk.Advance(time.Minute)
			if r := b.do("GET", name, nil); r.Status != 200 {
				t.Fatalf("retry after advertised delay: %d %s", r.Status, r.Body)
			}
		})
	}
}

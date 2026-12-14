package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Upstream fakes and helpers specific to the sessions family: the PostgREST
// tables and RPCs the session, share and instructor-roster handlers call, plus
// the Auth user lookup and the token refresh. Everything is synthetic.

const (
	sessUserID  = "00000000-0000-4000-8000-000000000001" // the caller of testUserJSON
	sessOtherID = "00000000-0000-4000-8000-000000000002" // another account
	sessSID     = "00000000-0000-4000-8000-0000000000a1" // a session
	sessTeamID  = "00000000-0000-4000-8000-0000000000b1" // a team
	sessAsgID   = "00000000-0000-4000-8000-0000000000c1" // an instructor assignment
	sessAcctID  = "00000000-0000-4000-8000-0000000000d1" // a linked part-time account
)

// sessUp runs several fake registrations as one Upstream setup.
func sessUp(parts ...func(*Fake)) func(*Fake) {
	return func(f *Fake) {
		for _, part := range parts {
			part(f)
		}
	}
}

func sessAuth(f *Fake) { providerUserOK(f) }

// sessAuthAs answers the Auth user lookup with a different account.
func sessAuthAs(id, email string) func(*Fake) {
	return func(f *Fake) {
		f.JSON("GET", "/auth/v1/user", 200, fmt.Sprintf(`{"id":%q,"email":%q}`, id, email))
	}
}

func sessProfileAs(id, email, accountType string) func(*Fake) {
	return func(f *Fake) {
		f.JSON("GET", "/rest/v1/profiles", 200, fmt.Sprintf(
			`[{"id":%q,"email":%q,"first_name":"Sam","last_name":"Swimmer","location":null,"account_type":%q}]`, id, email, accountType))
	}
}

func sessProfile(f *Fake) { sessProfileAs(sessUserID, "swimmer@example.test", "full_time")(f) }

// sessProfileCreatedOnFirstUse: the first lookup is empty, the handler inserts
// the profile with the caller's token, the second lookup finds it.
func sessProfileCreatedOnFirstUse(f *Fake) {
	var mu sync.Mutex
	lookups := 0
	f.On("GET", "/rest/v1/profiles", func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		lookups++
		n := lookups
		mu.Unlock()
		if n == 1 {
			sessReply(w, 200, `[]`)
			return
		}
		sessReply(w, 200, fmt.Sprintf(`[{"id":%q,"email":"swimmer@example.test","first_name":"","last_name":"","location":null,"account_type":"full_time"}]`, sessUserID))
	})
	f.JSON("POST", "/rest/v1/profiles", 201, ``)
}

func sessReply(w http.ResponseWriter, status int, body string) {
	if body != "" {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

// sessRest registers a fixed PostgREST table response.
func sessRest(method, table string, status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON(method, "/rest/v1/"+table, status, body) }
}

// sessRPC registers a fixed PostgREST RPC response.
func sessRPC(name string, status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON("POST", "/rest/v1/rpc/"+name, status, body) }
}

// sessCanEdit answers can_edit_session. When allowed, it answers true only for
// the arguments the backend must send (the caller's own id and the session of
// the URL), so a wrong p_uid or p_session_id shows up as a 403.
func sessCanEdit(allowed bool) func(*Fake) {
	if !allowed {
		return sessRPC("can_edit_session", 200, "false")
	}
	return func(f *Fake) {
		f.On("POST", "/rest/v1/rpc/can_edit_session", func(w http.ResponseWriter, r *http.Request) {
			body := jsonBody(r)
			sessReply(w, 200, fmt.Sprintf("%t", body["p_uid"] == sessUserID && body["p_session_id"] == sessSID))
		})
	}
}

func sessDrop(method, path string) func(*Fake) {
	return func(f *Fake) { f.On(method, path, dropConnection) }
}

// sessEchoSessions answers an insert or update of public.sessions with the
// posted fields plus a fixed id, so the golden shows exactly which values the
// backend forwarded (created_by, normalised locations, unknown fields).
func sessEchoSessions(method string, status int) func(*Fake) {
	return func(f *Fake) {
		f.On(method, "/rest/v1/sessions", func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			row := map[string]any{}
			_ = json.Unmarshal(raw, &row)
			row["id"] = sessSID
			out, _ := json.Marshal([]map[string]any{row})
			sessReply(w, status, string(out))
		})
	}
}

// sessRow is a synthetic session row as PostgREST returns it.
func sessRow(createdBy, location, sources string) string {
	return fmt.Sprintf(`{"id":%q,"team_id":null,"created_by":%q,"session_day":"Monday","session_season":"Fall","session_year":2026,"start_date":"2026-09-14","end_date":"2026-12-07","location":%s,"source_locations":%s,"session_start_time24":"17:30","session_end_time24":"18:30","instructors":[{"name":"Instructor One"}]}`,
		sessSID, createdBy, location, sources)
}

// sessToday is the date the handlers use for share lookups (Toronto time, UTC
// when the zone database is missing), exposed to goldens as {{VAR:TODAY}}.
func sessToday() string {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		return time.Now().UTC().Format("2006-01-02")
	}
	return time.Now().In(loc).Format("2006-01-02")
}

func sessSetToday(f *Fake) { f.SetVar("TODAY", sessToday()) }

// sessShareToday answers the shared-with-me lookup of current/{id}.
func sessShareToday(allowEdits bool) func(*Fake) {
	return func(f *Fake) {
		sessSetToday(f)
		f.On("GET", "/rest/v1/session_shares", func(w http.ResponseWriter, _ *http.Request) {
			sessReply(w, 200, fmt.Sprintf(`[{"allow_roster_edits":%t,"share_date":%q}]`, allowEdits, sessToday()))
		})
	}
}

// ---- refresh: an expired access token with a valid refresh cookie ----

func sessTokenBody(access, refresh string) string {
	return fmt.Sprintf(`{"access_token":%q,"token_type":"bearer","expires_in":3600,"expires_at":%d,"refresh_token":%q,"user":%s}`,
		access, int64(farFutureExp+1), refresh, testUserJSON)
}

// sessRefreshing: the access token is refused, the refresh grant succeeds.
func sessRefreshing(f *Fake) {
	f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`)
	f.On("POST", "/auth/v1/token", func(w http.ResponseWriter, _ *http.Request) {
		sessReply(w, 200, sessTokenBody(sessRotatedAccess, "refresh-rotated-placeholder"))
	})
}

// ---- failure outcomes the same call can return ----

type sessOutcome struct {
	slug  string
	apply func(f *Fake, method, path string)
}

func sessFixed(status int, body string) func(*Fake, string, string) {
	return func(f *Fake, method, path string) { f.JSON(method, path, status, body) }
}

// sessFailures are the upstream answers frozen for every data call.
var sessFailures = []sessOutcome{
	{"upstream_500", sessFixed(500, `{"message":"boom"}`)},
	{"upstream_404_missing", sessFixed(404, `{"code":"PGRST205","message":"Could not find the table 'public.sessions' in the schema cache"}`)},
	{"upstream_409_conflict", sessFixed(409, `{"code":"23505","message":"duplicate key value violates unique constraint \"sessions_pkey\""}`)},
	{"upstream_403_denied", sessFixed(403, `{"code":"42501","message":"permission denied for table sessions"}`)},
	{"upstream_401_expired", sessFixed(401, `{"message":"JWT expired"}`)},
	{"upstream_error_without_message", sessFixed(502, `<html>bad gateway</html>`)},
	{"upstream_success_not_json", sessFixed(200, `<html>ok</html>`)},
	{"upstream_dropped", func(f *Fake, method, path string) { f.On(method, path, dropConnection) }},
}

// The Go client puts the ephemeral upstream port into transport errors.
var sessPortGen = Gen{Name: "port", Find: regexp.MustCompile(`127\.0\.0\.1:(\d+)`)}
var sessPortRules = map[string]GenRule{"port": {Pattern: `\d{4,5}`}}

func sessPad(prefix, suffix string, total int) string {
	n := total - len(prefix) - len(suffix)
	if n < 0 {
		panic("sessions: padding target too small")
	}
	return prefix + strings.Repeat("x", n) + suffix
}

// sessRotatedAccess is the access token the refresh grant hands out.
var sessRotatedAccess = syntheticJWT(farFutureExp + 1)

// sessRequireRotatedToken wraps every PostgREST handler registered so far so it
// answers 401 unless the call carries the rotated access token.
func sessRequireRotatedToken(f *Fake) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for key, handler := range f.routes {
		if !strings.Contains(key, " /rest/v1/") {
			continue
		}
		handler := handler
		f.routes[key] = func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer "+sessRotatedAccess {
				sessReply(w, 401, `{"message":"stale access token"}`)
				return
			}
			handler(w, r)
		}
	}
}

// sessSaveEcho answers save_session_with_instructors with what the database
// function would receive: which keys p_fields holds (so the golden shows that
// instructor_roster and instructors were stripped) and the roster length.
func sessSaveEcho(f *Fake) {
	f.On("POST", "/rest/v1/rpc/save_session_with_instructors", func(w http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		fields, _ := body["p_fields"].(map[string]any)
		keys := make([]string, 0, len(fields))
		for k := range fields {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		roster, _ := body["p_roster"].([]any)
		out, _ := json.Marshal(map[string]any{"id": body["p_session"], "p_fields_keys": keys, "p_roster_len": len(roster)})
		sessReply(w, 200, string(out))
	})
}

// sessSearchEcho answers the profile search and echoes the arguments it got
// (query and limit) as extra columns of the first row.
func sessSearchEcho(f *Fake) {
	f.On("POST", "/rest/v1/rpc/search_linkable_part_time_profiles", func(w http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		q, _ := body["p_query"].(string)
		first := map[string]any{"id": sessAcctID, "first_name": "Pat", "last_name": "Parttime", "email": "pat@example.test", "echo_query_len": len(q), "echo_limit": body["p_limit"], "echo_session": body["p_session"]}
		if len(q) <= 200 {
			first["echo_query"] = q
		}
		second := map[string]any{"id": sessOtherID, "first_name": "Pat", "last_name": "Partner", "email": "partner@example.test"}
		out, _ := json.Marshal([]any{first, second})
		sessReply(w, 200, string(out))
	})
}

// sessLinkEcho answers link_session_instructor_assignment with the arguments it got.
func sessLinkEcho(f *Fake) {
	f.On("POST", "/rest/v1/rpc/link_session_instructor_assignment", func(w http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		out, _ := json.Marshal([]any{map[string]any{"id": body["p_assignment"], "name": "Instructor One", "account_id": body["p_account"], "echo_session": body["p_session"]}})
		sessReply(w, 200, string(out))
	})
}

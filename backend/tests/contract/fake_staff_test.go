package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Upstream fakes and helpers specific to the staff family (request
// assignments, session notes, session reports, report cards). Everything here
// is prefixed "staff" so it never collides with another family's helpers.

const (
	staffUserID    = "00000000-0000-4000-8000-000000000001"
	staffOwnerID   = "00000000-0000-4000-8000-0000000000a1"
	staffMemberID  = "00000000-0000-4000-8000-0000000000b1"
	staffTeamID    = "60000000-0000-4000-8000-000000000001"
	staffSessionID = "50000000-0000-4000-8000-000000000001"
	staffNoteID    = "30000000-0000-4000-8000-000000000001"
	staffReportID  = "40000000-0000-4000-8000-000000000001"
	staffAssignID  = "a0000000-0000-4000-8000-000000000001"
)

// A dropped PostgREST connection surfaces the Go transport error, which names
// the fake's ephemeral port. The port is the only generated part of the body.
var staffGens = []Gen{{Name: "port", Find: regexp.MustCompile(`127\.0\.0\.1:(\d+)`)}}
var staffRules = map[string]GenRule{"port": {Pattern: `\d+`}}

func staffAll(fs ...func(*Fake)) func(*Fake) {
	return func(f *Fake) {
		for _, g := range fs {
			if g != nil {
				g(f)
			}
		}
	}
}

func staffReply(w http.ResponseWriter, status int, body string) {
	if body != "" {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

// staffOn answers METHOD path with a fixed response.
func staffOn(method, path string, status int, body string) func(*Fake) {
	return func(f *Fake) {
		f.On(method, path, func(w http.ResponseWriter, _ *http.Request) { staffReply(w, status, body) })
	}
}

// staffDropOn closes the connection without a response.
func staffDropOn(method, path string) func(*Fake) {
	return func(f *Fake) {
		f.On(method, path, func(w http.ResponseWriter, _ *http.Request) {
			if hj, ok := w.(http.Hijacker); ok {
				if conn, _, err := hj.Hijack(); err == nil {
					conn.Close()
				}
			}
		})
	}
}

// staffWrite answers a write and, inside the fake, checks the Prefer header and
// the forwarded body (field values, which the golden does not hold). A failed
// check fails the scenario.
func staffWrite(method, path string, status int, resp, prefer string, check func([]byte) string) func(*Fake) {
	return func(f *Fake) {
		f.On(method, path, func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			if got := r.Header.Get("Prefer"); got != prefer {
				f.t.Errorf("%s %s: Prefer header %q, want %q", method, path, got, prefer)
			}
			if check != nil {
				if msg := check(raw); msg != "" {
					f.t.Errorf("%s %s: forwarded body: %s", method, path, msg)
				}
			}
			staffReply(w, status, resp)
		})
	}
}

func staffCanon(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func staffTimeOK(v any) bool {
	s, ok := v.(string)
	if !ok {
		return false
	}
	at, err := time.Parse(time.RFC3339Nano, s)
	return err == nil && at.After(time.Now().Add(-time.Minute)) && at.Before(time.Now().Add(time.Minute))
}

func staffMatchObject(got, want map[string]any, timeKeys []string) string {
	isTime := map[string]bool{}
	for _, k := range timeKeys {
		isTime[k] = true
	}
	for k, v := range got {
		if isTime[k] {
			if !staffTimeOK(v) {
				return fmt.Sprintf("%s is not a current RFC 3339 time: %v", k, v)
			}
			continue
		}
		w, ok := want[k]
		if !ok {
			return fmt.Sprintf("unexpected field %q", k)
		}
		if staffCanon(w) != staffCanon(v) {
			return fmt.Sprintf("field %q = %s, want %s", k, staffCanon(v), staffCanon(w))
		}
	}
	for k := range want {
		if _, ok := got[k]; !ok {
			return fmt.Sprintf("missing field %q", k)
		}
	}
	for _, k := range timeKeys {
		if _, ok := got[k]; !ok {
			return fmt.Sprintf("missing time field %q", k)
		}
	}
	return ""
}

// sameObject requires the forwarded JSON object to hold exactly the wanted
// fields and values; timeKeys must hold a current RFC 3339 time.
func sameObject(want map[string]any, timeKeys ...string) func([]byte) string {
	return func(raw []byte) string {
		var got map[string]any
		if err := json.Unmarshal(raw, &got); err != nil {
			return "not a JSON object: " + err.Error()
		}
		return staffMatchObject(got, want, timeKeys)
	}
}

// sameRows requires the forwarded JSON array to hold exactly the wanted rows,
// compared by instructor (the handler builds them from a Go map, so their order
// varies and is not part of the contract). Duplicates and missing rows fail.
func sameRows(want []map[string]any, timeKeys ...string) func([]byte) string {
	return func(raw []byte) string {
		var got []map[string]any
		if err := json.Unmarshal(raw, &got); err != nil {
			return "not a JSON array of objects: " + err.Error()
		}
		if len(got) != len(want) {
			return fmt.Sprintf("%d rows, want %d", len(got), len(want))
		}
		key := func(m map[string]any) string { s, _ := m["instructor"].(string); return s }
		sort.Slice(got, func(i, j int) bool { return key(got[i]) < key(got[j]) })
		w := append([]map[string]any(nil), want...)
		sort.Slice(w, func(i, j int) bool { return key(w[i]) < key(w[j]) })
		for i := range got {
			if msg := staffMatchObject(got[i], w[i], timeKeys); msg != "" {
				return fmt.Sprintf("row %d (%s): %s", i, key(got[i]), msg)
			}
		}
		return ""
	}
}

// bigField requires a string field of at least n bytes (proof that an
// over-1-MiB value reached upstream unchanged in size); for a non-string field
// it checks the encoded size.
func bigField(name string, n int) func([]byte) string {
	return func(raw []byte) string {
		var got map[string]json.RawMessage
		if err := json.Unmarshal(raw, &got); err != nil {
			return err.Error()
		}
		if len(got[name]) < n {
			return fmt.Sprintf("field %q is %d bytes, want at least %d", name, len(got[name]), n)
		}
		return ""
	}
}

// rawHas requires the forwarded body to contain a literal fragment (to show a
// wrong-typed value was forwarded untouched).
func rawHas(fragment string) func([]byte) string {
	return func(raw []byte) string {
		if !strings.Contains(string(raw), fragment) {
			return fmt.Sprintf("body does not contain %s", fragment)
		}
		return ""
	}
}

// staffProfile answers the profile lookup every request-assignment route makes.
func staffProfile(accountType string) func(*Fake) {
	return staffOn("GET", "/rest/v1/profiles", 200, fmt.Sprintf(`[{"id":%q,"email":"swimmer@example.test","first_name":"Sam","last_name":"Swimmer","location":null,"account_type":%q}]`, staffUserID, accountType))
}

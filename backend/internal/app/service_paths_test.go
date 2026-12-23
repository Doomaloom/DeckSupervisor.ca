package app_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
)

const (
	anonKey    = "anon-test"
	serviceKey = "sb_secret_test_service_key"
)

func classID(user string) string {
	return "00000000-0000-4000-8000-00000000002" + strings.TrimPrefix(user, "u")
}
func enrolmentID(user string) string {
	return "00000000-0000-4000-8000-00000000003" + strings.TrimPrefix(user, "u")
}

const enrolmentRequest = `{"match_keys":["test-client-key"]}`

func (f *fakeUpstream) classLookup(w http.ResponseWriter, r *http.Request, user string) {
	if r.Method != "GET" || r.Header.Get("apikey") != anonKey || r.URL.Query().Get("id") != "eq."+classID(user) {
		f.t.Errorf("class lookup bypassed the caller or used another user's class")
	}
	fmt.Fprintf(w, `[{"id":%q,"session_id":"00000000-0000-4000-8000-000000000040"}]`, classID(user))
}

func (f *fakeUpstream) enrolmentRPC(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.Header.Get("apikey") != serviceKey || r.Header.Get("Authorization") != "" {
		f.t.Errorf("invalid service credentials on %s", r.URL.Path)
	}
	var args struct {
		Actor string   `json:"p_actor"`
		Class string   `json:"p_class"`
		Keys  []string `json:"p_match_keys"`
	}
	if json.NewDecoder(r.Body).Decode(&args) != nil || len(args.Keys) != 1 || len(args.Keys[0]) != 64 {
		f.t.Errorf("expected one opaque enrolment alias")
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	for _, user := range testUsers {
		if args.Class == classID(user) && args.Actor == accountID(user) {
			f.record(r.URL.Path, user)
			fmt.Fprintf(w, `[{"match_key":%q,"enrolment_id":%q}]`, args.Keys[0], enrolmentID(user))
			return
		}
	}
	f.t.Errorf("enrolment RPC mixed users or classes")
	http.Error(w, "invalid actor", http.StatusForbidden)
}

// Both registration and read-only matching check visibility as the caller,
// then use the service client with that same actor and class.
func TestConcurrentEnrolmentsKeepCallerAndServiceCredentialsSeparate(t *testing.T) {
	up := newFakeUpstream(t)
	a := newApp(t, validEnv(up))
	const workers = 2
	const rounds = 6
	var wg sync.WaitGroup
	for _, user := range testUsers {
		cookies := signIn(t, a, user)
		for worker := 0; worker < workers; worker++ {
			wg.Add(1)
			go func(user string) {
				defer wg.Done()
				for i := 0; i < rounds; i++ {
					for _, suffix := range []string{"", "/match"} {
						path := "/api/classes/" + classID(user) + "/enrolments" + suffix
						w := do(a, "POST", path, enrolmentRequest, "", cookies...)
						var result struct {
							Enrolments []struct {
								Key string `json:"match_key"`
								ID  string `json:"enrolment_id"`
							}
						}
						if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Enrolments) != 1 ||
							result.Enrolments[0].ID != enrolmentID(user) || result.Enrolments[0].Key != "test-client-key" {
							t.Errorf("%s returned incorrect enrolments for %s (HTTP %d)", path, user, w.Code)
							return
						}
					}
				}
			}(user)
		}
	}
	wg.Wait()
	for _, user := range testUsers {
		for path, want := range map[string]int{
			"/auth/v1/user":                    2 * workers * rounds,
			"/rest/v1/classes":                 2 * workers * rounds,
			"/rest/v1/rpc/register_enrolments": workers * rounds,
			"/rest/v1/rpc/match_enrolments":    workers * rounds,
		} {
			if got := up.count(path, user); got != want {
				t.Errorf("%s %s: got %d calls, want %d", user, path, got, want)
			}
		}
	}
}

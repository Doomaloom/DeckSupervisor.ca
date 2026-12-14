package app_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const (
	anonKey    = "anon-test"
	serviceKey = "sb_secret_test_service_key"
)

// credentialUpstream distinguishes the two credential classes the backend uses
// and checks every upstream call against the user it is made for.
//
//	user class:    apikey == anonKey and Authorization == "Bearer tok-<id>"
//	service class: apikey == serviceKey and no Authorization header
type credentialUpstream struct {
	server *httptest.Server
	mu     sync.Mutex
	bad    []string
	user   map[string]int // user-class calls per user
	svc    int            // service-class calls
	minted []string       // "<session>|<creator>" seen by result_mint
	posted []string       // "<created_by>|<team_id>" seen by POST /sessions
}

func newCredentialUpstream(t *testing.T) *credentialUpstream {
	t.Helper()
	f := &credentialUpstream{user: map[string]int{}}
	f.server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.server.Close)
	return f
}

func (f *credentialUpstream) violation(format string, args ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.bad = append(f.bad, fmt.Sprintf(format, args...))
}

// userCall checks a user-class call and returns the user it belongs to.
func (f *credentialUpstream) userCall(r *http.Request) string {
	auth := r.Header.Get("Authorization")
	if r.Header.Get("apikey") != anonKey || !strings.HasPrefix(auth, "Bearer tok-") {
		f.violation("%s %s expected user credentials, got apikey=%q auth=%q", r.Method, r.URL.Path, r.Header.Get("apikey"), auth)
		return ""
	}
	id := strings.TrimPrefix(auth, "Bearer tok-")
	f.mu.Lock()
	f.user[id]++
	f.mu.Unlock()
	return id
}

func (f *credentialUpstream) serviceCall(r *http.Request) {
	if r.Header.Get("apikey") != serviceKey || r.Header.Get("Authorization") != "" {
		f.violation("%s %s expected service credentials, got apikey=%q auth=%q", r.Method, r.URL.Path, r.Header.Get("apikey"), r.Header.Get("Authorization"))
		return
	}
	f.mu.Lock()
	f.svc++
	f.mu.Unlock()
}

func (f *credentialUpstream) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	body, _ := io.ReadAll(r.Body)
	switch {
	case r.URL.Path == "/auth/v1/user":
		bearer := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !strings.HasPrefix(bearer, "tok-") {
			http.Error(w, `{"msg":"bad token"}`, http.StatusUnauthorized)
			return
		}
		id := strings.TrimPrefix(bearer, "tok-")
		fmt.Fprintf(w, `{"id":%q,"email":%q}`, id, id+"@example.invalid")

	case r.URL.Path == "/rest/v1/profiles" && r.Method == "GET":
		id := f.userCall(r)
		if r.URL.Query().Get("id") != "eq."+id {
			f.violation("profile lookup %q carried bearer of %q", r.URL.Query().Get("id"), id)
		}
		fmt.Fprintf(w, `[{"id":%q,"email":%q,"account_type":"full_time"}]`, id, id+"@example.invalid")

	case r.URL.Path == "/rest/v1/teams" && r.Method == "GET":
		id := f.userCall(r)
		if r.URL.Query().Get("owner_id") != "eq."+id || r.URL.Query().Get("id") != "eq.team-"+id {
			f.violation("team check %v carried bearer of %q", r.URL.Query(), id)
		}
		fmt.Fprintf(w, `[{"id":"team-%s"}]`, id)

	case r.URL.Path == "/rest/v1/sessions" && r.Method == "POST":
		f.serviceCall(r)
		var payload map[string]any
		_ = json.Unmarshal(body, &payload)
		f.mu.Lock()
		f.posted = append(f.posted, fmt.Sprintf("%v|%v", payload["created_by"], payload["team_id"]))
		f.mu.Unlock()
		fmt.Fprintf(w, `[{"id":"s-%v","created_by":%q}]`, payload["created_by"], payload["created_by"])

	case strings.HasPrefix(r.URL.Path, "/rest/v1/rpc/"):
		var args map[string]any
		_ = json.Unmarshal(body, &args)
		session, _ := args["p_session"].(string)
		name := strings.TrimPrefix(r.URL.Path, "/rest/v1/rpc/")
		if name == "result_mint" {
			f.serviceCall(r)
			creator, _ := args["p_creator"].(string)
			f.mu.Lock()
			f.minted = append(f.minted, session+"|"+creator)
			f.mu.Unlock()
			fmt.Fprint(w, `{"expiresAt":"2030-01-01T00:00:00Z"}`)
			return
		}
		id := f.userCall(r)
		if session != "sess-"+id {
			f.violation("rpc %s for session %q carried bearer of %q", name, session, id)
		}
		switch name {
		case "result_admin":
			fmt.Fprint(w, `[]`)
		case "result_registry":
			fmt.Fprintf(w, `{"datasetId":"demo","courses":[{"sourceId":"course-a","classId":"cls-%s","instructorId":"ins-%s","swimmers":[]}]}`, id, id)
		case "session_instructor_roster":
			fmt.Fprintf(w, `[{"id":"ins-%s","name":"Alex"}]`, id)
		default:
			f.violation("unexpected rpc %s", name)
			fmt.Fprint(w, `null`)
		}

	default:
		f.violation("unexpected upstream call %s %s", r.Method, r.URL.Path)
		http.NotFound(w, r)
	}
}

func boundDevicePayload(session string) string {
	return fmt.Sprintf(`{"sessionId":%q,"packages":[{"instructor":"Alex","package":{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"demo","instructor":"Alex","courses":[{"sourceId":"course-a"}]}}]}`, session)
}

// Service-role paths: session creation (user client for the ownership checks,
// service client for the insert) and device-share redemption (user client to
// bind the package at creation, service client to mint tokens at redemption),
// run by several users at once, must never mix credential classes or users.
func TestConcurrentServiceRolePathsCarryTheRightCredentialAndUser(t *testing.T) {
	up := newCredentialUpstream(t)
	env := upstreamEnv(&fakeUpstream{server: up.server})
	env["SUPABASE_ANON_KEY"] = anonKey
	env["SUPABASE_SERVICE_ROLE_KEY"] = serviceKey
	a := newApp(t, env)

	users := []string{"u1", "u2", "u3", "u4"}
	const workers = 2
	const rounds = 6
	var wg sync.WaitGroup
	errs := make(chan string, len(users)*workers*rounds*2)
	for ui, user := range users {
		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func(user string, ui, w int) {
				defer wg.Done()
				for i := 0; i < rounds; i++ {
					remote := fmt.Sprintf("10.%d.%d.%d:1", ui, w, i)

					create := fmt.Sprintf(`{"team_id":"team-%s","session_day":"Mo","location":" Pool "}`, user)
					rec := do(a, "POST", "/api/sessions", create, remote, signedIn(user))
					var created struct {
						Session struct {
							ID        string `json:"id"`
							CreatedBy string `json:"created_by"`
						} `json:"session"`
					}
					if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &created) != nil || created.Session.CreatedBy != user {
						errs <- fmt.Sprintf("%s create session: %d %s", user, rec.Code, rec.Body)
						return
					}

					rec = do(a, "POST", "/api/device-shares", boundDevicePayload("sess-"+user), remote, signedIn(user))
					var started struct {
						Codes []struct {
							Code string `json:"code"`
						} `json:"codes"`
					}
					if rec.Code != http.StatusCreated || json.Unmarshal(rec.Body.Bytes(), &started) != nil || len(started.Codes) != 1 {
						errs <- fmt.Sprintf("%s create device share: %d %s", user, rec.Code, rec.Body)
						return
					}
					// A tablet redeems without any cookie.
					rec = do(a, "POST", "/api/device-shares/redeem", `{"code":"`+started.Codes[0].Code+`"}`, remote)
					var redeemed struct {
						Sync struct {
							SessionID    string `json:"sessionId"`
							InstructorID string `json:"instructorId"`
							UploadToken  string `json:"uploadToken"`
						} `json:"sync"`
					}
					if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &redeemed) != nil || redeemed.Sync.SessionID != "sess-"+user || redeemed.Sync.InstructorID != "ins-"+user || redeemed.Sync.UploadToken == "" {
						errs <- fmt.Sprintf("%s redeem: %d %s", user, rec.Code, rec.Body)
						return
					}
				}
			}(user, ui, w)
		}
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Error(e)
	}

	up.mu.Lock()
	defer up.mu.Unlock()
	if len(up.bad) > 0 {
		t.Fatalf("%d credential/identity violations, first: %s", len(up.bad), up.bad[0])
	}
	perUser := workers * rounds
	counts := map[string]int{}
	for _, entry := range up.posted {
		counts[entry]++
	}
	minted := map[string]int{}
	for _, entry := range up.minted {
		minted[entry]++
	}
	for _, user := range users {
		if counts[user+"|team-"+user] != perUser {
			t.Errorf("service insert for %s: want %d with its own created_by and team, got %d (%v)", user, perUser, counts[user+"|team-"+user], counts)
		}
		if minted["sess-"+user+"|"+user] != perUser {
			t.Errorf("result_mint for %s: want %d with its own session and creator, got %d (%v)", user, perUser, minted["sess-"+user+"|"+user], minted)
		}
		if up.user[user] == 0 {
			t.Errorf("no user-class upstream calls recorded for %s", user)
		}
	}
	if want := len(users) * perUser * 2; up.svc != want {
		t.Errorf("service-class calls: want %d (one insert and one mint per round), got %d", want, up.svc)
	}
}

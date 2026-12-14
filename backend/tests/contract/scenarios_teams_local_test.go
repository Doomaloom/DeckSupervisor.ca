package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"testing"
)

// Two behaviours cannot be frozen by a byte-exact golden, so they are checked
// here, inside the teams family, with the same fake and target.

// TestTeamsCurrentOrderInsensitive checks GET /api/teams/current when the
// answer holds several teams. The handler merges owned and member teams through
// a Go map, so the order of "teams" changes from run to run. The test runs the
// request many times and, for every run, compares each team's exact JSON bytes
// by team ID, rejects duplicates and missing teams, and checks the envelope,
// status, headers, cookies and the ordered upstream calls byte for byte. It
// logs how many different orders it saw.
func TestTeamsCurrentOrderInsensitive(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		const (
			t1  = `{"id":"` + tmTeam1 + `","name":"Lakeview Dolphins","available_locations":["Lakeview Pool","Harbour Pool"]}`
			t2  = `{"id":"` + tmTeam2 + `","name":"Harbour Rays","available_locations":["Harbour Pool"]}`
			t3  = `{"id":"` + tmTeam3 + `","name":"Lakeview Juniors","available_locations":[]}`
			sel = "select=id%2Cname%2Cavailable_locations"
		)
		cases := []struct {
			name   string
			user   string
			mutate func(*tmWorld)
			want   map[string]string
			ops    []UpstreamOp
		}{
			{
				// Owns teams 1 and 3, is a member row of team 2, and also has a
				// member row for its own team 1 (collapses into one entry).
				name: "owner_with_member_rows", user: "owner",
				mutate: func(w *tmWorld) {
					w.members = append(w.members, map[string]any{"team_id": tmTeam1, "user_id": tmOwnerID, "role": "member"})
				},
				want: map[string]string{tmTeam1: t1, tmTeam2: t2, tmTeam3: t3},
				ops: []UpstreamOp{
					{Method: "GET", Path: "/rest/v1/team_members", Query: "select=team_id&user_id=eq." + tmOwnerID},
					{Method: "GET", Path: "/rest/v1/teams", Query: "owner_id=eq." + tmOwnerID + "&" + sel},
					{Method: "GET", Path: "/rest/v1/teams", Query: "id=in.%28" + tmTeam2 + "%2C" + tmTeam1 + "%2C" + tmTeam3 + "%29&" + sel},
				},
			},
			{
				name: "member_of_two_teams", user: "member",
				want: map[string]string{tmTeam1: t1, tmTeam2: t2},
				ops: []UpstreamOp{
					{Method: "GET", Path: "/rest/v1/team_members", Query: "select=team_id&user_id=eq." + tmMemberID},
					{Method: "GET", Path: "/rest/v1/teams", Query: "owner_id=eq." + tmMemberID + "&" + sel},
					{Method: "GET", Path: "/rest/v1/teams", Query: "id=in.%28" + tmTeam1 + "%2C" + tmTeam2 + "%29&" + sel},
				},
			},
		}
		for _, c := range cases {
			c := c
			t.Run(c.name, func(t *testing.T) {
				s := tmSc("teams_current_multi_"+c.name, c.user, c.mutate, tmGet("/api/teams/current"))
				wantOps := make([]UpstreamOp, 0, len(c.ops)+1)
				wantOps = append(wantOps, UpstreamOp{Method: "GET", Path: "/auth/v1/user", APIKey: "anon", Bearer: "user"})
				for _, op := range c.ops {
					op.APIKey, op.Bearer = "anon", "user"
					wantOps = append(wantOps, op)
				}
				orders := map[string]int{}
				for run := 0; run < 60; run++ {
					got, _, _ := runScenario(t, tg.Factory, s)
					if got.Status != 200 {
						t.Fatalf("run %d: status %d, body %q", run, got.Status, got.Body)
					}
					if ct := got.Header.Get("Content-Type"); ct != "application/json" {
						t.Fatalf("run %d: Content-Type %q", run, ct)
					}
					if cookies := got.Header.Values("Set-Cookie"); len(cookies) != 0 {
						t.Fatalf("run %d: unexpected Set-Cookie %q", run, cookies)
					}
					for _, diff := range CompareUpstream(wantOps, got.Upstream) {
						t.Errorf("run %d: %s", run, diff)
					}
					order := checkTeamsByID(t, run, got.Body, c.want)
					orders[order]++
				}
				kinds := make([]string, 0, len(orders))
				for k := range orders {
					kinds = append(kinds, k)
				}
				sort.Strings(kinds)
				t.Logf("60 runs, %d distinct order(s) seen", len(kinds))
			})
		}
	})
}

// checkTeamsByID verifies {"teams":[...]}\n holds exactly the wanted teams
// (each byte for byte, once) and returns the order seen.
func checkTeamsByID(t *testing.T, run int, body []byte, want map[string]string) string {
	t.Helper()
	const head, tail = `{"teams":[`, "]}\n"
	text := string(body)
	if !strings.HasPrefix(text, head) || !strings.HasSuffix(text, tail) {
		t.Fatalf("run %d: unexpected envelope %q", run, text)
	}
	var elems []json.RawMessage
	if err := json.Unmarshal([]byte("["+text[len(head):len(text)-len(tail)]+"]"), &elems); err != nil {
		t.Fatalf("run %d: %v in %q", run, err, text)
	}
	seen := map[string]bool{}
	var order []string
	for _, raw := range elems {
		var idOnly struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(raw, &idOnly); err != nil {
			t.Fatalf("run %d: %v", run, err)
		}
		if seen[idOnly.ID] {
			t.Fatalf("run %d: duplicate team %s in %q", run, idOnly.ID, text)
		}
		seen[idOnly.ID] = true
		wantRaw, known := want[idOnly.ID]
		if !known {
			t.Fatalf("run %d: unexpected team %s", run, idOnly.ID)
		}
		if !bytes.Equal(raw, []byte(wantRaw)) {
			t.Fatalf("run %d: team %s differs:\n got %s\nwant %s", run, idOnly.ID, raw, wantRaw)
		}
		order = append(order, idOnly.ID[len(idOnly.ID)-4:])
	}
	for id := range want {
		if !seen[id] {
			t.Fatalf("run %d: team %s missing from %q", run, id, text)
		}
	}
	return strings.Join(order, ",")
}

// TestTeamsCreateJSONNullBodyAbortsConnection freezes a crash: POST /api/teams
// with the body "null" decodes into a nil map, and the handler then assigns
// payload["owner_id"], which panics. net/http recovers, logs and closes the
// connection, so the client sees a transport error and no response. The
// session lookup is the only upstream call. (PATCH /api/teams/{id} with the
// same body does not panic; see teams_update_json_null_forwarded.)
func TestTeamsCreateJSONNullBodyAbortsConnection(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) { teamsCreateNullBody(t, tg, globalFrozen) })
}

// teamsCreateNullBody is the body of the test above; the report-mode controls
// run it against a mutant with a soft context.
func teamsCreateNullBody(t *testing.T, tg targetSpec, fz *frozenCtx) {
	{
		vars := tmVars()
		fake := NewFake(t)
		tmNewWorld(vars).install(fake)
		target := tg.Factory(t, fake)
		req, err := http.NewRequest("POST", target.BaseURL()+"/api/teams", strings.NewReader("null"))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Cookie", "decksupervisor_access_token="+vars["OWNER"])
		resp, err := newClient(nil).Do(req)
		if err == nil {
			raw, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			fz.fatal(t, "TestTeamsCreateJSONNullBodyAbortsConnection", tg.Name, "want a transport error (handler panic), got status %d body %q", resp.StatusCode, raw)
		}
		if !strings.Contains(err.Error(), "EOF") {
			fz.fatal(t, "TestTeamsCreateJSONNullBodyAbortsConnection", tg.Name, "want an EOF transport error, got %v", err)
		}
		ops := fake.Ops()
		want := []UpstreamOp{{Method: "GET", Path: "/auth/v1/user", APIKey: "anon", Bearer: "user"}}
		if len(ops) != 1 || ops[0] != want[0] {
			t.Fatalf("upstream calls = %v, want only the session lookup", fmt.Sprint(ops))
		}
	}
}

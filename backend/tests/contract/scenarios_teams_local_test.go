package contract

import (
	"fmt"
	"net/http"
	"testing"
)

const (
	guardedProgram = "00000000-0000-0000-0000-000000005001"
	guardedCentre  = "00000000-0000-4000-8000-000000002001"
	teamReadQuery  = "order=name%2Cid&select=id%2Cname%2Cprogram_id%2Cteam_centres%28centre_id%2Ccentres%28name%29%29"
)

// Visibility comes from the caller's teams read. The response must preserve
// its ordered rows, including teams without any assigned centres.
func TestTeamsCurrentUsesCallerVisibility(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		const (
			first     = `{"id":"` + tmTeam2 + `","name":"Harbour Rays","program_id":"` + guardedProgram + `",`
			second    = `{"id":"` + tmTeam1 + `","name":"Lakeview Dolphins","program_id":"` + guardedProgram + `",`
			third     = `{"id":"` + tmTeam3 + `","name":"Lakeview Juniors","program_id":"` + guardedProgram + `",`
			locations = `"team_centres":[{"centre_id":"` + guardedCentre + `","centres":{"name":"Harbour Pool"}}]}`
			empty     = `"team_centres":[]}`
			mapped    = `"centres":["` + guardedCentre + `"],"available_locations":["Harbour Pool"]}`
			none      = `"centres":[],"available_locations":[]}`
		)
		fake := NewFake(t)
		fake.On("GET", "/rest/v1/teams", func(w http.ResponseWriter, r *http.Request) {
			switch r.Header.Get("Authorization") {
			case "Bearer " + guardedToken(tmOwnerID):
				impReply(w, 200, "["+first+locations+","+second+locations+","+third+empty+"]")
			case "Bearer " + guardedToken(tmMemberID):
				impReply(w, 200, "["+first+locations+","+second+locations+"]")
			default:
				impReply(w, 403, `{"code":"42501"}`)
			}
		})
		owner := newGuardedClient(t, tg, fake, tmOwnerID)
		member := owner.signInAs(t, tmMemberID)
		denied := owner.signInAs(t, impOtherID)
		for _, tc := range []struct {
			client *guardedClient
			rows   string
		}{
			{owner, first + mapped + "," + second + mapped + "," + third + none},
			{member, first + mapped + "," + second + mapped},
			{owner, first + mapped + "," + second + mapped + "," + third + none},
		} {
			got := tc.client.json(t, "GET", "/api/teams/current", "")
			checkGuardedCalls(t, got, 200, "GET /rest/v1/teams")
			if got.Upstream[1].Query != teamReadQuery {
				t.Fatalf("team query: %s", got.Upstream[1].Query)
			}
			if got.Body != `{"teams":[`+tc.rows+"]}\n" || got.Headers.Get("Content-Type") != "application/json" || got.Headers.Get("Cache-Control") != "no-store" {
				t.Fatalf("unexpected team list: %s", got.Body)
			}
			cookies := (&http.Response{Header: got.Headers}).Cookies()
			if len(cookies) != 1 || cookies[0].Name != "decksupervisor_session" || !cookies[0].HttpOnly {
				t.Fatal("a foreground team read should renew only the signed session cookie")
			}
		}
		checkGuardedCalls(t, denied.json(t, "GET", "/api/teams/current", ""), 403, "GET /rest/v1/teams")
	})
}

func TestTeamsCreateValidatesJSON(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, tmOwnerID)
		for _, body := range []string{"null", `{"name":"Lakeview"}`, `{"name":"Lakeview","program_id":"` + guardedProgram + `","centre_ids":null}`} {
			checkGuardedCalls(t, c.json(t, "POST", "/api/teams", body), 400)
		}
		fake.JSON("POST", "/rest/v1/rpc/create_team", 200, fmt.Sprintf("%q", tmTeam1))
		team := `{"id":"` + tmTeam1 + `","name":"Lakeview","program_id":"` + guardedProgram + `"`
		fake.JSON("GET", "/rest/v1/teams", 200, "["+team+`,"team_centres":[]}]`)
		body := `{"name":"Lakeview","program_id":"` + guardedProgram + `","centre_ids":["` + guardedCentre + `"]}`
		got := c.json(t, "POST", "/api/teams", body)
		checkGuardedCalls(t, got, 200, "POST /rest/v1/rpc/create_team", "GET /rest/v1/teams")
		if got.Upstream[2].Query != "id=eq."+tmTeam1+"&"+teamReadQuery || got.Body != `{"team":`+team+`,"centres":[],"available_locations":[]}}`+"\n" {
			t.Fatal("create did not return the caller's saved team")
		}
	})
}

package authzqa

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestTeamsCallerLifecycle(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			owner := signedIn(t, srv.URL, "proga")
			member := signedIn(t, srv.URL, "plain")
			other := signedIn(t, srv.URL, "progb")
			call := func(b *browser, method, path string, body any, want int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != want {
					t.Fatalf("%s %s: %d %s, want %d", method, path, r.Status, r.Body, want)
				}
				return r.Body
			}
			idOf := func(body, key string) string {
				t.Helper()
				var rows map[string]struct{ ID string }
				if json.Unmarshal([]byte(body), &rows) != nil || rows[key].ID == "" {
					t.Fatalf("missing %s id: %s", key, body)
				}
				return rows[key].ID
			}
			call(owner, "POST", "teams", "null", 400)
			create := map[string]any{"name": "Synthetic Team", "centre_ids": []string{W.ids["cedar"]}, "program_id": swimming, "owner_id": W.accounts["plain"], "available_locations": []string{"Injected"}}
			call(other, "POST", "teams", create, 403)
			raw := call(owner, "POST", "teams", create, 200)
			if strings.Contains(raw, "Injected") || !strings.Contains(raw, "Cedar") {
				t.Fatal(raw)
			}
			id := idOf(raw, "team")
			team := "teams/" + id
			owned := call(owner, "GET", "teams/owned", nil, 200)
			if !strings.Contains(owned, id) || !strings.Contains(owned, `"centres":[{"id":"`+W.ids["cedar"]+`"`) || strings.Contains(owned, "Maple") {
				t.Fatal(owned)
			}
			call(member, "PATCH", team, map[string]string{"name": "Other"}, 403)
			call(owner, "PATCH", team, map[string]string{"name": "Renamed", "owner_account_id": W.accounts["plain"]}, 200)
			call(owner, "POST", team+"/invites", map[string]string{"invitee_id": W.accounts["unconf"]}, 409)
			invite := func() string {
				return idOf(call(owner, "POST", team+"/invites", map[string]string{"invitee_id": W.accounts["plain"]}, 200), "invite")
			}
			key := invite()
			if raw := call(owner, "GET", team+"/details", nil, 200); !strings.Contains(raw, key) {
				t.Fatal(raw)
			}
			if raw := call(member, "GET", "account", nil, 200); !strings.Contains(raw, key) || !strings.Contains(raw, "Renamed") {
				t.Fatal(raw)
			}
			call(member, "GET", team+"/details", nil, 403)
			call(other, "POST", "team-invites/"+key+"/accept", nil, 403)
			call(member, "POST", "team-invites/"+key+"/decline", nil, 204)
			call(owner, "POST", "team-invites/"+invite()+"/revoke", nil, 204)
			call(member, "POST", "team-invites/"+invite()+"/accept", nil, 204)
			for _, path := range []string{"teams/current", "teams/member", team + "/details", "account"} {
				if raw := call(member, "GET", path, nil, 200); !strings.Contains(raw, id) || !strings.Contains(raw, "Renamed") {
					t.Fatalf("%s: %s", path, raw)
				}
			}
			if raw := call(other, "GET", "teams/current", nil, 200); strings.Contains(raw, id) {
				t.Fatal(raw)
			}
			if raw := call(owner, "GET", team+"/members", nil, 200); !strings.Contains(raw, W.accounts["plain"]) || strings.Contains(raw, "email") {
				t.Fatal(raw)
			}
			remove := team + "/members/" + W.accounts["plain"]
			call(other, "DELETE", remove, nil, 403)
			call(member, "DELETE", remove, nil, 204)
			call(owner, "DELETE", remove, nil, 204)
			call(member, "GET", team+"/details", nil, 403)
		})
	}
}

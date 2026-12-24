package authzqa

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestDeviceLessonPlansSupervisorOnly(t *testing.T) {
	persona, _ := ensureTestSupervisor(t)
	for _, stack := range stacks {
		t.Run(stack, func(t *testing.T) {
			srv := startApp(t, stack, serverOpts{})
			sup := signedIn(t, srv.URL, persona)
			instructor := signedIn(t, srv.URL, "pt1")
			outsider := signedIn(t, srv.URL, "plain")
			call := func(b *browser, method, path string, body any, status int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != status {
					t.Fatalf("%s %s: got %d, want %d: %s", method, path, r.Status, status, r.Body)
				}
				return r.Body
			}
			var session struct {
				Session struct {
					ID string `json:"id"`
				} `json:"session"`
			}
			_ = json.Unmarshal([]byte(call(sup, "POST", "sessions", map[string]any{"csv": true, "program_id": swimming, "centre_id": W.ids["cedar"], "season": "Winter", "year": 2040, "weekday": 6, "start_date": "2040-01-06", "end_date": "2040-03-24", "start_time": "09:00", "end_time": "12:00"}, 200)), &session)
			id := session.Session.ID
			var roster struct {
				Instructors []struct {
					ID string `json:"id"`
				} `json:"instructors"`
			}
			_ = json.Unmarshal([]byte(call(sup, "PUT", "sessions/"+id+"/instructors", map[string]any{"expected_revision": 1, "roster": []map[string]any{{"display_name": "Synthetic Instructor", "position": 1}}}, 200)), &roster)
			entry := roster.Instructors[0].ID
			call(sup, "PUT", "sessions/"+id+"/instructors/"+entry+"/link", map[string]any{"account_id": W.accounts["pt1"]}, 200)
			var classes struct {
				Classes []struct {
					ID string `json:"id"`
				} `json:"classes"`
			}
			_ = json.Unmarshal([]byte(call(sup, "PUT", "sessions/"+id+"/classes", map[string]any{"expected_revision": 2, "classes": []map[string]any{{"code": "P1", "level": "Splash1", "instructor_id": entry, "start_time": "09:00", "end_time": "09:30"}}}, 200)), &classes)
			class := classes.Classes[0].ID
			call(sup, "POST", "sessions/"+id+"/shifts", map[string]any{"dates": []string{"2040-01-07"}}, 200)
			path := fmt.Sprintf("instructor/sessions/%s/classes/%s/plans/2040-01-07", id, class)
			call(instructor, "PUT", path, map[string]any{"rows": []map[string]any{{"skill": "Float", "activity": "Synthetic drill", "location": "Lane", "duration": 5}}, "expected_revision": 0}, 200)
			listing := "sessions/" + id + "/device-lesson-plans"
			got := call(sup, "GET", listing, nil, 200)
			for _, text := range []string{class, `"code":"P1"`, `"level":"Splash1"`, `"instructor":"Synthetic Instructor"`, `"activity":"Synthetic drill"`} {
				if !strings.Contains(got, text) {
					t.Fatalf("missing %q from %s", text, got)
				}
			}
			call(instructor, "GET", listing, nil, 403)
			call(outsider, "GET", listing, nil, 403)
		})
	}
}

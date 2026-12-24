package authzqa

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestC1ResultsAndCountsThroughAPI(t *testing.T) {
	persona, _ := ensureTestSupervisor(t)
	pool := ownerQuery(t, "insert into public.centre_pools (centre_id,name) values ('"+W.ids["cedar"]+"','C1 Pool') on conflict (centre_id,name) do update set active=true returning id")
	for _, stack := range stacks {
		t.Run(stack, func(t *testing.T) {
			srv := startApp(t, stack, serverOpts{})
			sup := signedIn(t, srv.URL, persona)
			instructor := signedIn(t, srv.URL, "pt1")
			other := signedIn(t, srv.URL, "plain")
			call := func(b *browser, method, path string, body any, want int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != want {
					t.Fatalf("%s %s: %d %s, want %d", method, path, r.Status, r.Body, want)
				}
				return r.Body
			}
			var session struct {
				Session struct {
					ID string `json:"id"`
				} `json:"session"`
			}
			json.Unmarshal([]byte(call(sup, "POST", "sessions", map[string]any{"csv": true, "program_id": swimming, "centre_id": W.ids["cedar"], "season": "Winter", "year": 2040, "weekday": 6, "start_date": "2040-01-06", "end_date": "2040-03-24", "start_time": "09:00", "end_time": "12:00"}, 200)), &session)
			id := session.Session.ID
			var instructors struct {
				Instructors []struct {
					ID string `json:"id"`
				} `json:"instructors"`
			}
			json.Unmarshal([]byte(call(sup, "PUT", "sessions/"+id+"/instructors", map[string]any{"expected_revision": 1, "roster": []map[string]any{{"display_name": "Synthetic C1", "position": 1}}}, 200)), &instructors)
			entry := instructors.Instructors[0].ID
			call(sup, "PUT", "sessions/"+id+"/instructors/"+entry+"/link", map[string]any{"account_id": W.accounts["pt1"]}, 200)
			var classes struct {
				Classes []struct {
					ID string `json:"id"`
				} `json:"classes"`
			}
			json.Unmarshal([]byte(call(sup, "PUT", "sessions/"+id+"/classes", map[string]any{"expected_revision": 2, "classes": []map[string]any{{"code": "C1", "level": "Swimmer 1", "pool_id": pool, "instructor_id": entry, "start_time": "09:00", "end_time": "09:30"}}}, 200)), &classes)
			class := classes.Classes[0].ID
			call(sup, "POST", "sessions/"+id+"/shifts", map[string]any{"dates": []string{"2040-01-07"}}, 200)
			var enrolled struct {
				Enrolments []struct {
					ID string `json:"enrolment_id"`
				} `json:"enrolments"`
			}
			json.Unmarshal([]byte(call(sup, "POST", "classes/"+class+"/enrolments", map[string]any{"match_keys": []string{"synthetic-c1"}}, 200)), &enrolled)
			if len(enrolled.Enrolments) != 1 {
				t.Fatal("missing enrolment")
			}
			call(sup, "PUT", "classes/"+class+"/result-roster", map[string]any{"expectedRevision": 0, "enrolmentIds": []string{enrolled.Enrolments[0].ID}}, 200)
			registry := call(instructor, "GET", "sessions/"+id+"/result-identities", nil, 200)
			hmac := ownerQuery(t, "select match_key from public.enrolment_aliases where enrolment_id='"+enrolled.Enrolments[0].ID+"'")
			if hmac == "" || strings.Contains(registry, hmac) || strings.Contains(registry, "matchKey") {
				t.Fatal("registry exposed a matching value")
			}

			if !strings.Contains(registry, enrolled.Enrolments[0].ID) || !strings.Contains(registry, class) {
				t.Fatalf("missing roster identities: %s", registry)
			}
			call(other, "GET", "sessions/"+id+"/result-identities", nil, 403)
			var registryBody struct {
				DatasetID string `json:"datasetId"`
			}
			if err := json.Unmarshal([]byte(registry), &registryBody); err != nil {
				t.Fatal(err)
			}
			op := map[string]any{"operationId": "70000000-0000-4000-8000-000000000001", "sessionId": id, "datasetId": registryBody.DatasetID, "classId": class, "enrollmentId": enrolled.Enrolments[0].ID, "recordId": "attendance:" + enrolled.Enrolments[0].ID + ":2040-01-07", "kind": "attendance", "action": "upsert", "baseRevision": 0, "lessonDate": "2040-01-07", "curriculumVersion": "templates-b50c7f987e101b7e", "payload": map[string]any{"status": "present"}}
			batch := map[string]any{"schemaVersion": 1, "operations": []any{op}}
			if receipt := call(instructor, "POST", "sessions/"+id+"/results", batch, 200); !strings.Contains(receipt, `"status":"accepted"`) {
				t.Fatal(receipt)
			}
			if receipt := call(instructor, "POST", "sessions/"+id+"/results", batch, 200); !strings.Contains(receipt, `"status":"already_accepted"`) {
				t.Fatal(receipt)
			}
			if snapshot := call(instructor, "GET", "sessions/"+id+"/results?classId="+class, nil, 200); !strings.Contains(snapshot, `"status":"present"`) {
				t.Fatal(snapshot)
			}

			call(sup, "PUT", "sessions/"+id+"/report-card-counts", map[string]any{"expectedRevision": 0, "counts": []map[string]any{{"sessionInstructorId": entry, "count": 3}}}, 200)
			counts := call(sup, "GET", "sessions/"+id+"/report-card-counts", nil, 200)
			if !strings.Contains(counts, `"count":3`) || !strings.Contains(counts, `"revision":1`) {
				t.Fatal(counts)
			}
			call(sup, "PUT", "sessions/"+id+"/report-card-counts", map[string]any{"expectedRevision": 0, "counts": []any{}}, 409)
			call(other, "GET", "sessions/"+id+"/report-card-counts", nil, 403)
			totals := call(sup, "GET", "report-cards/totals?sessionId="+id, nil, 200)
			if !strings.Contains(totals, `"number_of_report_cards":3`) {
				t.Fatal(totals)
			}
			own := call(instructor, "GET", "report-cards/totals?sessionId="+id, nil, 200)
			if !strings.Contains(own, `"number_of_report_cards":3`) {
				t.Fatal(own)
			}
			call(other, "GET", "report-cards/totals?sessionId="+id, nil, 403)
			forms := call(sup, "GET", "report-card-forms/"+swimming, nil, 200)
			if !strings.Contains(forms, `"curriculum_version":"reportcards-1235f5a7e24f"`) || !strings.Contains(forms, `"level":"Splash2A"`) {
				t.Fatal("published maps missing")
			}
			call(instructor, "PUT", "classes/"+class+"/result-roster", map[string]any{"expectedRevision": 1, "enrolmentIds": []string{}}, 403)
			call(sup, "PUT", "classes/"+class+"/result-roster", map[string]any{"expectedRevision": 0, "enrolmentIds": []string{}}, 409)

		})
	}
}

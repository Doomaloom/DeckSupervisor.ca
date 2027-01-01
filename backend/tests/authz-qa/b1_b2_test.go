package authzqa

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func TestB1RostersEnrolmentsRequestsAndHandoffs(t *testing.T) {
	supvPersona, supvDesID := ensureTestSupervisor(t)
	cedarPool := ownerQuery(t, "insert into public.centre_pools (centre_id, name) values ('"+W.ids["cedar"]+"', 'Main Pool B1') on conflict (centre_id, name) do update set active = true returning id")

	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			proga := signedIn(t, srv.URL, "proga")
			progb := signedIn(t, srv.URL, "progb")
			supv := signedIn(t, srv.URL, supvPersona)
			pt1 := signedIn(t, srv.URL, "pt1")
			plain := signedIn(t, srv.URL, "plain")

			call := func(b *browser, method, path string, body any, want int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != want {
					t.Fatalf("%s %s: status %d (%s), want %d", method, path, r.Status, r.Body, want)
				}
				return r.Body
			}

			// 1. Setup session, instructor link, and classes.
			sessResp := call(supv, "POST", "sessions", map[string]any{
				"csv":        true,
				"program_id": swimming, "centre_id": W.ids["cedar"],
				"season": "Winter", "year": 2040, "weekday": 6,
				"start_date": "2040-01-06", "end_date": "2040-03-24",
				"start_time": "09:00", "end_time": "12:00",
			}, 200)
			var created struct {
				Session struct {
					ID string `json:"id"`
				} `json:"session"`
			}
			_ = json.Unmarshal([]byte(sessResp), &created)
			sessID := created.Session.ID

			instResp := call(supv, "PUT", "sessions/"+sessID+"/instructors", map[string]any{
				"expected_revision": 1,
				"roster":            []map[string]any{{"display_name": "Sam B1", "position": 1}},
			}, 200)
			var instRes struct {
				Instructors []struct {
					ID string `json:"id"`
				} `json:"instructors"`
			}
			_ = json.Unmarshal([]byte(instResp), &instRes)
			instID := instRes.Instructors[0].ID

			call(supv, "PUT", "sessions/"+sessID+"/instructors/"+instID+"/link", map[string]any{
				"account_id": W.accounts["pt1"],
			}, 200)

			clsResp := call(supv, "PUT", "sessions/"+sessID+"/classes", map[string]any{
				"expected_revision": 2,
				"classes": []map[string]any{{
					"code": "SW-B1", "level": "Swimmer 1", "pool_id": cedarPool,
					"instructor_id": instID, "start_time": "09:00", "end_time": "09:30",
				}},
			}, 200)
			var clsRes struct {
				Classes []struct {
					ID string `json:"id"`
				} `json:"classes"`
			}
			_ = json.Unmarshal([]byte(clsResp), &clsRes)
			classID := clsRes.Classes[0].ID
			_ = supvDesID

			// 2. Match sessions returns centre_name and instructors, denies linked/plain/Camps.
			matchBody := call(supv, "GET", "sessions/match?programId="+swimming+"&centreId="+W.ids["cedar"], nil, 200)
			if !strings.Contains(matchBody, `"centre_name":"Cedar"`) || !strings.Contains(matchBody, `"Sam B1"`) {
				t.Fatalf("unexpected match response: %s", matchBody)
			}
			call(plain, "GET", "sessions/match?programId="+swimming, nil, 200) // empty list for plain

			// 3. Enrolment registration (service-role HMAC), duplicate review, instructor denied.
			call(pt1, "POST", "classes/"+classID+"/enrolments", map[string]any{"match_keys": []string{"sw-alpha"}}, 403)
			enrBody := call(supv, "POST", "classes/"+classID+"/enrolments", map[string]any{
				"match_keys": []string{"sw-alpha", "sw-alpha", "sw-beta"},
			}, 200)
			var enrRes struct {
				Enrolments []struct {
					MatchKey    string `json:"match_key"`
					EnrolmentID string `json:"enrolment_id"`
				} `json:"enrolments"`
				Review []struct {
					MatchKey string `json:"match_key"`
					Reason   string `json:"reason"`
				} `json:"review"`
			}
			_ = json.Unmarshal([]byte(enrBody), &enrRes)
			if len(enrRes.Enrolments) != 1 || enrRes.Enrolments[0].MatchKey != "sw-beta" || len(enrRes.Review) != 2 {
				t.Fatalf("unexpected enrolments result: %s", enrBody)
			}
			enrBeta := enrRes.Enrolments[0].EnrolmentID
			// Idempotent reorder returns same enrolment ID for sw-beta.
			enrBody2 := call(supv, "POST", "classes/"+classID+"/enrolments", map[string]any{
				"match_keys": []string{"sw-beta"},
			}, 200)
			if !strings.Contains(enrBody2, enrBeta) {
				t.Fatalf("reorder did not preserve enrolment id: %s", enrBody2)
			}

			// 4. Roster level edits (enrolment ID keyed, linked instructor denied, null body 400).
			call(pt1, "POST", "roster-edits/student", map[string]any{"class_id": classID, "enrolment_id": enrBeta, "level": "Swimmer 2"}, 403)
			call(supv, "POST", "roster-edits/student", map[string]any{"class_id": classID, "enrolment_id": enrBeta, "level": "Swimmer 2"}, 204)
			call(supv, "POST", "roster-edits/level", map[string]any{"class_id": classID, "level": "Swimmer 3"}, 204)
			editsBody := call(supv, "GET", "roster-edits?sessionId="+sessID, nil, 200)
			if strings.Contains(editsBody, "Swimmer 2") || !strings.Contains(editsBody, "Swimmer 3") {
				t.Fatalf("class assignment should replace previous overrides, got %s", editsBody)
			}
			call(supv, "POST", "roster-edits/student", map[string]any{"class_id": classID, "enrolment_id": enrBeta, "level": "Swimmer 2"}, 204)
			editsBody = call(supv, "GET", "roster-edits?sessionId="+sessID, nil, 200)
			if !strings.Contains(editsBody, "Swimmer 2") || !strings.Contains(editsBody, "Swimmer 3") {
				t.Fatalf("expected edits in GET /api/roster-edits, got %s", editsBody)
			}
			current := "sessions/current/" + sessID
			for _, include := range []string{"rosters", "print"} {
				path := current + "?include=" + include
				call(plain, "GET", path, nil, 404)
				response := pt1.do("GET", "/api/"+path, nil)
				if response.Status != 200 || !strings.Contains(response.Header.Get("Cache-Control"), "no-store") ||
					strings.Contains(response.Body, "account_id") || strings.Contains(response.Body, "supervisor_designation_id") {
					t.Fatalf("linked %s page was not private: %d %s", include, response.Status, response.Body)
				}
				page := decodeJSON(t, response.Body)
				if _, present := page["print"]; present || !reflect.DeepEqual(page["edits"], decodeJSON(t, editsBody)) {
					t.Fatalf("linked %s page edits or setup: %v", include, page)
				}
				if include == "rosters" && !reflect.DeepEqual(page["groups"], []any{}) {
					t.Fatalf("linked groups = %v", page["groups"])
				}
			}
			call(pt1, "DELETE", "roster-edits/class", map[string]any{"class_id": classID}, 403)
			call(supv, "DELETE", "roster-edits/class", map[string]any{"class_id": classID}, 204)
			call(supv, "POST", "roster-edits/class", map[string]any{"class_id": classID}, 404) // retired POST

			// 5. Custom rosters + FD-35 /resolve guard + 409 stale conflict.
			groupID := "00000000-0000-4000-8000-00000000b101"
			call(supv, "POST", "custom-rosters", map[string]any{
				"id": groupID, "session_id": sessID, "label": "Group A",
				"class_ids": []string{classID}, "enrolment_ids": []string{enrBeta}, "expected_revision": 0,
			}, 200)
			call(supv, "POST", "custom-rosters", map[string]any{
				"id": groupID, "session_id": sessID, "label": "Stale",
				"class_ids": []string{classID}, "enrolment_ids": []string{enrBeta}, "expected_revision": 99,
			}, 409)
			wantRoster := decodeJSON(t, call(supv, "GET", current, nil, 200))
			wantRoster["edits"] = decodeJSON(t, call(supv, "GET", "roster-edits?sessionId="+sessID, nil, 200))
			wantRoster["groups"] = decodeJSON(t, call(supv, "GET", "sessions/"+sessID+"/custom-rosters", nil, 200))["groups"]
			if got := decodeJSON(t, call(supv, "GET", current+"?include=rosters", nil, 200)); !reflect.DeepEqual(got, wantRoster) {
				t.Fatalf("roster page = %v, standalone reads = %v", got, wantRoster)
			}
			call(supv, "DELETE", "custom-rosters/resolve", nil, 404)
			call(supv, "POST", "custom-rosters/resolve", nil, 404)
			call(supv, "DELETE", "custom-rosters/"+groupID+"?expected_revision=1", nil, 204)

			// 6. Print updates sync and resolve.
			emptyH := sha256Hex("")
			h1 := sha256Hex("v1")
			h2 := sha256Hex("v2")
			call(supv, "POST", "sessions/"+sessID+"/roster-hashes", map[string]any{
				"classes":    []map[string]any{{"class_id": classID, "hash_version": 1, "roster_hash": h1, "class_details": map[string]any{"code": "SW-B1"}}},
				"empty_hash": emptyH,
			}, 204)
			call(supv, "POST", "sessions/"+sessID+"/roster-hashes", map[string]any{
				"classes":    []map[string]any{{"class_id": classID, "hash_version": 1, "roster_hash": h2, "class_details": map[string]any{"code": "SW-B1"}}},
				"empty_hash": emptyH,
			}, 204)
			updBody := call(supv, "GET", "sessions/"+sessID+"/print-updates", nil, 200)
			var upds struct {
				Updates []struct {
					ClassID  string `json:"class_id"`
					Revision string `json:"revision"`
				} `json:"updates"`
			}
			_ = json.Unmarshal([]byte(updBody), &upds)
			if len(upds.Updates) != 1 || upds.Updates[0].ClassID != classID {
				t.Fatalf("expected 1 print update, got %s", updBody)
			}
			call(supv, "PUT", "schematics/"+sessID, map[string]any{
				"expected_revision": 0, "data": map[string]any{"version": 1, "cover": true},
			}, 200)
			call(supv, "PATCH", "sessions/"+sessID+"/setup", map[string]any{"dayOneStatus": "printed"}, 200)
			wantPrint := decodeJSON(t, call(supv, "GET", current, nil, 200))
			wantPrint["edits"] = decodeJSON(t, call(supv, "GET", "roster-edits?sessionId="+sessID, nil, 200))
			wantPrint["print"] = map[string]any{
				"progress":        decodeJSON(t, call(supv, "GET", "sessions/"+sessID+"/setup", nil, 200)),
				"record":          decodeJSON(t, call(supv, "GET", "schematics/"+sessID, nil, 200)),
				"pending_updates": float64(len(upds.Updates)),
			}
			if got := decodeJSON(t, call(supv, "GET", current+"?include=print", nil, 200)); !reflect.DeepEqual(got, wantPrint) {
				t.Fatalf("print page = %v, standalone reads = %v", got, wantPrint)
			}
			call(supv, "POST", "sessions/"+sessID+"/print-updates/resolve", map[string]any{
				"updates": []map[string]any{{"class_id": classID, "revision": upds.Updates[0].Revision}},
			}, 204)

			// Session batches use caller visibility plus per-class service checks.
			batchPath := "sessions/" + sessID + "/enrolments"
			k := sha256Hex("synthetic-key")
			input := map[string]any{"classes": []map[string]any{{"class_id": classID, "match_keys": []string{h1, k, h1}}}}
			call(supv, "POST", batchPath, input, 400)
			input["expected_revision"] = 2
			call(supv, "POST", batchPath, input, 409)
			input["expected_revision"] = 3
			call(pt1, "POST", batchPath, input, 403)
			call(plain, "POST", batchPath+"/match", input, 403)
			call(supv, "POST", batchPath, map[string]any{"expected_revision": 3, "classes": []map[string]any{{"class_id": classID, "match_keys": []string{"raw value"}}}}, 400)
			call(supv, "POST", batchPath, map[string]any{"expected_revision": 3, "classes": []map[string]any{{"class_id": classID, "name": "unexpected", "match_keys": []string{k}}}}, 400)
			resolved := call(supv, "POST", batchPath, input, 200)
			var batch struct {
				Classes []struct {
					EnrolmentIDs []*string `json:"enrolment_ids"`
					Revision     int       `json:"revision"`
				} `json:"classes"`
			}
			if json.Unmarshal([]byte(resolved), &batch) != nil || len(batch.Classes) != 1 || batch.Classes[0].Revision != 0 || strings.Contains(resolved, k) {
				t.Fatalf("unexpected batch %s", resolved)
			}
			ids := batch.Classes[0].EnrolmentIDs
			if len(ids) != 3 || ids[0] != nil || ids[1] == nil || ids[2] != nil {
				t.Fatalf("duplicate review: %s", resolved)
			}
			if strings.Contains(call(pt1, "POST", batchPath+"/match", input, 200), *ids[1]) {
				t.Fatal("unconfirmed registration visible")
			}
			save := map[string]any{"expected_revision": 3,
				"rosters":    []map[string]any{{"class_id": classID, "expected_revision": 0, "enrolment_ids": []string{*ids[1]}}},
				"baselines":  []map[string]any{{"class_id": classID, "hash_version": 1, "roster_hash": h1}},
				"empty_hash": emptyH}
			savePath := "sessions/" + sessID + "/result-rosters"
			call(pt1, "PUT", savePath, save, 403)
			saved := decodeJSON(t, call(supv, "PUT", savePath, save, 200))
			if saved["revisions"].(map[string]any)[classID] == nil {
				t.Fatal("missing print revision")
			}
			call(supv, "PUT", savePath, save, 409)
			if !strings.Contains(call(pt1, "POST", batchPath+"/match", input, 200), *ids[1]) {
				t.Fatal("missing confirmed registration")
			}

			// A shared CSV can repair lessons and replace confirmed bookings in
			// the same HTTP request. No failed preflight may start the repair.
			newKey := sha256Hex("new booking")
			next := map[string]any{
				"classes":           []map[string]any{{"class_id": classID, "match_keys": []string{h1, k, h1, newKey}}},
				"expected_revision": 3,
			}
			details := map[string]any{"code": "SW-B1", "level": "Swimmer 1", "start_time": "09:00", "end_time": "09:30",
				"registered": 1, "waitlist": 3}
			commit := map[string]any{
				"booked_indices": [][]int{{0}}, "repair_lessons": true, "empty_hash": emptyH,
				"baselines": []map[string]any{{"class_id": classID, "hash_version": 1,
					"roster_hash": sha256Hex("replacement"), "class_details": details}},
			}
			next["commit"] = commit
			call(supv, "POST", batchPath, next, 400) // ambiguous booking
			commit["booked_indices"] = [][]int{{3}}
			call(pt1, "POST", batchPath+"/match", next, 400)
			call(pt1, "POST", batchPath, next, 403)
			call(plain, "POST", batchPath, next, 403)
			next["expected_revision"] = 2
			call(supv, "POST", batchPath, next, 409)
			next["expected_revision"] = 3
			details["code"] = "OTHER"
			call(supv, "POST", batchPath, next, 400)
			details["code"] = "SW-B1"
			meetings := "select count(*) from public.meetings where class_id='" + classID + "'"
			if ownerQuery(t, meetings) != "0" {
				t.Fatal("refused request scheduled lessons")
			}
			reply := call(supv, "POST", batchPath+"?include=setup", next, 200)
			setup := decodeJSON(t, reply)["setup"]
			if setup == nil || !reflect.DeepEqual(setup, decodeJSON(t, call(supv, "GET", "sessions/"+sessID+"/setup?include=session", nil, 200))) {
				t.Fatal("missing or inconsistent setup after a successful CSV replacement")
			}
			if json.Unmarshal([]byte(reply), &batch) != nil || len(batch.Classes) != 1 || batch.Classes[0].Revision != 1 ||
				len(batch.Classes[0].EnrolmentIDs) != 4 || batch.Classes[0].EnrolmentIDs[3] == nil || strings.Contains(reply, newKey) {
				t.Fatalf("unexpected commit response %s", reply)
			}
			newID := *batch.Classes[0].EnrolmentIDs[3]
			revision := decodeJSON(t, reply)["revisions"].(map[string]any)[classID]
			if revision == nil || !strings.Contains(call(supv, "GET", "sessions/"+sessID+"/print-updates", nil, 200), revision.(string)) ||
				ownerQuery(t, meetings) == "0" {
				t.Fatal("missing print revision or repaired lessons")
			}
			delete(next, "commit")
			matched := call(pt1, "POST", batchPath+"/match", next, 200)
			if !strings.Contains(matched, newID) || strings.Contains(matched, *ids[1]) || strings.Contains(matched, "revisions") {
				t.Fatalf("instructor match must contain only the new confirmed booking: %s", matched)
			}

			// 7. Scoped request_assignments (proga OK, progb/plain 403).
			call(plain, "POST", "request-assignments", map[string]any{
				"program_id": swimming, "centre_id": W.ids["cedar"], "event_id": "EV1", "term": "Winter", "instructor_label": "Sam",
			}, 403)
			call(progb, "POST", "request-assignments", map[string]any{
				"program_id": swimming, "centre_id": W.ids["cedar"], "event_id": "EV1", "term": "Winter", "instructor_label": "Sam",
			}, 403)
			raBody := call(proga, "POST", "request-assignments", map[string]any{
				"program_id": swimming, "centre_id": W.ids["cedar"], "event_id": "EV1", "term": "Winter", "instructor_label": "Sam",
			}, 201)
			var raRes struct {
				Assignment struct {
					ID        string `json:"id"`
					UpdatedAt string `json:"updated_at"`
				} `json:"assignment"`
			}
			_ = json.Unmarshal([]byte(raBody), &raRes)
			assignmentPath := "request-assignments/" + raRes.Assignment.ID
			version := map[string]any{"expected_updated_at": raRes.Assignment.UpdatedAt}
			call(progb, "DELETE", assignmentPath, version, 403)
			edit := map[string]any{"instructor_label": "Sam Two", "expected_updated_at": raRes.Assignment.UpdatedAt}
			updated := call(proga, "PATCH", assignmentPath, edit, 200)
			call(proga, "PATCH", assignmentPath, edit, 403)
			call(proga, "DELETE", assignmentPath, version, 403)
			_ = json.Unmarshal([]byte(updated), &raRes)
			call(proga, "DELETE", assignmentPath, map[string]any{"expected_updated_at": raRes.Assignment.UpdatedAt}, 204)

			// 8. Workspace keys & explicit 15-min handoffs (bytea \x <-> base64 roundtrip).
			wkBody := call(supv, "POST", "workspace-keys", map[string]any{
				"kind": "roster", "session_id": sessID,
			}, 200)
			var wk struct {
				Key string `json:"key"`
			}
			_ = json.Unmarshal([]byte(wkBody), &wk)
			rawWK, err := base64.StdEncoding.DecodeString(wk.Key)
			if err != nil || len(rawWK) != 32 {
				t.Fatalf("bad workspace key base64 %q: %v", wk.Key, err)
			}
			relBody := call(supv, "POST", "workspace-keys/"+sessID+"/release", map[string]any{"kind": "roster"}, 200)
			if !strings.Contains(relBody, wk.Key) {
				t.Fatalf("released key mismatch: %s vs %s", relBody, wk.Key)
			}
			keyPath := "workspace-keys/rosters"
			issue := map[string]any{"account_id": W.accounts[supvPersona], "work_ids": []string{classID}, "session_id": sessID}
			call(pt1, "POST", keyPath, issue, 403)
			classKeys := supv.do("POST", "/api/"+keyPath, issue)
			if classKeys.Status != 200 || classKeys.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("batch key response status %d or caching policy", classKeys.Status)
			}
			var keyResponse struct {
				Keys []struct {
					WorkID string `json:"work_id"`
					Key    *struct {
						Key string `json:"key"`
					} `json:"key"`
				} `json:"keys"`
			}
			if json.Unmarshal([]byte(classKeys.Body), &keyResponse) != nil || len(keyResponse.Keys) != 1 || keyResponse.Keys[0].Key == nil ||
				keyResponse.Keys[0].WorkID != classID || len(keyResponse.Keys[0].Key.Key) != 44 {
				t.Fatal("invalid class key response")
			}
			classKey := keyResponse.Keys[0].Key.Key
			restore := map[string]any{"account_id": W.accounts[supvPersona], "work_ids": []string{classID, sessID, W.accounts["plain"]}}
			released := call(supv, "POST", keyPath, restore, 200)
			if json.Unmarshal([]byte(released), &keyResponse) != nil || len(keyResponse.Keys) != 3 ||
				keyResponse.Keys[0].Key == nil || keyResponse.Keys[0].Key.Key != classKey ||
				keyResponse.Keys[1].Key == nil || keyResponse.Keys[1].Key.Key != wk.Key || keyResponse.Keys[2].Key != nil {
				t.Fatal("batch release must preserve input order and deny missing work")
			}
			call(supv, "POST", "workspace-keys/revoke", map[string]any{"reason": "sign_out", "kind": "roster"}, 200)
			call(supv, "POST", "workspace-keys/"+sessID+"/release", map[string]any{"kind": "roster"}, 403)
			if strings.Count(call(supv, "POST", keyPath, restore, 200), `"key":null`) != 3 {
				t.Fatal("revoked work returned batch key")
			}

			// Handoff supv -> linked instructor pt1 (same class).
			call(plain, "POST", "handoffs", map[string]any{
				"session_id": sessID, "class_ids": []string{classID}, "recipient_account_id": W.accounts["pt1"],
			}, 403)
			hoBody := call(supv, "POST", "handoffs", map[string]any{
				"session_id": sessID, "class_ids": []string{classID}, "recipient_account_id": W.accounts["pt1"], "field_scope": "roster_names",
			}, 201)
			var ho struct {
				HandoffID  string `json:"handoff_id"`
				Ref        string `json:"ref"`
				ContentKey string `json:"content_key"`
			}
			_ = json.Unmarshal([]byte(hoBody), &ho)
			ctB64 := base64.StdEncoding.EncodeToString([]byte("encrypted-b1-payload"))
			call(supv, "PUT", "handoffs/"+ho.HandoffID+"/content", map[string]any{"ciphertext": ctB64}, 204)
			call(plain, "POST", "handoffs/claim", map[string]any{"ref": ho.Ref}, 403)
			claimBody := call(pt1, "POST", "handoffs/claim", map[string]any{"ref": ho.Ref}, 200)
			if !strings.Contains(claimBody, ho.ContentKey) {
				t.Fatalf("claimed key mismatch: %s", claimBody)
			}
			readBody := call(pt1, "GET", "handoffs/"+ho.HandoffID+"/content", nil, 200)
			if !strings.Contains(readBody, ctB64) {
				t.Fatalf("read ciphertext mismatch: %s", readBody)
			}
			// Second claim / second content read refused!
			call(pt1, "POST", "handoffs/claim", map[string]any{"ref": ho.Ref}, 403)
			call(pt1, "GET", "handoffs/"+ho.HandoffID+"/content", nil, 403)

			// Retired route /api/analyzeCSV returns 404.
			call(supv, "POST", "analyzeCSV", map[string]any{}, 404)
		})
	}
}

func TestB2SchematicsMakerAndPlannerV2(t *testing.T) {
	supvPersona, supvDesID := ensureTestSupervisor(t)
	cedarPool := ownerQuery(t, "insert into public.centre_pools (centre_id, name) values ('"+W.ids["cedar"]+"', 'Main Pool B2') on conflict (centre_id, name) do update set active = true returning id")

	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			supv := signedIn(t, srv.URL, supvPersona)
			pt1 := signedIn(t, srv.URL, "pt1")
			plain := signedIn(t, srv.URL, "plain")

			call := func(b *browser, method, path string, body any, want int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != want {
					t.Fatalf("%s %s: status %d (%s), want %d", method, path, r.Status, r.Body, want)
				}
				return r.Body
			}

			sessResp := call(supv, "POST", "sessions", map[string]any{
				"csv":        true,
				"program_id": swimming, "centre_id": W.ids["cedar"],
				"season": "Winter", "year": 2040, "weekday": 6,
				"start_date": "2040-01-06", "end_date": "2040-03-24",
				"start_time": "10:00", "end_time": "12:00",
			}, 200)
			var created struct {
				Session struct {
					ID string `json:"id"`
				} `json:"session"`
			}
			_ = json.Unmarshal([]byte(sessResp), &created)
			sessID := created.Session.ID

			instResp := call(supv, "PUT", "sessions/"+sessID+"/instructors", map[string]any{
				"expected_revision": 1,
				"roster":            []map[string]any{{"display_name": "Sam B2", "position": 1}},
			}, 200)
			var instRes struct {
				Instructors []struct {
					ID string `json:"id"`
				} `json:"instructors"`
			}
			_ = json.Unmarshal([]byte(instResp), &instRes)
			instID := instRes.Instructors[0].ID

			call(supv, "PUT", "sessions/"+sessID+"/instructors/"+instID+"/link", map[string]any{
				"account_id": W.accounts["pt1"],
			}, 200)

			clsResp := call(supv, "PUT", "sessions/"+sessID+"/classes", map[string]any{
				"expected_revision": 2,
				"classes": []map[string]any{{
					"code": "SW-B2", "level": "Swimmer 2", "pool_id": cedarPool,
					"instructor_id": instID, "start_time": "10:00", "end_time": "10:30",
				}},
			}, 200)
			var clsRes struct {
				Classes []struct {
					ID string `json:"id"`
				} `json:"classes"`
			}
			_ = json.Unmarshal([]byte(clsResp), &clsRes)
			classID := clsRes.Classes[0].ID
			_ = supvDesID

			// 1. Schematics: ID-only allow-list, stale 409, linked instructor read-only (GET 200, PUT 403).
			badLayout := map[string]any{
				"version": 1,
				"notes":   "Alice Swimmer",
			}
			call(supv, "PUT", "schematics/"+sessID, map[string]any{"data": badLayout, "expected_revision": 0}, 400)

			validLayout := map[string]any{
				"version": 1,
				"cover":   false,
				"assignments": []map[string]any{{
					"instructorId": instID,
					"classIds":     []string{classID},
					"lane":         1,
					"order":        0,
				}},
				"spaces": []map[string]any{},
			}
			call(supv, "PUT", "schematics/"+sessID, map[string]any{"data": validLayout, "expected_revision": 0}, 200)
			call(supv, "PUT", "schematics/"+sessID, map[string]any{"data": validLayout, "expected_revision": 0}, 409)
			call(pt1, "PUT", "schematics/"+sessID, map[string]any{"data": validLayout, "expected_revision": 1}, 403)
			ptRead := call(pt1, "GET", "schematics/"+sessID, nil, 200)
			if !strings.Contains(ptRead, instID) {
				t.Fatalf("linked instructor missing schematic: %s", ptRead)
			}
			call(plain, "GET", "schematics/"+sessID, nil, 404)

			// 2. Schematic Maker: auth + capability check + valid JSON output.
			call(plain, "POST", "schematic-maker", map[string]any{
				"classes": []map[string]any{{
					"code": "SW-B2", "label": "Swimmer 2", "location": "Cedar", "start": "10:00", "end": "10:30", "capacity": 8, "registered": 6,
				}},
			}, 403)
			call(supv, "POST", "schematic-maker", map[string]any{
				"classes": []map[string]any{{
					"code": "SW-B2", "label": "Swimmer 2", "location": "Cedar", "start": "10:00", "end": "10:30", "capacity": 8, "registered": 6,
				}},
			}, 200)

			// 3. Planner Shares v2: opaque IDs, allowedAccountIds, version 409, padded ID 400, call-record 403 for plain.
			shareBody := call(supv, "POST", "planner-shares", map[string]any{
				"displayName":         "Supervisor",
				"allowedAccountIds":   []string{W.accounts["pt1"]},
				"locationOverrides":   map[string]string{"Cedar": "Cedar Pool"},
				"callbackPhoneNumber": "555-0199",
				"ccEmail":             "lead@example.test",
				"dataset": map[string]any{
					"participants": []map[string]any{{
						"id": "sw_opaque_001", "name": "Synthetic Swimmer", "phone": "", "email": "",
					}},
					"classes": []map[string]any{{"classKey": "c1", "lane": 0}},
				},
			}, 201)
			var sh struct {
				Code              string `json:"code"`
				ParticipantID     string `json:"participantId"`
				HostParticipantID string `json:"hostParticipantId"`
				ShareURL          string `json:"shareUrl"`
			}
			_ = json.Unmarshal([]byte(shareBody), &sh)
			if !strings.HasPrefix(sh.ShareURL, allowedOrigin) || sh.HostParticipantID != sh.ParticipantID {
				t.Fatalf("unexpected share create: %s", shareBody)
			}
			call(plain, "POST", "planner-shares/"+sh.Code+"/join", map[string]any{"displayName": "Uninvited"}, 403)
			call(pt1, "POST", "planner-shares/"+sh.Code+"/join", map[string]any{"displayName": "Pt1"}, 403)

			call(supv, "POST", "planner-shares/"+sh.Code+"/class-lanes", map[string]any{
				"participantId": " " + sh.ParticipantID + " ", "version": 1, "classKey": "c1", "lane": 2,
			}, 400)
			call(supv, "POST", "planner-shares/"+sh.Code+"/class-lanes", map[string]any{
				"participantId": sh.ParticipantID, "version": 99, "classKey": "c1", "lane": 2,
			}, 409)

			call(supv, "POST", "planner-shares/"+sh.Code+"/class-lanes", map[string]any{
				"participantId": sh.ParticipantID, "version": 1, "classKey": "c1", "lane": 2,
			}, 200)
			call(supv, "POST", "session-planner/analyze", map[string]any{}, 404)
		})
	}
}

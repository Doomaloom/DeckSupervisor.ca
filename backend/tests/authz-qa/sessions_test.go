package authzqa

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func ensureSupervisorFor(t *testing.T, staffRef string) string {
	t.Helper()
	out, err := W.sh("psql", "-X", "-h", W.sock, "-p", pgPort, "-U", "postgres", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-qAt", "-c",
		fmt.Sprintf(`begin; set local role authenticated; select set_config('request.jwt.claims','{"role":"authenticated","sub":"%s"}',true); select public.designate_supervisor('%s','%s','%s',true); commit;`,
			W.accounts["proga"], W.ids[staffRef], swimming, W.ids["proga_scope"]))
	if err != nil {
		t.Fatalf("designate test supervisor %s: %v %s", staffRef, err, out)
	}
	desID := ownerQuery(t, "select r.id from public.staff_roles r where r.staff_id='"+W.ids[staffRef]+"' and r.role_code='supervisor' and r.revoked_at is null limit 1")
	if desID == "" {
		t.Fatal("missing active designation for " + staffRef)
	}
	return desID
}

func ensureTestSupervisor(t *testing.T) (persona, designationID string) {
	t.Helper()
	// Designate S-005 (pt2) as a Swimming supervisor via proga so this suite is
	// independent of any other test's mutations to supv_designation.
	return "pt2", ensureSupervisorFor(t, "S-005")
}

func TestSessionsLifecycleAndAccessModes(t *testing.T) {
	supvPersona, supvDesID := ensureTestSupervisor(t)
	cedarPool := ownerQuery(t, "insert into public.centre_pools (centre_id, name) values ('"+W.ids["cedar"]+"', 'Main Pool') on conflict (centre_id, name) do update set active = true returning id")
	maplePool := ownerQuery(t, "insert into public.centre_pools (centre_id, name) values ('"+W.ids["maple"]+"', 'Maple Pool') on conflict (centre_id, name) do update set active = true returning id")

	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			proga := signedIn(t, srv.URL, "proga")
			progb := signedIn(t, srv.URL, "progb")
			supv := signedIn(t, srv.URL, supvPersona)
			plain := signedIn(t, srv.URL, "plain")
			admin := signedIn(t, srv.URL, "admin")

			call := func(b *browser, method, path string, body any, want int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != want {
					t.Fatalf("%s %s: %d %s, want %d", method, path, r.Status, r.Body, want)
				}
				return r.Body
			}

			// Null body and unknown fields are rejected with 400.
			call(proga, "POST", "sessions", "null", 400)
			call(proga, "POST", "sessions", map[string]any{
				"program_id":                swimming,
				"centre_id":                 W.ids["cedar"],
				"start_date":                "2040-04-01",
				"end_date":                  "2040-06-30",
				"weekday":                   6,
				"start_time":                "09:00",
				"end_time":                  "12:00",
				"supervisor_designation_id": supvDesID,
			}, 400)

			// Manual Swimming creation is unavailable to every role.
			cedarBody := map[string]any{
				"program_id": swimming,
				"centre_id":  W.ids["cedar"],
				"season":     "Spring",
				"year":       2040,
				"start_date": "2040-04-01",
				"end_date":   "2040-06-30",
				"weekday":    6,
				"start_time": "09:00",
				"end_time":   "12:00",
			}
			call(plain, "POST", "sessions", cedarBody, 403)
			call(progb, "POST", "sessions", cedarBody, 403)
			call(admin, "POST", "sessions", cedarBody, 403)
			call(supv, "POST", "sessions", cedarBody, 403)
			call(proga, "POST", "sessions", cedarBody, 403)

			// Supervisor and scoped programmer import sessions without a Team.
			cedarBody["csv"] = true
			supvRaw := call(supv, "POST", "sessions", cedarBody, 200)
			supvSess := decodeJSON(t, supvRaw)["session"].(map[string]any)
			supvSID := supvSess["id"].(string)

			progRaw := call(proga, "POST", "sessions", cedarBody, 200)
			progSess := decodeJSON(t, progRaw)["session"].(map[string]any)
			progSID := progSess["id"].(string)

			// SessionsMine returns computed access modes and active centres.
			supvMine := decodeJSON(t, call(supv, "GET", "sessions/mine", nil, 200))
			if centres := supvMine["centres"].([]any); len(centres) < 2 {
				t.Fatalf("supervisor centres = %v", centres)
			}
			foundSupv := false
			for _, item := range supvMine["sessions"].([]any) {
				m := item.(map[string]any)
				if m["id"] == supvSID {
					foundSupv = true
					if m["access"] != "responsible" {
						t.Fatalf("supv access = %v", m["access"])
					}
				}
			}
			if !foundSupv {
				t.Fatalf("supv session %s missing from mine", supvSID)
			}

			progaMine := decodeJSON(t, call(proga, "GET", "sessions/mine", nil, 200))
			if centres := progaMine["centres"].([]any); len(centres) != 1 || centres[0].(map[string]any)["id"] != W.ids["cedar"] {
				t.Fatalf("proga centres = %v", centres)
			}

			plainMine := decodeJSON(t, call(plain, "GET", "sessions/mine", nil, 200))
			if len(plainMine["centres"].([]any)) != 0 {
				t.Fatalf("plain centres should be empty: %v", plainMine["centres"])
			}

			// CurrentSession returns 404 (never mode: none) for unauthorized callers.
			call(plain, "GET", "sessions/current/"+supvSID, nil, 404)
			call(progb, "GET", "sessions/current/"+supvSID, nil, 404)
			call(proga, "GET", "sessions/current/not-a-uuid", nil, 400)
			setupPath := "sessions/" + supvSID + "/setup?include=session"
			call(plain, "GET", setupPath, nil, 404)
			setup := decodeJSON(t, call(supv, "GET", setupPath, nil, 200))
			if setup["record"] != nil || setup["progress"].(map[string]any)["dayOneStatus"] != "pending" ||
				setup["detail"].(map[string]any)["session"].(map[string]any)["id"] != supvSID {
				t.Fatalf("setup = %v", setup)
			}

			// Partial PATCH preserves unset fields and stale expected_revision gets 409.
			call(supv, "PATCH", "sessions/"+supvSID, "null", 400)
			call(plain, "PATCH", "sessions/"+supvSID, map[string]any{"season": "Summer", "expected_revision": 1}, 403)
			patched := decodeJSON(t, call(supv, "PATCH", "sessions/"+supvSID, map[string]any{"season": "Summer", "expected_revision": 1}, 200))["session"].(map[string]any)
			if patched["season"] != "Summer" || patched["start_date"] != "2040-04-01" || patched["revision"].(float64) != 2 {
				t.Fatalf("patched = %v", patched)
			}
			call(supv, "PATCH", "sessions/"+supvSID, map[string]any{"season": "Fall", "expected_revision": 1}, 409)

			// Team membership alone returns [] on /api/teams/{id}/sessions and ignores select param.
			teamRaw := call(proga, "POST", "teams", map[string]any{
				"name":       "Aquatics Crew",
				"program_id": swimming,
				"centre_ids": []string{W.ids["cedar"]},
			}, 200)
			teamID := decodeJSON(t, teamRaw)["team"].(map[string]any)["id"].(string)
			invRaw := call(proga, "POST", "teams/"+teamID+"/invites", map[string]string{"invitee_id": W.accounts["plain"]}, 200)
			invID := decodeJSON(t, invRaw)["invite"].(map[string]any)["id"].(string)
			call(plain, "POST", "team-invites/"+invID+"/accept", nil, 204)

			call(proga, "PATCH", "sessions/"+progSID, map[string]any{"team_id": teamID, "expected_revision": 1}, 200)
			teamSessOwner := call(proga, "GET", "teams/"+teamID+"/sessions?select=created_by_account_id", nil, 200)
			if !strings.Contains(teamSessOwner, progSID) || strings.Contains(teamSessOwner, "created_by_account_id") {
				t.Fatalf("owner team sessions: %s", teamSessOwner)
			}
			if raw := call(plain, "GET", "teams/"+teamID+"/sessions", nil, 200); raw != `{"sessions":[]}`+"\n" {
				t.Fatalf("team member should see []: %s", raw)
			}
			call(plain, "GET", "sessions/current/"+progSID, nil, 404)

			// Roster replace, lookup?purpose=session_link, direct link without Team/staff, declined invite.
			rosterRes := decodeJSON(t, call(supv, "PUT", "sessions/"+supvSID+"/instructors", map[string]any{
				"expected_revision": 2,
				"roster": []map[string]any{
					{"display_name": "Instructor Alpha", "position": 0},
					{"display_name": "Instructor Beta", "position": 1},
				},
			}, 200))
			instList := rosterRes["instructors"].([]any)
			if len(instList) != 2 {
				t.Fatalf("roster = %v", instList)
			}
			instAlphaID := instList[0].(map[string]any)["id"].(string)
			revAfterRoster := int(rosterRes["revision"].(float64))

			// lookup?purpose=session_link works for manager even when target has no staff record and no Team.
			lookupRaw := call(supv, "GET", "accounts/lookup?purpose=session_link&context="+supvSID+"&email="+email("plain"), nil, 200)
			if !strings.Contains(lookupRaw, W.accounts["plain"]) {
				t.Fatalf("lookup failed: %s", lookupRaw)
			}
			call(plain, "GET", "accounts/lookup?purpose=session_link&context="+supvSID+"&email="+email(supvPersona), nil, 403)
			call(progb, "GET", "accounts/lookup?purpose=session_link&context="+supvSID+"&email="+email("plain"), nil, 403)

			// Direct link works with no Team and no staff record on target.
			call(supv, "PUT", "sessions/"+supvSID+"/instructors/"+instAlphaID+"/link", "null", 400)
			linkedRaw := call(supv, "PUT", "sessions/"+supvSID+"/instructors/"+instAlphaID+"/link", map[string]any{"account_id": W.accounts["plain"]}, 200)
			if !strings.Contains(linkedRaw, W.accounts["plain"]) {
				t.Fatalf("link result: %s", linkedRaw)
			}

			// Updating roster preserves existing account_id link.
			call(supv, "PUT", "sessions/"+supvSID+"/instructors", map[string]any{
				"expected_revision": revAfterRoster,
				"roster": []map[string]any{
					{"id": instAlphaID, "display_name": "Instructor Alpha Renamed", "position": 0},
				},
			}, 200)
			mgrInsts := call(supv, "GET", "sessions/"+supvSID+"/instructors", nil, 200)
			if !strings.Contains(mgrInsts, W.accounts["plain"]) || !strings.Contains(mgrInsts, "Instructor Alpha Renamed") {
				t.Fatalf("link lost on roster update: %s", mgrInsts)
			}

			call(supv, "PUT", "sessions/"+supvSID+"/instructors", map[string]any{
				"expected_revision": revAfterRoster, "roster": []any{},
			}, 409)
			call(supv, "PUT", "sessions/"+supvSID+"/classes", map[string]any{"classes": []any{}}, 400)
			// Classes: wrong-centre pool rejected, valid centre pool accepted.
			call(supv, "PUT", "sessions/"+supvSID+"/classes", map[string]any{
				"expected_revision": revAfterRoster + 1,
				"classes": []map[string]any{{
					"code":          "C1",
					"level":         "Swimmer 1",
					"pool_id":       maplePool,
					"instructor_id": instAlphaID,
					"start_time":    "09:30",
					"end_time":      "10:00",
				}},
			}, 409)
			call(supv, "PUT", "sessions/"+supvSID+"/classes", map[string]any{
				"expected_revision": revAfterRoster + 1,
				"classes": []map[string]any{{
					"code":          "C1",
					"level":         "Swimmer 1",
					"pool_id":       cedarPool,
					"instructor_id": instAlphaID,
					"start_time":    "09:30",
					"end_time":      "10:00",
				}},
			}, 200)

			call(supv, "PUT", "sessions/"+supvSID+"/classes", map[string]any{
				"expected_revision": revAfterRoster + 1, "classes": []any{},
			}, 409)

			// Linked instructor sees session (mode: linked) & own instructor row WITHOUT account_id.
			plainCurrRaw := call(plain, "GET", "sessions/current/"+supvSID, nil, 200)
			if strings.Contains(plainCurrRaw, W.accounts["plain"]) || strings.Contains(plainCurrRaw, "supervisor_designation_id") {
				t.Fatalf("linked current leaked private id: %s", plainCurrRaw)
			}
			linkedSetup := call(plain, "GET", setupPath, nil, 200)
			linkedData := decodeJSON(t, linkedSetup)
			if linkedData["progress"] != nil || linkedData["record"] != nil ||
				strings.Contains(linkedSetup, "account_id") || strings.Contains(linkedSetup, "supervisor_designation_id") {
				t.Fatalf("linked setup exposed management data: %s", linkedSetup)
			}
			plainCurr := decodeJSON(t, plainCurrRaw)
			if plainCurr["access"].(map[string]any)["mode"] != "linked" || len(plainCurr["pools"].([]any)) == 0 {
				t.Fatalf("plain current = %v", plainCurr)
			}
			plainInsts := call(plain, "GET", "sessions/"+supvSID+"/instructors", nil, 200)
			if strings.Contains(plainInsts, "account_id") {
				t.Fatalf("non-manager instructors leaked account_id: %s", plainInsts)
			}
			if cls := call(plain, "GET", "instructor/sessions/"+supvSID+"/classes", nil, 200); !strings.Contains(cls, "C1") {
				t.Fatalf("linked instructor classes: %s", cls)
			}

			// Declining a Team invite keeps the direct link working.
			inv2Raw := call(proga, "POST", "teams/"+teamID+"/invites", map[string]string{"invitee_id": W.accounts["pt1"]}, 200)
			inv2ID := decodeJSON(t, inv2Raw)["invite"].(map[string]any)["id"].(string)
			pt1 := signedIn(t, srv.URL, "pt1")
			call(pt1, "POST", "team-invites/"+inv2ID+"/decline", nil, 204)
			roster2 := decodeJSON(t, call(proga, "PUT", "sessions/"+progSID+"/instructors", map[string]any{
				"expected_revision": 2,
				"roster":            []map[string]any{{"display_name": "PT One", "position": 0}},
			}, 200))
			pt1InstID := roster2["instructors"].([]any)[0].(map[string]any)["id"].(string)
			call(proga, "PUT", "sessions/"+progSID+"/instructors/"+pt1InstID+"/link", map[string]any{"account_id": W.accounts["pt1"]}, 200)
			call(proga, "PUT", "sessions/"+progSID+"/classes", map[string]any{
				"expected_revision": roster2["revision"],
				"classes": []map[string]any{{
					"code":          "P1",
					"level":         "Swimmer 2",
					"instructor_id": pt1InstID,
					"start_time":    "10:00",
					"end_time":      "10:30",
				}},
			}, 200)
			if cls := call(pt1, "GET", "instructor/sessions/"+progSID+"/classes", nil, 200); !strings.Contains(cls, "P1") {
				t.Fatalf("declined team invite broke direct link: %s", cls)
			}

			// Unlinking ends class and session access immediately.
			call(supv, "PUT", "sessions/"+supvSID+"/instructors/"+instAlphaID+"/link", map[string]any{"account_id": nil}, 200)
			if cls := call(plain, "GET", "instructor/sessions/"+supvSID+"/classes", nil, 200); cls != `{"classes":[]}`+"\n" {
				t.Fatalf("unlinked instructor still had classes: %s", cls)
			}
			call(plain, "GET", "sessions/current/"+supvSID, nil, 404)

			// Archive: non-manager gets 403, manager gets 204 and row gets archived_at.
			call(plain, "DELETE", "sessions/"+supvSID, nil, 403)
			call(progb, "DELETE", "sessions/"+supvSID, nil, 403)
			call(supv, "DELETE", "sessions/"+supvSID, nil, 204)
			archivedAt := ownerQuery(t, fmt.Sprintf("select archived_at is not null from public.sessions where id = '%s'", supvSID))
			if archivedAt != "t" {
				t.Fatalf("session was not archived: %q", archivedAt)
			}

			// Retired R029 & R031 return 404.
			for _, retired := range []string{
				"sessions/" + supvSID + "/instructor-assignments",
				"sessions/" + supvSID + "/linkable-profiles",
			} {
				r := call(supv, "GET", retired, nil, 404)
				if r != `{"error":"not_found"}`+"\n" {
					t.Fatalf("%s: %q", retired, r)
				}
			}
		})
	}
}

func TestCoveringAccessWindowEnd(t *testing.T) {
	supvPersona, _ := ensureTestSupervisor(t)
	// Create session/instructor/class via RPCs as the designated supervisor, then
	// seed an active accepted coverage_request for pt1 covering plain's class.
	ownerQuery(t, fmt.Sprintf(`
do $$
declare
  v_sid uuid;
  v_inst uuid;
  v_cls uuid;
  v_sh uuid;
  v_mt uuid;
  v_duty uuid;
  v_req uuid;
  v_cedar uuid := '%s';
  v_supv uuid := '%s';
  v_plain uuid := '%s';
  v_pt1 uuid := '%s';
  v_sh_start timestamptz := now() - interval '30 minutes';
  v_sh_end timestamptz := now() + interval '2 hours';
  v_mt_start timestamptz := now() - interval '15 minutes';
  v_mt_end timestamptz := now() + interval '1 hour';
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_supv)::text, true);
  set local role authenticated;
  v_sid := public.create_session(jsonb_build_object(
    'program_id', '%s', 'centre_id', v_cedar,
    'start_date', '2040-01-01', 'end_date', '2040-03-31',
    'weekday', 7, 'start_time', '09:00', 'end_time', '12:00'));
  select si.id into v_inst from public.replace_session_instructors(
    v_sid, jsonb_build_array(jsonb_build_object('display_name', 'Plain Teacher', 'position', 0)), 1) si limit 1;
  perform public.link_session_instructor(v_sid, v_inst, v_plain);
  select c.id into v_cls from public.replace_classes(
    v_sid, jsonb_build_array(jsonb_build_object('code', 'COV-1', 'level', 'Swimmer 1', 'session_instructor_id', v_inst, 'start_time', '09:30', 'end_time', '10:00')), 2) c limit 1;
  reset role;
  insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id)
    values (v_cedar, '%s', v_sh_start, v_sh_end, v_supv) returning id into v_sh;
  insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
    values (v_cls, '%s', v_cedar, v_sh, (v_mt_start at time zone 'America/Toronto')::date, v_mt_start, v_mt_end) returning id into v_mt;
  insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id)
    values (v_sh, 'instructor', v_inst, v_supv) returning id into v_duty;
  insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, status, time_zone, shift_starts_at, shift_ends_at, expires_at, accepted_at, access_start, access_end)
    values (v_duty, v_plain, v_pt1, v_plain, 'accepted', 'America/Toronto', v_sh_start, v_sh_end, now() + interval '1 hour', now() - interval '10 minutes', v_sh_start, v_sh_end) returning id into v_req;
  insert into public.coverage_meetings (request_id, duty_id, meeting_id, holds) values (v_req, v_duty, v_mt, false);
  update public.coverage_meetings set holds = true where request_id = v_req and meeting_id = v_mt;
end $$;
`, W.ids["cedar"], W.accounts[supvPersona], W.accounts["plain"], W.accounts["pt1"],
		swimming, swimming, swimming))

	covSID := ownerQuery(t, "select session_id from public.classes where code = 'COV-1' limit 1")

	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			pt1 := signedIn(t, srv.URL, "pt1")

			mine := decodeJSON(t, pt1.do("GET", "/api/sessions/mine", nil).Body)
			found := false
			for _, item := range mine["sessions"].([]any) {
				m := item.(map[string]any)
				if m["id"] == covSID {
					found = true
					if m["access"] != "covering" || m["windowEnd"] == nil || m["windowEnd"] != m["instructorWindowEnd"] || m["supervisorWindowEnd"] != nil {
						t.Fatalf("mine instructor coverage = %v", m)
					}
				}
			}
			if !found {
				t.Fatalf("covering session %s missing from mine: %v", covSID, mine)
			}

			r := pt1.do("GET", "/api/sessions/current/"+covSID, nil)
			if r.Status != 200 {
				t.Fatalf("current covering: %d %s", r.Status, r.Body)
			}
			curr := decodeJSON(t, r.Body)
			acc := curr["access"].(map[string]any)
			if acc["mode"] != "covering" || acc["windowEnd"] == nil || acc["windowEnd"] != acc["instructorWindowEnd"] || acc["supervisorWindowEnd"] != nil {
				t.Fatalf("covering access = %v", acc)
			}
			if strings.Contains(r.Body, "account_id") || strings.Contains(r.Body, "supervisor_designation_id") {
				t.Fatalf("covering current leaked private fields: %s", r.Body)
			}
		})
	}
}

func TestSupervisorResponsibleOwnAndCoveringOtherSession(t *testing.T) {
	pt2Persona, pt2DesID := ensureTestSupervisor(t) // S-005 -> pt2
	pt1DesID := ensureSupervisorFor(t, "S-004")     // S-004 -> pt1

	// Create S1 owned by pt2 (with plain linked as instructor), and S2 owned by pt1
	// with an active supervisor duty covered by pt2 inside the access window.
	ownerQuery(t, fmt.Sprintf(`
do $$
declare
  v_s1 uuid;
  v_s2 uuid;
  v_inst1 uuid;
  v_inst2 uuid;
  v_cls2 uuid;
  v_sh uuid;
  v_mt uuid;
  v_duty uuid;
  v_req uuid;
  v_cedar uuid := '%s';
  v_pt2 uuid := '%s';
  v_pt1 uuid := '%s';
  v_plain uuid := '%s';
  v_sh_start timestamptz := now() - interval '20 minutes';
  v_sh_end timestamptz := now() + interval '2 hours';
  v_mt_start timestamptz := now() - interval '10 minutes';
  v_mt_end timestamptz := now() + interval '1 hour';
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_pt2)::text, true);
  set local role authenticated;
  v_s1 := public.create_session(jsonb_build_object(
    'program_id', '%s', 'centre_id', v_cedar, 'season', 'OwnS1',
    'start_date', '2040-01-01', 'end_date', '2040-03-31',
    'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  select si.id into v_inst1 from public.replace_session_instructors(
    v_s1, jsonb_build_array(jsonb_build_object('display_name', 'S1 Teacher', 'position', 0)), 1) si limit 1;
  perform public.link_session_instructor(v_s1, v_inst1, v_plain);

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_pt1)::text, true);
  v_s2 := public.create_session(jsonb_build_object(
    'program_id', '%s', 'centre_id', v_cedar, 'season', 'CovS2',
    'start_date', '2040-01-01', 'end_date', '2040-03-31',
    'weekday', 7, 'start_time', '09:00', 'end_time', '12:00'));
  select si.id into v_inst2 from public.replace_session_instructors(
    v_s2, jsonb_build_array(jsonb_build_object('display_name', 'S2 Teacher', 'position', 0)), 1) si limit 1;
  select c.id into v_cls2 from public.replace_classes(
    v_s2, jsonb_build_array(jsonb_build_object('code', 'SUP-COV-2', 'level', 'Swimmer 1', 'session_instructor_id', v_inst2, 'start_time', '09:30', 'end_time', '10:00')), 2) c limit 1;
  reset role;

  insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id)
    values (v_cedar, '%s', v_sh_start, v_sh_end, v_pt1) returning id into v_sh;
  insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
    values (v_cls2, '%s', v_cedar, v_sh, (v_mt_start at time zone 'America/Toronto')::date, v_mt_start, v_mt_end) returning id into v_mt;
  insert into public.duties (shift_id, role_code, designation_id, created_by_account_id)
    values (v_sh, 'supervisor', '%s', v_pt1) returning id into v_duty;
  insert into public.coverage_requests (duty_id, arranger_account_id, substitute_account_id, created_by_account_id, status, time_zone, shift_starts_at, shift_ends_at, expires_at, accepted_at, access_start, access_end)
    values (v_duty, v_pt1, v_pt2, v_pt1, 'accepted', 'America/Toronto', v_sh_start, v_sh_end, now() + interval '1 hour', now() - interval '10 minutes', v_sh_start, v_sh_end) returning id into v_req;
  insert into public.coverage_meetings (request_id, duty_id, meeting_id, holds) values (v_req, v_duty, v_mt, false);
  update public.coverage_meetings set holds = true where request_id = v_req and meeting_id = v_mt;
end $$;
`, W.ids["cedar"], W.accounts[pt2Persona], W.accounts["pt1"], W.accounts["plain"],
		swimming, swimming, swimming, swimming, pt1DesID))

	s1ID := ownerQuery(t, "select id from public.sessions where season = 'OwnS1' order by created_at desc limit 1")
	s2ID := ownerQuery(t, "select id from public.sessions where season = 'CovS2' order by created_at desc limit 1")

	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			pt2 := signedIn(t, srv.URL, pt2Persona)

			mine := decodeJSON(t, pt2.do("GET", "/api/sessions/mine", nil).Body)
			taught := decodeJSON(t, pt2.do("GET", "/api/instructor/sessions", nil).Body)["sessions"]
			expectedHome := map[string]any{"sessions": mine["sessions"], "centres": mine["centres"], "assignments": taught}
			home := pt2.do("GET", "/api/sessions/mine?include=instructor", nil)
			if home.Status != 200 || !reflect.DeepEqual(decodeJSON(t, home.Body), expectedHome) {
				t.Fatalf("combined Home must agree with both standalone feeds, got %d", home.Status)
			}
			ordinary := decodeJSON(t, pt2.do("GET", "/api/account", nil).Body)
			bootstrap := pt2.do("GET", "/api/account?include=home", nil)
			account := decodeJSON(t, bootstrap.Body)
			if bootstrap.Status != 200 || !strings.Contains(bootstrap.Header.Get("Cache-Control"), "no-store") ||
				!reflect.DeepEqual(account["home"], expectedHome) {
				t.Fatalf("initial library must use the same access and masking, got %d", bootstrap.Status)
			}
			foreground := pt2.do("GET", "/api/account/bootstrap?include=home", nil)
			initial := decodeJSON(t, foreground.Body)
			if foreground.Status != 200 || !reflect.DeepEqual(initial["account"], account) ||
				strings.Contains(foreground.Body, "access_token") || strings.Contains(foreground.Body, "refresh_token") {
				t.Fatalf("combined startup should only include browser session and authorized account, got %d", foreground.Status)
			}
			login := newBrowser(t, srv.URL).do("POST", "/api/auth/sign-in", map[string]any{
				"email": email(pt2Persona), "password": password, "include": "home",
			})
			if login.Status != 200 || !strings.Contains(login.Header.Get("Cache-Control"), "no-store") ||
				!reflect.DeepEqual(decodeJSON(t, login.Body)["account"], account) ||
				strings.Contains(login.Body, "access_token") || strings.Contains(login.Body, "refresh_token") {
				t.Fatalf("new sign-in should include the same authorized Home without provider credentials, got %d", login.Status)
			}
			session := decodeJSON(t, pt2.do("GET", "/api/auth/session", nil).Body)
			delete(initial, "account")
			// The provider's remaining lifetime can change between calls.
			for _, data := range []map[string]any{initial, session} {
				delete(data["session"].(map[string]any), "expires_in")
				delete(data["session"].(map[string]any), "expires_at")
			}
			if !reflect.DeepEqual(initial, session) {
				t.Fatal("startup and background session must expose the same browser identity")
			}
			delete(account, "home")
			if !reflect.DeepEqual(account, ordinary) {
				t.Fatal("initial account fields do not match standard account response")
			}
			modes := map[string]string{}
			centresByID := map[string]string{}
			for _, item := range mine["sessions"].([]any) {
				m := item.(map[string]any)
				id := m["id"].(string)
				modes[id] = m["access"].(string)
				if cn, ok := m["centre_name"].(string); ok {
					centresByID[id] = cn
				}
			}
			if modes[s1ID] != "responsible" || modes[s2ID] != "covering" {
				t.Fatalf("modes S1=%q S2=%q (want responsible, covering)", modes[s1ID], modes[s2ID])
			}
			if centresByID[s1ID] != "Cedar" || centresByID[s2ID] != "Cedar" {
				t.Fatalf("centre_name = %+v", centresByID)
			}

			r1 := pt2.do("GET", "/api/sessions/current/"+s1ID, nil)
			if r1.Status != 200 {
				t.Fatalf("current S1: %d %s", r1.Status, r1.Body)
			}
			c1 := decodeJSON(t, r1.Body)
			a1 := c1["access"].(map[string]any)
			if a1["mode"] != "responsible" || a1["windowEnd"] != nil {
				t.Fatalf("S1 access = %v", a1)
			}
			if c1["session"].(map[string]any)["supervisor_designation_id"] != pt2DesID || !strings.Contains(r1.Body, W.accounts["plain"]) {
				t.Fatalf("S1 manager fields masked unexpectedly: %s", r1.Body)
			}
			if inst1 := pt2.do("GET", "/api/sessions/"+s1ID+"/instructors", nil); !strings.Contains(inst1.Body, W.accounts["plain"]) {
				t.Fatalf("S1 instructors should include account_id for responsible supervisor: %s", inst1.Body)
			}

			r2 := pt2.do("GET", "/api/sessions/current/"+s2ID, nil)
			if r2.Status != 200 {
				t.Fatalf("current S2: %d %s", r2.Status, r2.Body)
			}
			c2 := decodeJSON(t, r2.Body)
			classes := c2["classes"].([]any)
			if len(classes) != 1 || classes[0].(map[string]any)["supervisor_covered"] != true || classes[0].(map[string]any)["assigned"] != false {
				t.Fatalf("S2 covered classes = %v", classes)
			}
			keys := map[string]any{"classes": []map[string]any{{
				"class_id": classes[0].(map[string]any)["id"], "match_keys": []string{strings.Repeat("a", 64)},
			}}}
			if matched := pt2.do("POST", "/api/sessions/"+s2ID+"/enrolments/match", keys); matched.Status != 200 ||
				!strings.Contains(matched.Body, `"enrolment_ids":[null]`) {
				t.Fatalf("S2 read-only match: %d %s", matched.Status, matched.Body)
			}
			keys["expected_revision"] = 3
			if write := pt2.do("POST", "/api/sessions/"+s2ID+"/enrolments", keys); write.Status != 403 {
				t.Fatalf("covering supervisor registration: %d %s", write.Status, write.Body)
			}
			a2 := c2["access"].(map[string]any)
			if a2["mode"] != "covering" || a2["windowEnd"] == nil || a2["windowEnd"] != a2["supervisorWindowEnd"] || a2["instructorWindowEnd"] != nil {
				t.Fatalf("S2 access = %v", a2)
			}
			if strings.Contains(r2.Body, "supervisor_designation_id") || strings.Contains(r2.Body, "account_id") {
				t.Fatalf("S2 covering leaked manager fields: %s", r2.Body)
			}
		})
	}
}

func TestCSVSessionOwnerWithoutDesignation(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			owner := signedIn(t, srv.URL, "plain")
			other := signedIn(t, srv.URL, "fulltime")
			fields := map[string]any{
				"program_id": swimming, "csv_facility": "CSV Owner Pool",
				"start_date": "2020-01-04", "end_date": "2020-01-25", "weekday": 6,
				"start_time": "09:00", "end_time": "12:00", "csv": true,
			}
			created := owner.do("POST", "/api/sessions", fields)
			id := idOf(t, created, "session")
			if !strings.Contains(created.Body, `"centre_name":"CSV Owner Pool"`) {
				t.Fatalf("saved centre missing on create: %s", created.Body)
			}
			options := map[string]any{"blocks": []map[string]any{{"weekday": 6, "start_date": "2020-01-04", "end_date": "2020-01-25"}}}
			for _, b := range []*browser{owner, other} {
				r := b.do("POST", "/api/sessions/import-options", options)
				if r.Status != 200 || strings.Contains(r.Body, id) != (b == owner) || strings.Contains(r.Body, "csv_owner_account_id") {
					t.Fatalf("session options: %d %s", r.Status, r.Body)
				}
			}
			if strings.Contains(created.Body, "csv_owner_account_id") {
				t.Fatalf("private owner field returned on create: %s", created.Body)
			}
			for _, path := range []string{"sessions/mine", "sessions/match", "sessions/current/" + id} {
				r := owner.do("GET", "/api/"+path, nil)
				if r.Status != 200 || !strings.Contains(r.Body, id) || strings.Contains(r.Body, "csv_owner_account_id") {
					t.Fatalf("%s: %d %s", path, r.Status, r.Body)
				}
				if path != "sessions/match" && !strings.Contains(r.Body, `"responsible"`) {
					t.Fatalf("missing responsible access: %s", r.Body)
				}
				if path == "sessions/mine" && !strings.Contains(r.Body, "CSV Owner Pool") {
					t.Fatalf("missing facility name: %s", r.Body)
				}
			}
			if r := other.do("GET", "/api/sessions/current/"+id, nil); r.Status != 404 {
				t.Fatalf("other account: %d %s", r.Status, r.Body)
			}
			delete(fields, "csv")
			delete(fields, "csv_facility")
			fields["centre_id"] = W.ids["cedar"]
			if r := owner.do("POST", "/api/sessions", fields); r.Status != 403 {
				t.Fatalf("ordinary creation: %d %s", r.Status, r.Body)
			}
		})
	}
}

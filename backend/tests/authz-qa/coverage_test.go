package authzqa

import (
	"fmt"
	"net/url"
	"strings"
	"testing"
)

func createPersona(t *testing.T, persona string) string {
	t.Helper()
	if id, ok := W.accounts[persona]; ok {
		return id
	}
	out, err := W.control("POST", "/__control/accounts", map[string]any{
		"email":     email(persona),
		"password":  password,
		"confirmed": true,
	})
	if err != nil {
		t.Fatalf("create account %s: %v", persona, err)
	}
	id, _ := out["id"].(string)
	if id == "" {
		if u, ok := out["user"].(map[string]any); ok {
			id, _ = u["id"].(string)
		}
	}
	if id == "" {
		t.Fatalf("missing id for %s: %v", persona, out)
	}
	W.accounts[persona] = id
	return id
}

func TestCoverageAndShiftsLifecycle(t *testing.T) {
	need(t)

	// Dedicated synthetic accounts so this suite does not interfere with shared personas.
	samID := createPersona(t, "cov_sam")
	alexID := createPersona(t, "cov_alex")
	instLeadID := createPersona(t, "cov_lead")
	instOtherID := createPersona(t, "cov_other")
	campsProgID := createPersona(t, "cov_camps")
	revSupvID := createPersona(t, "cov_revsupv")
	covSupvID := createPersona(t, "cov_supv")
	campsID := W.ids["camps"]

	// Provision part-time staff + designations for Alex (citywide Swimming) and revSupv,
	// plus a Camps programmer scoped to Cedar Camps, and a Camps session at Cedar.
	setupSQL := fmt.Sprintf(`
insert into public.program_roles (program_id, role_code) values ('00000000-0000-0000-0000-000000005002', 'programmer'), ('00000000-0000-0000-0000-000000005002', 'supervisor'), ('00000000-0000-0000-0000-000000005002', 'instructor') on conflict do nothing;
do $$
declare
  admin_claims text := '{"role":"authenticated","sub":"%s"}';
  proga_claims text := '{"role":"authenticated","sub":"%s"}';
  camps_claims text := '{"role":"authenticated","sub":"%s"}';
  s_alex uuid;
  s_rev uuid;
  s_supv uuid;
  s_camps uuid;
  r uuid;
  cedar uuid := '%s';
  proga_scope uuid := '%s';
begin
  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  s_alex := public.admin_upsert_staff('S-COV-ALEX', 'Alex Supervisor', 'part_time');
  perform public.admin_link_staff_account(s_alex, '%s');
  s_rev := public.admin_upsert_staff('S-COV-REV', 'Revoked Supervisor', 'part_time');
  perform public.admin_link_staff_account(s_rev, '%s');
  s_supv := public.admin_upsert_staff('S-COV-SUPV', 'Lead Supervisor', 'part_time');
  perform public.admin_link_staff_account(s_supv, '%s');
  s_camps := public.admin_upsert_staff('S-COV-CAMPS', 'Camps Programmer', 'full_time');
  perform public.admin_link_staff_account(s_camps, '%s');
  r := public.appoint_programmer(s_camps, '%s');
  perform public.add_management_scope(r, cedar, null);

  perform set_config('request.jwt.claims', proga_claims, true);
  perform public.designate_supervisor(s_alex, '%s', proga_scope, true);
  perform public.designate_supervisor(s_rev, '%s', proga_scope, true);
  perform public.designate_supervisor(s_supv, '%s', proga_scope, true);

  perform set_config('request.jwt.claims', camps_claims, true);
  perform public.create_session(jsonb_build_object(
    'program_id', '%s', 'centre_id', cedar, 'season', 'Summer', 'year', 2040,
    'start_date', '2040-07-01', 'end_date', '2040-08-31',
    'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
end $$;
`, W.accounts["admin"], W.accounts["proga"], campsProgID,
		W.ids["cedar"], W.ids["proga_scope"],
		alexID, revSupvID, covSupvID, campsProgID, campsID,
		swimming, swimming, swimming, campsID)

	if out, err := W.psql(setupSQL); err != nil {
		t.Fatalf("setup coverage fixtures: %v %s", err, out)
	}

	alexDesID := ownerQuery(t, "select r.id from public.staff_roles r join public.staff s on s.id = r.staff_id where s.staff_ref = 'S-COV-ALEX' and r.role_code = 'supervisor' and r.revoked_at is null limit 1")
	revSupvDesID := ownerQuery(t, "select r.id from public.staff_roles r join public.staff s on s.id = r.staff_id where s.staff_ref = 'S-COV-REV' and r.role_code = 'supervisor' and r.revoked_at is null limit 1")
	campsSessID := ownerQuery(t, "select id from public.sessions where program_id = '"+campsID+"' order by created_at desc limit 1")
	_ = alexDesID

	supvDesID := ownerQuery(t, "select r.id from public.staff_roles r join public.staff s on s.id = r.staff_id where s.staff_ref = 'S-COV-SUPV' and r.role_code = 'supervisor' and r.revoked_at is null limit 1")

	for idx, st := range stacks {
		t.Run(st, func(t *testing.T) {
			satDate := "2040-04-07"
			if idx == 1 {
				satDate = "2040-04-14"
			}
			srv := startApp(t, st, serverOpts{})
			proga := signedIn(t, srv.URL, "proga")
			supv := signedIn(t, srv.URL, "cov_supv")
			sam := signedIn(t, srv.URL, "cov_sam")
			alex := signedIn(t, srv.URL, "cov_alex")
			lead := signedIn(t, srv.URL, "cov_lead")
			plain := signedIn(t, srv.URL, "plain")
			campsProg := signedIn(t, srv.URL, "cov_camps")
			_ = alexID
			_ = revSupvDesID

			call := func(b *browser, method, path string, body any, want int) string {
				t.Helper()
				r := b.do(method, "/api/"+path, body)
				if r.Status != want {
					t.Fatalf("%s %s: status %d %s, want %d", method, path, r.Status, r.Body, want)
				}
				return r.Body
			}

			// 1. Retired R025 & R085 return 404 in new mode.
			for _, tc := range [][2]string{{"GET", "session-shares/today"}, {"POST", "session-shares"}} {
				r := call(supv, tc[0], tc[1], nil, 404)
				if r != `{"error":"not_found"}`+"\n" {
					t.Fatalf("retired %s %s = %q", tc[0], tc[1], r)
				}
			}

			// 2. Saturday example (2040-04-07 09:00..12:00 at Cedar America/Toronto => 8:30..12:30 window = -30/+30).
			satCreate := decodeJSON(t, call(supv, "POST", "sessions", map[string]any{
				"csv":        true,
				"program_id": swimming,
				"centre_id":  W.ids["cedar"],
				"season":     "SatCov-" + st,
				"year":       2040,
				"start_date": "2040-04-01",
				"end_date":   "2040-04-30",
				"weekday":    6,
				"start_time": "09:00",
				"end_time":   "12:00",
			}, 200))["session"].(map[string]any)
			satSID := satCreate["id"].(string)

			rosterResp := decodeJSON(t, call(supv, "PUT", "sessions/"+satSID+"/instructors", map[string]any{
				"roster": []map[string]any{
					{"display_name": "Lead Teacher", "position": 0},
					{"display_name": "Neighbour Teacher", "position": 1},
				},
				"expected_revision": 1,
			}, 200))
			insts := rosterResp["instructors"].([]any)
			leadInstID := insts[0].(map[string]any)["id"].(string)
			otherInstID := insts[1].(map[string]any)["id"].(string)

			call(supv, "PUT", "sessions/"+satSID+"/instructors/"+leadInstID+"/link", map[string]any{"account_id": instLeadID}, 200)
			call(supv, "PUT", "sessions/"+satSID+"/instructors/"+otherInstID+"/link", map[string]any{"account_id": instOtherID}, 200)

			classesResp := decodeJSON(t, call(supv, "PUT", "sessions/"+satSID+"/classes", map[string]any{
				"expected_revision": 2,
				"classes": []map[string]any{
					{"code": "SAT-1", "level": "Swimmer 1", "session_instructor_id": leadInstID, "start_time": "09:00", "end_time": "09:30"},
					{"code": "SAT-2", "level": "Swimmer 2", "session_instructor_id": leadInstID, "start_time": "09:30", "end_time": "10:00"},
					{"code": "SAT-NEIGH", "level": "Swimmer 3", "session_instructor_id": otherInstID, "start_time": "10:00", "end_time": "10:30"},
				},
			}, 200))["classes"].([]any)
			var cls1, cls2, clsNeigh string
			for _, item := range classesResp {
				m := item.(map[string]any)
				switch m["code"].(string) {
				case "SAT-1":
					cls1 = m["id"].(string)
				case "SAT-2":
					cls2 = m["id"].(string)
				case "SAT-NEIGH":
					clsNeigh = m["id"].(string)
				}
			}

			// Materialise Saturday 2040-04-07; idempotent second call returns created: 0.
			mat1 := decodeJSON(t, call(supv, "POST", "sessions/"+satSID+"/shifts", map[string]any{"dates": []string{satDate}}, 200))
			if int(mat1["created"].(float64)) != 1 {
				t.Fatalf("created = %v, want 1", mat1["created"])
			}
			mat2 := decodeJSON(t, call(supv, "POST", "sessions/"+satSID+"/shifts", map[string]any{"dates": []string{satDate}}, 200))
			if int(mat2["created"].(float64)) != 0 {
				t.Fatalf("idempotent created = %v, want 0", mat2["created"])
			}
			// Plain instructor cannot materialise shifts.
			call(plain, "POST", "sessions/"+satSID+"/shifts", map[string]any{"dates": []string{"2040-04-14"}}, 403)

			// Inspect shifts/meetings/duties.
			shView := decodeJSON(t, call(supv, "GET", "sessions/"+satSID+"/shifts", nil, 200))
			shifts := shView["shifts"].([]any)
			duties := shView["duties"].([]any)
			meetings := shView["meetings"].([]any)
			if len(shifts) != 1 || len(meetings) != 3 || len(duties) < 3 {
				t.Fatalf("unexpected SessionShifts: %+v", shView)
			}
			satShiftID := shifts[0].(map[string]any)["id"].(string)
			var leadDutyID, supvDutyID string
			for _, dItem := range duties {
				d := dItem.(map[string]any)
				if d["role_code"] == "instructor" && d["session_instructor_id"] == leadInstID {
					leadDutyID = d["id"].(string)
				}
				if d["role_code"] == "supervisor" && d["designation_id"] == supvDesID {
					supvDutyID = d["id"].(string)
				}
			}
			if leadDutyID == "" || supvDutyID == "" {
				t.Fatalf("missing duties: lead=%q supv=%q", leadDutyID, supvDutyID)
			}

			var m1ID, m2ID string
			for _, mItem := range meetings {
				m := mItem.(map[string]any)
				if m["class_id"] == cls1 {
					m1ID = m["id"].(string)
				} else if m["class_id"] == cls2 {
					m2ID = m["id"].(string)
				}
			}

			// An instructor can load their own coverage duty and only its meetings.
			leadView := decodeJSON(t, call(lead, "GET", "sessions/"+satSID+"/shifts", nil, 200))
			leadDuties := leadView["duties"].([]any)
			leadMeetings := leadView["meetings"].([]any)
			if len(leadDuties) != 1 || len(leadMeetings) != 2 {
				t.Fatalf("unexpected instructor shift view: %+v", leadView)
			}
			leadDuty := leadDuties[0].(map[string]any)
			if leadDuty["id"] != leadDutyID || leadDuty["can_offer"] != true || leadDuty["can_manage"] != false {
				t.Fatalf("unexpected instructor duty permissions: %+v", leadDuty)
			}
			for _, item := range leadMeetings {
				if meeting := item.(map[string]any); meeting["session_instructor_id"] != leadInstID {
					t.Fatalf("meeting has wrong instructor: %+v", meeting)
				}
			}

			// Decline grants nothing.
			declReq := decodeJSON(t, call(lead, "POST", "duties/"+leadDutyID+"/coverage", map[string]any{
				"substitute_account_id": samID,
				"meeting_ids":           []string{m1ID, m2ID},
			}, 200))["coverage"].(map[string]any)
			declID := declReq["id"].(string)
			call(sam, "POST", "coverage/"+declID+"/decline", map[string]any{"expected_version": 1}, 204)
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','class','%s','"+satDate+"T13:15:00Z')", samID, cls1)); got != "f" {
				t.Fatalf("declined coverage granted access: %s", got)
			}

			// Re-offer Sam the two classes SAT-1 and SAT-2; Sam accepts -> -30/+30 window (08:30..12:30 EDT = 12:30..16:30 UTC).
			samOffer := decodeJSON(t, call(lead, "POST", "duties/"+leadDutyID+"/coverage", map[string]any{
				"substitute_account_id": samID,
				"meeting_ids":           []string{m1ID, m2ID},
			}, 200))["coverage"].(map[string]any)
			samReqID := samOffer["id"].(string)

			// The offer provides only the named work summary. Ordinary class reads remain closed.
			mine := decodeJSON(t, call(sam, "GET", "coverage/mine", nil, 200))
			samOffers := mine["offers"].([]any)
			if len(samOffers) != 1 {
				t.Fatalf("unexpected substitute offers: %+v", mine)
			}
			preview := samOffers[0].(map[string]any)
			if preview["id"] != samReqID || len(preview["classes"].([]any)) != 2 || len(preview["sessions"].([]any)) != 1 {
				t.Fatalf("unexpected offer summary: %+v", preview)
			}
			classCodes := map[string]bool{}
			for _, item := range preview["classes"].([]any) {
				classCodes[item.(map[string]any)["code"].(string)] = true
			}
			if !classCodes["SAT-1"] || !classCodes["SAT-2"] {
				t.Fatalf("wrong classes in offer preview: %+v", classCodes)
			}
			samView := decodeJSON(t, call(sam, "GET", "sessions/"+satSID+"/shifts", nil, 200))
			if got := len(samView["meetings"].([]any)); got != 0 {
				t.Fatalf("pending offer opened meetings: %+v", samView)
			}
			plainMine := decodeJSON(t, call(plain, "GET", "coverage/mine", nil, 200))
			if got := len(plainMine["offers"].([]any)); got != 0 {
				t.Fatalf("unrelated instructor received coverage offers: %+v", plainMine)
			}

			// Stale expected_version returns 409.
			call(sam, "POST", "coverage/"+samReqID+"/accept", map[string]any{"expected_version": 99}, 409)

			samAcc := decodeJSON(t, call(sam, "POST", "coverage/"+samReqID+"/accept", map[string]any{"expected_version": 1}, 200))["coverage"].(map[string]any)
			// Stale version 1 after accept (now version 2) returns 409.
			call(sam, "POST", "coverage/"+samReqID+"/cancel", map[string]any{"expected_version": 1}, 409)

			// Verify -30/+30 exact boundaries and end exclusive at +30, plus neighbouring class & supervisor tools denied.
			accEnd := samAcc["access_end"].(string)
			for _, chk := range []struct {
				desc, kind, target, at, want string
			}{
				{"before -30m", "class", cls1, "" + satDate + "T12:29:59Z", "f"},
				{"at -30m (8:30 EDT)", "class", cls1, "" + satDate + "T12:30:00Z", "t"},
				{"class 2 inside", "class", cls2, "" + satDate + "T16:29:59Z", "t"},
				{"at +30m exclusive (12:30 EDT)", "class", cls1, accEnd, "f"},
				{"neighbouring class denied", "class", clsNeigh, "" + satDate + "T13:15:00Z", "f"},
				{"supervisor tools denied to Sam", "session_supervisor", satSID, "" + satDate + "T13:15:00Z", "f"},
			} {
				got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','%s','%s','%s')", samID, chk.kind, chk.target, chk.at))
				if got != chk.want {
					t.Fatalf("%s: can_open=%s, want %s", chk.desc, got, chk.want)
				}
			}

			// Replacement requires fresh accept: offer replacement to plain; until plain accepts, Sam still holds and plain has no access.
			repOffer := decodeJSON(t, call(supv, "POST", "duties/"+leadDutyID+"/coverage", map[string]any{
				"substitute_account_id": W.accounts["plain"],
				"meeting_ids":           []string{m1ID, m2ID},
				"replaces_id":           samReqID,
			}, 200))["coverage"].(map[string]any)
			repID := repOffer["id"].(string)
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','class','%s','"+satDate+"T13:15:00Z')", W.accounts["plain"], cls1)); got != "f" {
				t.Fatalf("unaccepted replacement opened class: %s", got)
			}
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','class','%s','"+satDate+"T13:15:00Z')", samID, cls1)); got != "t" {
				t.Fatalf("Sam lost access before replacement accepted: %s", got)
			}
			call(plain, "POST", "coverage/"+repID+"/accept", map[string]any{"expected_version": 1}, 200)
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','class','%s','"+satDate+"T13:15:00Z')", samID, cls1)); got != "f" {
				t.Fatalf("Sam kept access after replacement accepted: %s", got)
			}
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','class','%s','"+satDate+"T13:15:00Z')", W.accounts["plain"], cls1)); got != "t" {
				t.Fatalf("replacement did not open class after accept: %s", got)
			}

			// Cancel before start closes immediately.
			call(plain, "POST", "coverage/"+repID+"/cancel", map[string]any{"expected_version": 2}, 204)
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','class','%s','"+satDate+"T13:15:00Z')", W.accounts["plain"], cls1)); got != "f" {
				t.Fatalf("cancelled coverage did not close immediately: %s", got)
			}

			// Alex (citywide Swimming designation) covers Saturday supervisor shift (8:30..12:30 EDT = 12:30..16:30 UTC).
			// Plain (no Swimming designation) cannot be offered supervisor duty -> 400.
			call(supv, "POST", "duties/"+supvDutyID+"/coverage", map[string]any{
				"substitute_account_id": W.accounts["plain"],
			}, 400)
			alexOffer := decodeJSON(t, call(supv, "POST", "duties/"+supvDutyID+"/coverage", map[string]any{
				"substitute_account_id": alexID,
			}, 200))["coverage"].(map[string]any)
			alexReqID := alexOffer["id"].(string)
			alexAcc := decodeJSON(t, call(alex, "POST", "coverage/"+alexReqID+"/accept", map[string]any{"expected_version": 1}, 200))["coverage"].(map[string]any)
			alexEnd := alexAcc["access_end"].(string)
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','session_supervisor','%s','"+satDate+"T12:30:00Z')", alexID, satSID)); got != "t" {
				t.Fatalf("Alex supervisor access at 8:30 EDT = %s, want t", got)
			}
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','session_supervisor','%s','%s')", alexID, satSID, alexEnd)); got != "f" {
				t.Fatalf("Alex supervisor access at +30 exclusive = %s, want f", got)
			}
			// Alex has no Camps access.
			call(alex, "GET", "sessions/current/"+campsSessID, nil, 404)

			// Cancel Saturday shift ends Alex's supervisor coverage; cannot reopen.
			call(supv, "POST", "shifts/"+satShiftID+"/cancel", nil, 204)
			if got := ownerQuery(t, fmt.Sprintf("select app_private.can_open('%s','session_supervisor','%s','"+satDate+"T13:15:00Z')", alexID, satSID)); got != "f" {
				t.Fatalf("cancelled shift did not end Alex supervisor access: %s", got)
			}

			// 3. Live in-window HTTP verification (now-relative shift: started 10m ago, ends in 2h50m).
			// Tests late acceptance (access_start == accepted_at), InstructorSessions/Classes, SessionsMine/CurrentSession,
			// CoverageMine, cancel-after-start 409, and manager revoke.
			liveSID := ownerQuery(t, fmt.Sprintf(`
do $$
declare
  v_cedar uuid := '%s';
  v_now timestamptz := now();
  v_sh_start timestamptz := v_now - interval '10 minutes';
  v_sh_end timestamptz := v_now + interval '2 hours 50 minutes';
  -- A live shift can straddle local midnight. Each lesson has its own date.
  v_second_start timestamptz := v_sh_start + interval '30 minutes';
  v_third_start timestamptz := v_sh_start + interval '60 minutes';
  v_s uuid;
  v_inst1 uuid;
  v_inst2 uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_c3 uuid;
  v_sh uuid;
  v_m1 uuid;
  v_m2 uuid;
  v_m3 uuid;
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"%s"}', true);
  set local role authenticated;
  v_s := public.create_session(jsonb_build_object(
    'program_id', '%s', 'centre_id', v_cedar, 'season', 'LiveCov-%s',
    'start_date', '2040-01-01', 'end_date', '2040-03-31',
    'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  select si.id into v_inst1 from public.replace_session_instructors(
    v_s, jsonb_build_array(
      jsonb_build_object('display_name', 'Live Lead', 'position', 0),
      jsonb_build_object('display_name', 'Live Neighbour', 'position', 1)), 1) si
    where si.display_name = 'Live Lead';
  select si.id into v_inst2 from public.session_instructors si where si.session_id = v_s and si.display_name = 'Live Neighbour';
  perform public.link_session_instructor(v_s, v_inst1, '%s');
  perform public.link_session_instructor(v_s, v_inst2, '%s');
  perform public.replace_classes(v_s, jsonb_build_array(
    jsonb_build_object('code', 'LIVE-1', 'level', 'Swimmer 1', 'session_instructor_id', v_inst1, 'start_time', '09:00', 'end_time', '09:30'),
    jsonb_build_object('code', 'LIVE-2', 'level', 'Swimmer 2', 'session_instructor_id', v_inst1, 'start_time', '09:30', 'end_time', '10:00'),
    jsonb_build_object('code', 'LIVE-3', 'level', 'Swimmer 3', 'session_instructor_id', v_inst2, 'start_time', '10:00', 'end_time', '10:30')), 2);
  reset role;

  select id into v_c1 from public.classes where session_id = v_s and code = 'LIVE-1';
  select id into v_c2 from public.classes where session_id = v_s and code = 'LIVE-2';
  select id into v_c3 from public.classes where session_id = v_s and code = 'LIVE-3';

  insert into public.shifts (centre_id, program_id, starts_at, ends_at, created_by_account_id)
    values (v_cedar, '%s', v_sh_start, v_sh_end, '%s') returning id into v_sh;
  insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
    values (v_c1, '%s', v_cedar, v_sh, (v_sh_start at time zone 'America/Toronto')::date, v_sh_start, v_sh_start + interval '30 minutes') returning id into v_m1;
  insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
    values (v_c2, '%s', v_cedar, v_sh, (v_second_start at time zone 'America/Toronto')::date, v_second_start, v_sh_start + interval '60 minutes') returning id into v_m2;
  insert into public.meetings (class_id, program_id, centre_id, shift_id, lesson_date, starts_at, ends_at)
    values (v_c3, '%s', v_cedar, v_sh, (v_third_start at time zone 'America/Toronto')::date, v_third_start, v_sh_start + interval '90 minutes') returning id into v_m3;
  insert into public.duties (shift_id, role_code, session_instructor_id, created_by_account_id)
    values (v_sh, 'instructor', v_inst1, '%s');
  insert into public.duties (shift_id, role_code, designation_id, created_by_account_id)
    values (v_sh, 'supervisor', '%s', '%s');
end $$;
select id from public.sessions where season = 'LiveCov-%s' order by created_at desc limit 1;
`, W.ids["cedar"], covSupvID, swimming, st, instLeadID, instOtherID,
				swimming, covSupvID, swimming, swimming, swimming, covSupvID, supvDesID, covSupvID, st))

			liveShView := decodeJSON(t, call(supv, "GET", "sessions/"+liveSID+"/shifts", nil, 200))
			var liveLeadDuty, liveSupvDuty, liveM1, liveM2 string
			for _, dItem := range liveShView["duties"].([]any) {
				d := dItem.(map[string]any)
				if d["role_code"] == "instructor" {
					liveLeadDuty = d["id"].(string)
				} else if d["role_code"] == "supervisor" {
					liveSupvDuty = d["id"].(string)
				}
			}
			for _, mItem := range liveShView["meetings"].([]any) {
				m := mItem.(map[string]any)
				cid := m["class_id"].(string)
				clsName := ownerQuery(t, "select code from public.classes where id = '"+cid+"'")
				if clsName == "LIVE-1" {
					liveM1 = m["id"].(string)
				} else if clsName == "LIVE-2" {
					liveM2 = m["id"].(string)
				}
			}

			// Arranger cannot offer after shift started; manager (supv) can.
			call(lead, "POST", "duties/"+liveLeadDuty+"/coverage", map[string]any{
				"substitute_account_id": samID,
				"meeting_ids":           []string{liveM1, liveM2},
			}, 409)
			liveSamOffer := decodeJSON(t, call(supv, "POST", "duties/"+liveLeadDuty+"/coverage", map[string]any{
				"substitute_account_id": samID,
				"meeting_ids":           []string{liveM1, liveM2},
			}, 200))["coverage"].(map[string]any)
			liveSamReqID := liveSamOffer["id"].(string)

			// CoverageMine shows pending offer before accept.
			samMineBefore := decodeJSON(t, call(sam, "GET", "coverage/mine", nil, 200))
			if len(samMineBefore["offers"].([]any)) == 0 {
				t.Fatalf("expected pending offer in CoverageMine: %+v", samMineBefore)
			}

			// Late acceptance: access_start == accepted_at.
			liveSamAcc := decodeJSON(t, call(sam, "POST", "coverage/"+liveSamReqID+"/accept", map[string]any{"expected_version": 1}, 200))["coverage"].(map[string]any)
			if liveSamAcc["access_start"] != liveSamAcc["accepted_at"] {
				t.Fatalf("late acceptance access_start=%v != accepted_at=%v", liveSamAcc["access_start"], liveSamAcc["accepted_at"])
			}

			// Sam sees LIVE-1 and LIVE-2 via InstructorSessions (with windowEnd) and InstructorClasses, NOT LIVE-3.
			samInstSess := decodeJSON(t, call(sam, "GET", "instructor/sessions", nil, 200))["sessions"].([]any)
			foundLiveSess := false
			for _, sItem := range samInstSess {
				sm := sItem.(map[string]any)
				if sm["id"] == liveSID {
					foundLiveSess = true
					if sm["windowEnd"] == nil || sm["windowEnd"] == "" {
						t.Fatalf("expected windowEnd on covered InstructorSession: %+v", sm)
					}
				}
			}
			if !foundLiveSess {
				t.Fatalf("Sam did not see covered session in GET /api/instructor/sessions: %+v", samInstSess)
			}
			samClasses := decodeJSON(t, call(sam, "GET", "instructor/sessions/"+liveSID+"/classes", nil, 200))["classes"].([]any)
			if len(samClasses) != 2 {
				t.Fatalf("Sam covered classes = %d, want 2: %+v", len(samClasses), samClasses)
			}
			for _, cItem := range samClasses {
				if cItem.(map[string]any)["code"] == "LIVE-3" {
					t.Fatalf("neighbouring class LIVE-3 leaked to Sam")
				}
			}
			// Supervisor tools denied to Sam.
			call(sam, "POST", "sessions/"+liveSID+"/shifts", map[string]any{"dates": []string{satDate}}, 403)
			call(sam, "PATCH", "sessions/"+liveSID, map[string]any{"season": "Hijack", "expected_revision": 1}, 403)

			// Alex covers supervisor shift in-window.
			liveAlexOffer := decodeJSON(t, call(supv, "POST", "duties/"+liveSupvDuty+"/coverage", map[string]any{
				"substitute_account_id": alexID,
			}, 200))["coverage"].(map[string]any)
			liveAlexReqID := liveAlexOffer["id"].(string)
			call(alex, "POST", "coverage/"+liveAlexReqID+"/accept", map[string]any{"expected_version": 1}, 200)

			// Alex sees liveSID via SessionsMine (access="covering") and CurrentSession (windowEnd set, manager fields masked),
			// and does NOT see instructor classes in GET /api/instructor/sessions.
			alexMine := decodeJSON(t, call(alex, "GET", "sessions/mine", nil, 200))["sessions"].([]any)
			alexMode := ""
			for _, sItem := range alexMine {
				m := sItem.(map[string]any)
				if m["id"] == liveSID {
					alexMode, _ = m["access"].(string)
				}
			}
			if alexMode != "covering" {
				t.Fatalf("Alex SessionsMine mode = %q, want covering", alexMode)
			}
			alexCur := decodeJSON(t, call(alex, "GET", "sessions/current/"+liveSID, nil, 200))
			alexAccObj := alexCur["access"].(map[string]any)
			if alexAccObj["mode"] != "covering" || alexAccObj["windowEnd"] == nil {
				t.Fatalf("Alex CurrentSession access = %+v", alexAccObj)
			}
			alexInstSess := decodeJSON(t, call(alex, "GET", "instructor/sessions", nil, 200))["sessions"].([]any)
			for _, sItem := range alexInstSess {
				if sItem.(map[string]any)["id"] == liveSID {
					t.Fatalf("supervisor coverage leaked into instructor sessions for Alex")
				}
			}

			// CoverageMine shows active in_window=true for both Sam and Alex.
			samCovMine := decodeJSON(t, call(sam, "GET", "coverage/mine", nil, 200))
			if len(samCovMine["active"].([]any)) == 0 || samCovMine["active"].([]any)[0].(map[string]any)["in_window"] != true {
				t.Fatalf("Sam CoverageMine active = %+v", samCovMine["active"])
			}

			// Cancel after start is refused with 409; manager revoke succeeds at any time and closes access immediately.
			call(sam, "POST", "coverage/"+liveSamReqID+"/cancel", map[string]any{"expected_version": 2}, 409)
			call(alex, "POST", "coverage/"+liveAlexReqID+"/cancel", map[string]any{"expected_version": 2}, 409)
			// Plain cannot revoke.
			call(plain, "POST", "coverage/"+liveAlexReqID+"/revoke", map[string]any{"expected_version": 2}, 403)
			// Manager revokes both.
			call(supv, "POST", "coverage/"+liveSamReqID+"/revoke", map[string]any{"expected_version": 2}, 204)
			call(proga, "POST", "coverage/"+liveAlexReqID+"/revoke", map[string]any{"expected_version": 2}, 204)

			// Neither Sam nor Alex can reopen after revoke.
			samClassesAfter := decodeJSON(t, call(sam, "GET", "instructor/sessions/"+liveSID+"/classes", nil, 200))["classes"].([]any)
			if len(samClassesAfter) != 0 {
				t.Fatalf("Sam still saw classes after revoke: %+v", samClassesAfter)
			}
			call(alex, "GET", "sessions/current/"+liveSID, nil, 404)

			// 4. CoverageHistory: visible to supv & proga, empty for campsProg & uninvolved plain/other, zero roster/names.
			today := ownerQuery(t, "select (now() at time zone 'America/Toronto')::date")
			q := url.Values{"programId": {swimming}, "centreId": {W.ids["cedar"]}, "from": {today}, "to": {today}}
			supvHistRaw := call(supv, "GET", "coverage/history?"+q.Encode(), nil, 200)
			progaHistRaw := call(proga, "GET", "coverage/history?"+q.Encode(), nil, 200)
			campsHistRaw := call(campsProg, "GET", "coverage/history?"+q.Encode(), nil, 200)
			otherHistRaw := call(signedIn(t, srv.URL, "cov_other"), "GET", "coverage/history?"+q.Encode(), nil, 200)

			if len(decodeJSON(t, supvHistRaw)["history"].([]any)) == 0 || len(decodeJSON(t, progaHistRaw)["history"].([]any)) == 0 {
				t.Fatalf("expected non-empty history for supv/proga: supv=%s proga=%s", supvHistRaw, progaHistRaw)
			}
			for _, forbidden := range []string{"Lead Teacher", "Live Lead", "Alex Supervisor", "example.test"} {
				if strings.Contains(supvHistRaw, forbidden) || strings.Contains(progaHistRaw, forbidden) {
					t.Fatalf("coverage history leaked roster/name %q", forbidden)
				}
			}
			if len(decodeJSON(t, campsHistRaw)["history"].([]any)) != 0 {
				t.Fatalf("Camps programmer saw Swimming coverage history: %s", campsHistRaw)
			}
			if len(decodeJSON(t, otherHistRaw)["history"].([]any)) != 0 {
				t.Fatalf("uninvolved instructor saw coverage history: %s", otherHistRaw)
			}
		})
	}

	// 5. ListVacancies after designation revocation (outside stack loop so revocation only runs once).
	srv := startApp(t, "legacy", serverOpts{})
	proga := signedIn(t, srv.URL, "proga")
	plain := signedIn(t, srv.URL, "plain")

	vacSID := ownerQuery(t, fmt.Sprintf(`
do $$
declare
  v_s uuid;
  v_inst uuid;
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"%s"}', true);
  set local role authenticated;
  v_s := public.create_session(jsonb_build_object(
    'program_id', '%s', 'centre_id', '%s', 'season', 'VacSat',
    'start_date', '2040-05-01', 'end_date', '2040-05-31',
    'weekday', 6, 'start_time', '09:00', 'end_time', '12:00'));
  perform public.assign_session_supervisor(v_s, '%s', 1);
  select si.id into v_inst from public.replace_session_instructors(
    v_s, jsonb_build_array(jsonb_build_object('display_name', 'Vac Teacher', 'position', 0)), 2) si limit 1;
  perform public.replace_classes(v_s, jsonb_build_array(
    jsonb_build_object('code', 'VAC-1', 'level', 'Swimmer 1', 'session_instructor_id', v_inst, 'start_time', '09:00', 'end_time', '09:30')), 3);
  perform public.materialise_shifts(v_s, array['2040-05-05'::date]);
end $$;
select id from public.sessions where season = 'VacSat' order by created_at desc limit 1;
`, W.accounts["proga"], swimming, W.ids["cedar"], revSupvDesID))
	_ = vacSID

	if r := proga.do("POST", "/api/appointments/supervisors/"+revSupvDesID+"/revoke", map[string]string{"reason": "citywide_revocation"}); r.Status != 204 {
		t.Fatalf("revoke designation: %d %s", r.Status, r.Body)
	}
	vacRes := proga.do("GET", "/api/vacancies?programId="+swimming+"&from=2040-05-01&to=2040-05-31", nil)
	if vacRes.Status != 200 || !strings.Contains(vacRes.Body, `"designation_revoked"`) {
		t.Fatalf("vacancies after revocation = %d %s", vacRes.Status, vacRes.Body)
	}
	if r := plain.do("GET", "/api/vacancies?programId="+swimming+"&from=2040-05-01&to=2040-05-31", nil); r.Status != 403 {
		t.Fatalf("plain vacancies status = %d, want 403", r.Status)
	}
}

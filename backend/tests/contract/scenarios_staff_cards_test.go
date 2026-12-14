package contract

import (
	"fmt"
	"strings"
)

const cardsPath = "/api/report-cards"

func staffCardScenarios() []Scenario {
	rest := "/rest/v1/report_cards"
	var all []Scenario

	// GET totals
	totalsRows := `[{"instructor":"Coach Sample","number_of_report_cards":4},{"instructor":null,"number_of_report_cards":null},{"instructor":"Coach Example","number_of_report_cards":2,"internal":"dropped"}]`
	totalsOK := staffOn("GET", rest, 200, totalsRows)
	totals := sreq("GET", cardsPath+"/totals?session=Winter%202027&teamId="+staffTeamID, "")
	all = append(all, staffCommon(staffRoute{"cards_totals", totals, totalsOK, []string{"POST", "PUT"}})...)
	all = append(all,
		sc("cards_totals_success_team", staffAuthed(totalsOK), totals),
		sc("cards_totals_success_no_team_filter", staffAuthed(totalsOK), sreq("GET", cardsPath+"/totals?session=Winter%202027", "")),
		sc("cards_totals_blank_team_ignored_session_not_trimmed", staffAuthed(totalsOK), sreq("GET", cardsPath+"/totals?session=%20Winter%202027%20&teamId=", "")),
		sc("cards_totals_rls_empty", staffAuthed(staffOn("GET", rest, 200, `[]`)), totals),
		sc("cards_totals_upstream_null", staffAuthed(staffOn("GET", rest, 200, `null`)), totals),
		sc("cards_totals_upstream_not_json", staffAuthed(staffOn("GET", rest, 200, `[`)), totals),
		sc("cards_totals_missing_session", staffAuthed(), sreq("GET", cardsPath+"/totals", "")),
		sc("cards_totals_blank_session_is_a_value", staffAuthed(totalsOK), sreq("GET", cardsPath+"/totals?session=%20", "")),
		sc("cards_totals_missing_session_and_no_cookies_unauthorized_wins", noUpstream, anonReq(sreq("GET", cardsPath+"/totals", ""))),
		sc("cards_totals_head", noUpstream, sreq("HEAD", cardsPath+"/totals?session=x", "")),
	)
	all = append(all, staffFailures("cards_totals", totals, nil, "GET", rest)...)

	// POST sync
	del := "DELETE"
	delOK := staffOn(del, rest, 204, "")
	rows := func(team any, extra ...map[string]any) []map[string]any {
		out := []map[string]any{
			{"session": "Winter 2027", "day": "Saturday", "instructor": "Coach Sample", "number_of_report_cards": 2, "team_id": team, "created_by": staffUserID},
			{"session": "Winter 2027", "day": "Saturday", "instructor": "Coach Example", "number_of_report_cards": 1, "team_id": team, "created_by": staffUserID},
		}
		return append(out, extra...)
	}
	insertOK := func(check func([]byte) string) func(*Fake) {
		return staffWrite("POST", rest, 201, "", "", check)
	}
	students := `[{"name":"Sample One","instructor":"Coach Sample"},{"name":"Sample Two","instructor":" Coach Sample "},{"name":"Sample Three","instructor":"Coach Example"}]`
	body := func(team, studs string) string {
		return `{"day":"Saturday","sessionLabel":"Winter 2027","teamId":` + team + `,"students":` + studs + `}`
	}
	sync := sreq("POST", cardsPath+"/sync", body(`"`+staffTeamID+`"`, students))
	okTeam := staffAll(delOK, insertOK(sameRows(rows(staffTeamID), "updated_at")))
	all = append(all, staffCommon(staffRoute{"cards_sync", sync, okTeam, []string{"GET", "PUT"}})...)
	okNull := staffAll(delOK, insertOK(sameRows(rows(nil), "updated_at")))
	all = append(all,
		sc("cards_sync_success_team", staffAuthed(okTeam), sync),
		sc("cards_sync_success_no_team", staffAuthed(okNull), sreq("POST", cardsPath+"/sync", body(`null`, students))),
		sc("cards_sync_team_id_omitted_same_as_null", staffAuthed(okNull), sreq("POST", cardsPath+"/sync", `{"day":"Saturday","sessionLabel":"Winter 2027","students":`+students+`}`)),
		sc("cards_sync_blank_team_id_clears_unscoped_but_inserts_blank_team", staffAuthed(delOK, insertOK(sameRows(rows("  "), "updated_at"))), sreq("POST", cardsPath+"/sync", body(`"  "`, students))),
		sc("cards_sync_client_fields_not_forwarded", staffAuthed(okTeam), sreq("POST", cardsPath+"/sync", `{"created_by":"someone-else","updated_at":"2000-01-01T00:00:00Z","id":"x","day":"Saturday","sessionLabel":"Winter 2027","teamId":"`+staffTeamID+`","students":`+students+`}`)),
		sc("cards_sync_student_extra_fields_ignored_instructor_trimmed_case_sensitive", staffAuthed(delOK, insertOK(sameRows([]map[string]any{
			{"session": "Winter 2027", "day": "Saturday", "instructor": "Coach Sample", "number_of_report_cards": 1, "team_id": nil, "created_by": staffUserID},
			{"session": "Winter 2027", "day": "Saturday", "instructor": "coach sample", "number_of_report_cards": 1, "team_id": nil, "created_by": staffUserID},
		}, "updated_at"))), sreq("POST", cardsPath+"/sync", body(`null`, `[{"instructor":" Coach Sample ","score":9},{"instructor":"coach sample"}]`))),
		sc("cards_sync_missing_day_and_session_still_syncs", staffAuthed(delOK, insertOK(sameRows([]map[string]any{
			{"session": "", "day": "", "instructor": "Coach Sample", "number_of_report_cards": 1, "team_id": nil, "created_by": staffUserID},
		}, "updated_at"))), sreq("POST", cardsPath+"/sync", `{"students":[{"instructor":"Coach Sample"}]}`)),
		sc("cards_sync_empty_students_clears_only", staffAuthed(delOK), sreq("POST", cardsPath+"/sync", body(`"`+staffTeamID+`"`, `[]`))),
		sc("cards_sync_students_null_clears_only", staffAuthed(delOK), sreq("POST", cardsPath+"/sync", body(`null`, `null`))),
		sc("cards_sync_students_omitted_clears_only", staffAuthed(delOK), sreq("POST", cardsPath+"/sync", `{"day":"Saturday","sessionLabel":"Winter 2027"}`)),
		sc("cards_sync_unassigned_student_blocks_before_any_upstream_write", staffAuthed(), sreq("POST", cardsPath+"/sync", body(`null`, `[{"instructor":"Coach Sample"},{"name":"Sample Four"}]`))),
		sc("cards_sync_blank_instructor_blocked", staffAuthed(), sreq("POST", cardsPath+"/sync", body(`null`, `[{"instructor":"   "}]`))),
		sc("cards_sync_non_string_instructor_blocked", staffAuthed(), sreq("POST", cardsPath+"/sync", body(`null`, `[{"instructor":7}]`))),
		sc("cards_sync_null_student_blocked", staffAuthed(), sreq("POST", cardsPath+"/sync", body(`null`, `[null]`))),
		sc("cards_sync_invalid_json", staffAuthed(), sreq("POST", cardsPath+"/sync", `{bad`)),
		sc("cards_sync_empty_body", staffAuthed(), sreq("POST", cardsPath+"/sync", ``)),
		sc("cards_sync_array_body", staffAuthed(), sreq("POST", cardsPath+"/sync", `[]`)),
		sc("cards_sync_null_body_clears_blank_scope", staffAuthed(delOK), sreq("POST", cardsPath+"/sync", `null`)),
		sc("cards_sync_students_wrong_type", staffAuthed(), sreq("POST", cardsPath+"/sync", body(`null`, `{"a":1}`))),
		sc("cards_sync_student_not_object", staffAuthed(), sreq("POST", cardsPath+"/sync", body(`null`, `["Coach Sample"]`))),
		sc("cards_sync_day_wrong_type", staffAuthed(), sreq("POST", cardsPath+"/sync", `{"day":5,"students":[]}`)),
		sc("cards_sync_trailing_data_accepted", staffAuthed(okTeam), sreq("POST", cardsPath+"/sync", body(`"`+staffTeamID+`"`, students)+` {"x":1}`)),
		sc("cards_sync_invalid_body_without_cookies_unauthorized_wins", noUpstream, anonReq(sreq("POST", cardsPath+"/sync", `{bad`))),
		sc("cards_sync_idempotent_replay_clears_then_reinserts_each_time", staffAuthed(okTeam), sync),
		// Partial failure: the clear is not rolled back when the insert fails.
		sc("cards_sync_clear_ok_insert_fails_500_clear_not_rolled_back", staffAuthed(delOK, staffOn("POST", rest, 500, `{"message":"internal error"}`)), sync),
		sc("cards_sync_clear_ok_insert_conflict_409", staffAuthed(delOK, staffOn("POST", rest, 409, `{"code":"23505","message":"duplicate key value violates unique constraint"}`)), sync),
		sc("cards_sync_clear_ok_insert_403", staffAuthed(delOK, staffOn("POST", rest, 403, `{"message":"new row violates row-level security policy"}`)), sync),
		sc("cards_sync_clear_ok_insert_dropped", staffAuthed(delOK, staffDropOn("POST", rest)), sync),
		sc("cards_sync_empty_students_clear_fails_no_insert", staffAuthed(staffOn(del, rest, 500, `{"message":"internal error"}`)), sreq("POST", cardsPath+"/sync", body(`null`, `[]`))),
	)
	replay := sc("cards_sync_replay_after_earlier_sync_same_ops_again", staffAuthed(okTeam), sync)
	replay.Before = []Step{{Request: sync, WantStatus: 200}}
	all = append(all, replay)
	all = append(all, staffFailures("cards_sync_clear", sync, nil, del, rest)...)

	// No batch limit: more than 1 MiB of validly shaped students is accepted.
	var big strings.Builder
	big.WriteString(`[`)
	const bigCount = 24000
	for i := 0; i < bigCount; i++ {
		if i > 0 {
			big.WriteString(",")
		}
		fmt.Fprintf(&big, `{"name":"Sample Swimmer %05d with a long synthetic label","instructor":"Coach %d"}`, i, i%3)
	}
	big.WriteString(`]`)
	bigBody := body(`null`, big.String())
	bigReq := sreq("POST", cardsPath+"/sync", bigBody)
	bigReq.WantBodyLen = len(bigBody)
	var wantBig []map[string]any
	for c := 0; c < 3; c++ {
		wantBig = append(wantBig, map[string]any{"session": "Winter 2027", "day": "Saturday", "instructor": fmt.Sprintf("Coach %d", c), "number_of_report_cards": bigCount / 3, "team_id": nil, "created_by": staffUserID})
	}
	all = append(all, sc("cards_sync_no_batch_limit_over_1MiB_24000_students", staffAuthed(delOK, insertOK(sameRows(wantBig, "updated_at"))), bigReq))
	if len(bigBody) <= 1<<20 {
		panic("staff: big sync body must exceed 1 MiB")
	}
	return all
}

package contract

// staffKind describes session notes or session reports: the two entry types
// share one handler.
type staffKind struct {
	name    string // notes | reports
	list    string // collection path
	table   string // PostgREST table
	key     string // response key for one entry
	listKey string
	rows    string // two realistic rows in non-sorted order
	one     string // one stored row, returned by writes
	// create/update bodies and the exact field maps forwarded upstream
	createBody   string
	createWant   map[string]any
	updateBody   string
	updateWant   map[string]any
	extraEdits   string // editable-field JSON that is the only editable content
	timeKeys     []string
	bigCreate    string // body with a value over 1 MiB
	bigField     string
	wrongTypes   string
	wrongFrag    string
	itemID       string
	partialBody  string
	partialWant  map[string]any
	nullBody     string
	nullWant     map[string]any
	onlyNonEdit  string
	createOnlySI map[string]any
}

const staffAuthorJSON = `{"first_name":"Sam","last_name":"Sample","email":"sam@example.test"}`
const staffSessionJSON = `{"session_day":"Saturday","session_season":"winter","session_year":2027,"start_date":"2027-01-09","location":"Pool A"}`

var staffNotesKind = staffKind{
	name: "notes", list: "/api/session-notes", table: "session_notes", key: "note", listKey: "notes", itemID: staffNoteID,
	rows: `[{"id":"30000000-0000-4000-8000-000000000002","session_id":"` + staffSessionID + `","created_by":"` + staffMemberID + `","created_at":"2026-12-01T09:00:00Z","note_type":"incident","text":"Synthetic follow-up about Sample Swimmer","employee_name":null,"done":true,"author":null,"session":null,"extra_column":"dropped-by-handler"},` +
		`{"id":"` + staffNoteID + `","session_id":"` + staffSessionID + `","created_by":"` + staffUserID + `","created_at":"2026-12-03T09:00:00Z","note_type":"general","text":"Synthetic note about Sample Swimmer","employee_name":"Coach Sample","done":false,"author":` + staffAuthorJSON + `,"session":` + staffSessionJSON + `}]`,
	one:        `{"id":"` + staffNoteID + `","session_id":"` + staffSessionID + `","created_by":"` + staffUserID + `","created_at":"2026-12-03T09:00:00Z","note_type":"general","text":"Synthetic note about Sample Swimmer","employee_name":"Coach Sample","done":false}`,
	createBody: `{"session_id":"` + staffSessionID + `","note_type":"general","text":"Synthetic note about Sample Swimmer","employee_name":"Coach Sample","done":false}`,
	createWant: map[string]any{"session_id": staffSessionID, "note_type": "general", "text": "Synthetic note about Sample Swimmer", "employee_name": "Coach Sample", "done": false, "created_by": staffUserID},
	updateBody: `{"text":"Edited synthetic note","employee_name":"Coach Example","done":true}`,
	updateWant: map[string]any{"text": "Edited synthetic note", "employee_name": "Coach Example", "done": true},
	extraEdits: `"text":"x"`, bigField: "text",
	wrongTypes: `{"session_id":"` + staffSessionID + `","text":123,"done":"yes","employee_name":["a"]}`, wrongFrag: `"text":123`,
	partialBody: `{"done":true}`, partialWant: map[string]any{"done": true},
	nullBody: `{"employee_name":null}`, nullWant: map[string]any{"employee_name": nil},
	onlyNonEdit:  `{"session_id":"` + staffSessionID + `","note_type":"general","created_by":"x"}`,
	createOnlySI: map[string]any{"session_id": staffSessionID, "created_by": staffUserID},
}

var staffReportsKind = staffKind{
	name: "reports", list: "/api/session-reports", table: "session_reports", key: "report", listKey: "reports", itemID: staffReportID,
	timeKeys: []string{"updated_at"},
	rows: `[{"id":"40000000-0000-4000-8000-000000000002","session_id":"` + staffSessionID + `","created_by":"` + staffMemberID + `","created_at":"2026-11-01T09:00:00Z","updated_at":"2026-11-02T09:00:00Z","title":"Older synthetic report","report_data":{},"author":null,"session":null,"extra_column":"dropped-by-handler"},` +
		`{"id":"` + staffReportID + `","session_id":"` + staffSessionID + `","created_by":"` + staffUserID + `","created_at":"2026-12-01T09:00:00Z","updated_at":"2026-12-04T09:00:00Z","title":"Synthetic report","report_data":{"sections":[{"name":"Sample Swimmer","score":3}]},"author":` + staffAuthorJSON + `,"session":` + staffSessionJSON + `}]`,
	one:        `{"id":"` + staffReportID + `","session_id":"` + staffSessionID + `","created_by":"` + staffUserID + `","created_at":"2026-12-01T09:00:00Z","updated_at":"2026-12-04T09:00:00Z","title":"Synthetic report","report_data":{"sections":[{"name":"Sample Swimmer","score":3}]}}`,
	createBody: `{"session_id":"` + staffSessionID + `","title":"Synthetic report","report_data":{"sections":[{"name":"Sample Swimmer","score":3}]}}`,
	createWant: map[string]any{"session_id": staffSessionID, "title": "Synthetic report", "report_data": map[string]any{"sections": []any{map[string]any{"name": "Sample Swimmer", "score": 3}}}, "created_by": staffUserID},
	updateBody: `{"title":"Edited synthetic report","report_data":{"sections":[]}}`,
	updateWant: map[string]any{"title": "Edited synthetic report", "report_data": map[string]any{"sections": []any{}}},
	extraEdits: `"title":"x"`, bigField: "report_data",
	wrongTypes: `{"session_id":"` + staffSessionID + `","title":123,"report_data":"not-an-object"}`, wrongFrag: `"title":123`,
	partialBody: `{"title":"Only title"}`, partialWant: map[string]any{"title": "Only title"},
	nullBody: `{"report_data":null}`, nullWant: map[string]any{"report_data": nil},
	onlyNonEdit:  `{"session_id":"` + staffSessionID + `","created_by":"x","updated_at":"2000-01-01T00:00:00Z"}`,
	createOnlySI: map[string]any{"session_id": staffSessionID, "created_by": staffUserID},
}

func (k staffKind) rest() string { return "/rest/v1/" + k.table }

const staffSessionsRows = `[` +
	`{"id":"50000000-0000-4000-8000-000000000001","session_season":"Winter","session_year":2027,"start_date":"2027-01-09"},` +
	`{"id":"50000000-0000-4000-8000-000000000002","session_season":" winter ","session_year":null,"start_date":"2027-02-06"},` +
	`{"id":"50000000-0000-4000-8000-000000000003","session_season":"Spring","session_year":2027,"start_date":"2027-04-10"},` +
	`{"id":"50000000-0000-4000-8000-000000000004","session_season":"winter","session_year":2026,"start_date":"2026-01-10"},` +
	`{"id":"50000000-0000-4000-8000-000000000005","session_season":"winter","session_year":null,"start_date":"not-a-date"},` +
	`{"id":"50000000-0000-4000-8000-000000000006","session_season":null,"session_year":2027,"start_date":null}]`

func staffTeamScope(sessions string, teams string, members string) func(*Fake) {
	return staffAll(
		staffOn("GET", "/rest/v1/sessions", 200, sessions),
		staffOn("GET", "/rest/v1/teams", 200, teams),
		staffOn("GET", "/rest/v1/team_members", 200, members),
	)
}

func staffListScenarios(k staffKind) []Scenario {
	p := "list_" + k.name + "_"
	listOK := staffOn("GET", k.rest(), 200, k.rows)
	bySession := sreq("GET", k.list+"?sessionId="+staffSessionID, "")
	teamQ := "?teamId=" + staffTeamID + "&season=Winter&year=2027"
	byTeam := sreq("GET", k.list+teamQ, "")
	teamsRow := `[{"owner_id":"` + staffOwnerID + `"}]`
	membersRows := `[{"user_id":"` + staffMemberID + `"},{"user_id":"` + staffOwnerID + `"},{"user_id":""}]`
	full := staffTeamScope(staffSessionsRows, teamsRow, membersRows)
	fullPlusList := staffAll(full, listOK)

	var all []Scenario
	all = append(all, staffCommon(staffRoute{p + "route", bySession, listOK, []string{"PUT"}})...)
	// The common set above uses the session scope; probe HEAD as well.
	head := bySession
	head.Method = "HEAD"
	all = append(all,
		sc(p+"wrong_verb_head", noUpstream, head),
		sc(p+"session_scope_success", staffAuthed(listOK), bySession),
		sc(p+"session_scope_id_trimmed_and_unescaped", staffAuthed(listOK), sreq("GET", k.list+"?sessionId=%20a%2Cb%20&unknown=1", "")),
		sc(p+"session_scope_rls_empty", staffAuthed(staffOn("GET", k.rest(), 200, `[]`)), bySession),
		sc(p+"session_scope_upstream_null", staffAuthed(staffOn("GET", k.rest(), 200, `null`)), bySession),
		sc(p+"session_scope_upstream_not_json", staffAuthed(staffOn("GET", k.rest(), 200, `{`)), bySession),
		sc(p+"team_scope_success", staffAuthed(fullPlusList), byTeam),
		sc(p+"team_scope_season_case_insensitive", staffAuthed(fullPlusList), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=%20WINTER%20&year=2027", "")),
		sc(p+"team_scope_no_session_in_season_empty_without_more_calls", staffAuthed(staffOn("GET", "/rest/v1/sessions", 200, `[]`)), byTeam),
		sc(p+"team_scope_no_session_matches_year_empty", staffAuthed(staffOn("GET", "/rest/v1/sessions", 200, staffSessionsRows)), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=Summer&year=2027", "")),
		sc(p+"team_scope_no_team_or_member_authors_empty", staffAuthed(staffTeamScope(staffSessionsRows, `[]`, `[]`)), byTeam),
		sc(p+"team_scope_owner_without_id_members_only", staffAuthed(staffTeamScope(staffSessionsRows, `[{"owner_id":""}]`, `[{"user_id":"`+staffMemberID+`"}]`), listOK), byTeam),
		sc(p+"team_scope_sessions_403", staffAuthed(staffOn("GET", "/rest/v1/sessions", 403, `{"message":"permission denied"}`)), byTeam),
		sc(p+"team_scope_sessions_401", staffAuthed(staffOn("GET", "/rest/v1/sessions", 401, `{"message":"JWT expired"}`)), byTeam),
		sc(p+"team_scope_sessions_500", staffAuthed(staffOn("GET", "/rest/v1/sessions", 500, `{"message":"internal error"}`)), byTeam),
		sc(p+"team_scope_teams_403", staffAuthed(staffOn("GET", "/rest/v1/sessions", 200, staffSessionsRows), staffOn("GET", "/rest/v1/teams", 403, `{"message":"permission denied"}`)), byTeam),
		sc(p+"team_scope_members_500", staffAuthed(staffOn("GET", "/rest/v1/sessions", 200, staffSessionsRows), staffOn("GET", "/rest/v1/teams", 200, teamsRow), staffOn("GET", "/rest/v1/team_members", 500, `{"message":"internal error"}`)), byTeam),
		sc(p+"team_scope_sessions_dropped", staffAuthed(staffDropOn("GET", "/rest/v1/sessions")), byTeam),
		// parameter validation (cookie present, nothing reaches upstream)
		sc(p+"params_none", staffAuthed(), sreq("GET", k.list, "")),
		sc(p+"params_blank_session_id", staffAuthed(), sreq("GET", k.list+"?sessionId=%20%20", "")),
		sc(p+"params_session_and_team_together", staffAuthed(), sreq("GET", k.list+"?sessionId="+staffSessionID+"&teamId="+staffTeamID+"&season=Winter&year=2027", "")),
		sc(p+"params_team_without_season", staffAuthed(), sreq("GET", k.list+"?teamId="+staffTeamID+"&year=2027", "")),
		sc(p+"params_team_without_year", staffAuthed(), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=Winter", "")),
		sc(p+"params_year_not_a_number", staffAuthed(), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=Winter&year=abc", "")),
		sc(p+"params_year_zero", staffAuthed(), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=Winter&year=0", "")),
		sc(p+"params_year_negative", staffAuthed(), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=Winter&year=-2027", "")),
		sc(p+"params_season_blank", staffAuthed(), sreq("GET", k.list+"?teamId="+staffTeamID+"&season=%20&year=2027", "")),
		sc(p+"params_team_id_blank_with_season_and_year", staffAuthed(), sreq("GET", k.list+"?teamId=%20&season=Winter&year=2027", "")),
		sc(p+"params_invalid_and_no_cookies_unauthorized_wins", noUpstream, anonReq(sreq("GET", k.list, ""))),
		sc(p+"params_valid_and_no_cookies", noUpstream, anonReq(bySession)),
	)
	all = append(all, staffFailures(p+"session_scope", bySession, nil, "GET", k.rest())...)
	all = append(all, staffFailures(p+"team_scope", byTeam, full, "GET", k.rest())...)
	return all
}

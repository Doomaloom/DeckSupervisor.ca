package contract

import (
	"fmt"
	"strings"
)

func init() { registerFamily("imports", importsScenarios) }

func importsScenarios() []Scenario {
	var all []Scenario
	all = append(all, impAnalyzeGuestScenarios()...)
	all = append(all, impAnalyzeFileScenarios()...)
	all = append(all, impAnalyzeSignedInScenarios()...)
	all = append(all, impAnalyzeSizeScenarios()...)
	all = append(all, impWrongVerbs("csv", impAnalyzePath, false, "GET", "PUT", "DELETE", "PATCH", "HEAD")...)
	all = append(all, impPlannerScenarios()...)
	all = append(all, impPlannerSizeScenarios()...)
	all = append(all, impPlannerWrongVerbs()...)
	all = append(all, impRosterScenarios()...)
	all = append(all, impInstructorScenarios()...)
	return all
}

// ---- POST /api/analyzeCSV ----

const impAnalyzePath = "/api/analyzeCSV"

// impCSV builds the request for a CSV upload with the given parts.
func impCSV(signedIn bool, parts ...impPart) Request {
	return impUploadReq(impAnalyzePath, impMultipart(parts...), signedIn)
}

func impCSVOf(data string, signedIn bool) Request {
	return impCSV(signedIn, impFile("csv_file", "roster.csv", data))
}

func impAnalyzeGuestScenarios() []Scenario {
	guest := func(name string, parts ...impPart) Scenario {
		return impSc(name, noUpstream, impCSV(false, parts...))
	}
	roster := impSampleRoster()
	file := func(data string) impPart { return impFile("csv_file", "roster.csv", data) }
	return []Scenario{
		guest("imports_csv_guest_success", file(roster)),
		guest("imports_csv_guest_day_fallback_fills_blank_day", file(strings.Replace(roster, ",Monday,", ",,", -1)), impField("day", "Tuesday")),
		guest("imports_csv_guest_blank_day_without_fallback_skips_rows", file(strings.Replace(roster, ",Monday,", ",,", -1))),
		guest("imports_csv_guest_term_and_team_fields_only_echoed", file(roster), impField("termSeason", " winter "), impField("termYear", "2031"), impField("teamId", " "+impTeamID+" "), impField("day", " Tuesday ")),
		guest("imports_csv_guest_term_year_not_a_number_is_zero", file(roster), impField("termSeason", "Fall"), impField("termYear", "twenty")),
		guest("imports_csv_guest_term_year_negative_is_zero", file(roster), impField("termYear", "-5")),
		guest("imports_csv_guest_filename_directory_stripped", impFile("csv_file", "../../etc/roster copy.csv", roster)),
		guest("imports_csv_guest_filename_whitespace_only", impFile("csv_file", "  ", roster)),
		guest("imports_csv_guest_waitlist_and_unknown_status", file(impRosterHeader+
			impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 3, impStudent{"Avery Adams", "Waiting", "555-0101", "5"})+
			impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 3, impStudent{"Blair Brown", "Cancelled", "555-0102", "6"})+
			impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 3, impStudent{"Casey Chen", "Booked", "555-0103", "7"}))),
		guest("imports_csv_guest_student_name_last_first_reordered", file(impRosterHeader+
			impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 1, impStudent{`"Adams, Avery"`, "Booked", "555-0101", "5"}))),
		guest("imports_csv_guest_event_id_leading_zeros_normalised", file(strings.Replace(roster, "90001", "0090001", -1))),
		guest("imports_csv_guest_unparseable_time_rows_skipped", file(impRosterHeader+
			"90001,Splash 1,Test Pool,Monday,not a time,From 2026-09-14 to 2026-12-07,Avery Adams,Booked,555-0101,5,1,8\n")),
		guest("imports_csv_guest_alternate_column_names", file("Event ID,Service Name,Location,Day Of The Week,Time,Schedule,Attendee Name,Attendee Status,Attendee Phone,Age,Booked\n"+
			"90001,Splash 1,Test Pool,Monday,2026-09-14 7:00 AM - 2026-09-14 7:30 AM,From 2026-09-14 to 2026-12-07,Avery Adams,Booked,555-0101,5,1\n")),
		guest("imports_csv_guest_summer_weekday_session_becomes_mini_session", file(impRosterHeader+
			"90001,Splash 1,Test Pool,Mo Tu We Th Fr,2026-07-06 9:00 AM - 2026-07-06 9:30 AM,From 2026-07-06 to 2026-07-17,Avery Adams,Booked,555-0101,5,1,8\n")),
	}
}

func impAnalyzeFileScenarios() []Scenario {
	roster := impSampleRoster()
	guest := func(name string, parts ...impPart) Scenario {
		return impSc(name, noUpstream, impCSV(false, parts...))
	}
	file := func(data string) impPart { return impFile("csv_file", "roster.csv", data) }
	crlf := strings.ReplaceAll(roster, "\n", "\r\n")
	longName := strings.Repeat("Longname", 1250) // 10000 bytes
	nonUTF8 := strings.Replace(roster, "Avery Adams", "Ren\xe9e Adams", 1)
	list := []Scenario{
		// the multipart envelope
		impSc("imports_csv_no_multipart_body_json", noUpstream, impWithHeader(impReq("POST", impAnalyzePath, `{"csv_file":"x"}`), "Content-Type", "application/json")),
		impSc("imports_csv_no_body_no_content_type", noUpstream, impAnon("POST", impAnalyzePath, "")),
		impSc("imports_csv_multipart_without_boundary_parameter", noUpstream, impWithHeader(impUploadReq(impAnalyzePath, impMultipart(file(roster)), false), "Content-Type", "multipart/form-data")),
		impSc("imports_csv_multipart_truncated_before_closing_boundary", noUpstream, impUploadReq(impAnalyzePath, strings.TrimSuffix(impMultipart(file(roster)), "--"+impBoundary+"--\r\n")[:len(impMultipart(file(roster)))-60], false)),
		impSc("imports_csv_malformed_multipart_with_cookies_fails_before_auth", noUpstream, impWithHeader(impReq("POST", impAnalyzePath, "not multipart"), "Content-Type", impMultipartType)),
		// the file part
		guest("imports_csv_wrong_field_name_file", impFile("file", "roster.csv", roster)),
		guest("imports_csv_wrong_field_name_camel_case", impFile("csvFile", "roster.csv", roster)),
		guest("imports_csv_planner_field_names_not_accepted", impFile("activity_summary_file", "a.csv", roster), impFile("roster_file", "r.csv", roster)),
		guest("imports_csv_no_file_only_fields", impField("day", "Monday")),
		guest("imports_csv_file_sent_as_plain_form_value", impField("csv_file", roster)),
		guest("imports_csv_duplicate_csv_file_first_wins", file(roster), impFile("csv_file", "second.csv", "garbage")),
		guest("imports_csv_extra_files_ignored", file(roster), impFile("extra_file", "other.csv", "ignored")),
		guest("imports_csv_content_type_octet_stream_accepted", impPart{Name: "csv_file", Filename: "roster.csv", Type: "application/octet-stream", Data: roster}),
		guest("imports_csv_content_type_missing_accepted", impPart{Name: "csv_file", Filename: "roster.csv", Data: roster}),
		guest("imports_csv_content_type_image_png_accepted", impPart{Name: "csv_file", Filename: "roster.csv", Type: "image/png", Data: roster}),
		guest("imports_csv_xlsx_extension_with_csv_content_accepted", impFile("csv_file", "roster.xlsx", roster)),
		// file content
		guest("imports_csv_empty_file", file("")),
		guest("imports_csv_whitespace_only_file", file("\n  \r\n \t\n")),
		guest("imports_csv_bom_only_file", file("\xEF\xBB\xBF")),
		guest("imports_csv_header_only", file(impRosterHeader)),
		guest("imports_csv_header_only_without_newline", file(strings.TrimSuffix(impRosterHeader, "\n"))),
		guest("imports_csv_missing_event_time_column", file("ServiceName,EventID,AttendeeName\nSplash 1,123,Avery Adams\n")),
		guest("imports_csv_missing_event_id_column", file("ServiceName,EventTime,AttendeeName\nSplash 1,2026-09-14 7:00 AM - 2026-09-14 7:30 AM,Avery Adams\n")),
		guest("imports_csv_missing_both_required_columns", file("ServiceName,AttendeeName\nSplash 1,Avery Adams\n")),
		guest("imports_csv_binary_with_nul_byte", file("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")),
		guest("imports_csv_truncated_xlsx_zip_header", file("PK\x03\x04\x14\x00\x06\x00\x08\x00\x00\x00!\x00[Content_Types].xml")),
		guest("imports_csv_binary_without_nul_in_first_kilobyte", file(strings.Repeat("\xff\xfe\xfd", 40)+"\n"+strings.Repeat("\x80", 40)+"\n")),
		guest("imports_csv_nul_after_first_kilobyte_not_detected", file(roster+strings.Repeat("\n", 1100)+"\x00")),
		guest("imports_csv_bom_prefix_accepted", file("\xEF\xBB\xBF"+roster)),
		guest("imports_csv_crlf_line_endings", file(crlf)),
		guest("imports_csv_bom_and_crlf", file("\xEF\xBB\xBF"+crlf)),
		guest("imports_csv_cr_only_line_endings", file(strings.ReplaceAll(roster, "\n", "\r"))),
		guest("imports_csv_no_trailing_newline", file(strings.TrimSuffix(roster, "\n"))),
		guest("imports_csv_blank_lines_between_rows", file(strings.ReplaceAll(roster, "\n", "\n\n"))),
		guest("imports_csv_duplicate_attendee_rows_both_kept", file(roster+impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 2, impStudent{"Avery Adams", "Booked", "555-0101", "5"}))),
		guest("imports_csv_unknown_columns_ignored", file("Notes,"+strings.Replace(impRosterHeader, "\n", ",InternalCode\n", 1)+"hello,"+strings.TrimSuffix(strings.SplitN(roster, "\n", 3)[1], "\n")+",secret\n")),
		guest("imports_csv_formula_looking_cells_kept_verbatim", file(impRosterHeader+impRosterRow("90001", "=1+1", "Test Pool", "7:00 AM", "7:30 AM", 1, impStudent{"=1+1", "Booked", "+555-0101", "@SUM(A1)"}))),
		guest("imports_csv_very_long_cell_10000_bytes", file(strings.Replace(roster, "Avery Adams", longName, 1))),
		guest("imports_csv_non_utf8_bytes_in_name", file(nonUTF8)),
		guest("imports_csv_utf8_names_and_quoted_commas", file(impRosterHeader+impRosterRow("90001", `"Splash 1, Morning"`, "Test Pool", "7:00 AM", "7:30 AM", 1, impStudent{"Zoë Müller", "Booked", "555-0101", "5"}))),
		guest("imports_csv_unterminated_quote_is_csv_error", file(impRosterHeader+"90001,\"Splash 1,Test Pool,Monday,x,y,z,Booked,555-0101,5,1,8\n")),
		guest("imports_csv_ragged_rows_are_a_csv_error", file(impRosterHeader+"90001,Splash 1\n")),
		guest("imports_csv_semicolon_delimited_header_is_one_column", file(strings.ReplaceAll(impRosterHeader, ",", ";"))),
		guest("imports_csv_tab_delimited_has_no_required_columns", file(strings.ReplaceAll(roster, ",", "\t"))),
	}
	return list
}

// ---- signed-in callers ----

func impSessionRow(id, owner, location, sources, start, end string) string {
	return fmt.Sprintf(`{"id":%q,"team_id":null,"created_by":%q,"session_day":"Mo","session_season":"Fall","session_year":2026,"start_date":"2026-09-14","end_date":"2026-12-07","location":%s,"source_locations":%s,"session_start_time24":%s,"session_end_time24":%s,"instructors":[{"name":"Instructor One"}],"updated_at":"2026-09-01T10:00:00Z"}`,
		id, owner, location, sources, start, end)
}

const (
	impOwnSessionID    = "00000000-0000-4000-8000-0000000000a2"
	impSharedSessionID = "00000000-0000-4000-8000-0000000000a3"
)

func impAnalyzeSignedInScenarios() []Scenario {
	roster := impSampleRoster()
	up := func(acct string, extra ...func(*Fake)) func(*Fake) {
		return impUp(append([]func(*Fake){impAuth, impProfile(acct)}, extra...)...)
	}
	assignments := impRest("GET", "request_assignments", 200, `[{"event_id":"90001","term":"Fall 2026","location":"Test Pool","instructor":"Ivy Instructor"},{"event_id":"0090002","term":"Fall 2026","location":"Test Pool","instructor":"Pat Peer"},{"event_id":"90002","term":"Fall 2026","location":"Other Pool","instructor":"Someone Else"},{"event_id":"90001","term":"Winter 2027","location":"Test Pool","instructor":"Winter Person"}]`)
	ambiguous := impRest("GET", "request_assignments", 200, `[{"event_id":"90001","term":"Fall 2026","location":"Test Pool","instructor":"Ivy Instructor"},{"event_id":"90001","term":"Fall 2026","location":"Test Pool","instructor":"Pat Peer"},{"event_id":"90002","term":"Fall 2026","location":"Test Pool","instructor":"Pat Peer"}]`)
	noAssignments := impRest("GET", "request_assignments", 200, `[]`)
	ownSessions := impRest("GET", "sessions", 200, `[`+impSessionRow(impOwnSessionID, impUserID, `"Test Pool"`, `["Test Pool"]`, `"07:00"`, `"08:00"`)+`]`)
	noSessions := impRest("GET", "sessions", 200, `[]`)
	noShares := impShares(`[]`)
	shares := impShares(`[{"sessions":` + impSessionRow(impSharedSessionID, impOtherID, `"Test Pool"`, `[]`, `null`, `null`) + `},{"sessions":null},{"sessions":{"id":"  "}}]`)
	req := impCSVOf(roster, true)
	reqWithTeam := impCSV(true, impFile("csv_file", "roster.csv", roster), impField("teamId", impTeamID))
	reqWithTerm := impCSV(true, impFile("csv_file", "roster.csv", roster), impField("teamId", impTeamID), impField("termSeason", "fall"), impField("termYear", "2026"))
	reqWinter := impCSV(true, impFile("csv_file", "roster.csv", roster), impField("teamId", impTeamID), impField("termSeason", "Winter"), impField("termYear", "2027"))
	teamSessions := impRest("GET", "sessions", 200, `[`+impSessionRow(impOwnSessionID, impOtherID, `"Test Pool"`, `["Test Pool"]`, `"07:00"`, `"08:00"`)+`]`)

	list := []Scenario{
		impSc("imports_csv_part_time_success_matches_own_session", up("part_time", assignments, ownSessions, noShares), req),
		impSc("imports_csv_part_time_no_match_no_assignments", up("part_time", noAssignments, noSessions, noShares), req),
		impSc("imports_csv_part_time_matches_shared_session", up("part_time", noAssignments, noSessions, shares), req),
		impSc("imports_csv_part_time_own_and_shared_both_scoped", up("part_time", noAssignments, ownSessions, shares), req),
		impSc("imports_csv_part_time_ambiguous_instructor_warns_and_skips", up("part_time", ambiguous, noSessions, noShares), req),
		impSc("imports_csv_part_time_term_fields_do_not_filter", up("part_time", noAssignments, noSessions, noShares), reqWinter),
		impSc("imports_csv_part_time_team_id_ignored_for_sessions_query", up("part_time", noAssignments, noSessions, noShares), reqWithTeam),
		impSc("imports_csv_full_time_missing_team_id_is_400", up("full_time"), req),
		impSc("imports_csv_full_time_blank_team_id_is_400", up("full_time"), impCSV(true, impFile("csv_file", "roster.csv", roster), impField("teamId", "   "))),
		impSc("imports_csv_full_time_success_team_scope", up("full_time", assignments, teamSessions), reqWithTeam),
		impSc("imports_csv_full_time_term_filter_keeps_matching_term", up("full_time", assignments, teamSessions), reqWithTerm),
		impSc("imports_csv_full_time_term_filter_drops_other_term", up("full_time", assignments, teamSessions), reqWinter),
		impSc("imports_csv_full_time_term_without_year_not_filtered", up("full_time", assignments, teamSessions), impCSV(true, impFile("csv_file", "roster.csv", roster), impField("teamId", impTeamID), impField("termSeason", "Winter"))),
		impSc("imports_csv_unknown_account_type_scope_is_echoed", up("admin", noAssignments, noSessions, noShares), req),
		impSc("imports_csv_blank_account_type_reports_guest_scope_but_calls_upstream", up("", noAssignments, noSessions, noShares), req),
		impSc("imports_csv_profile_created_on_first_use", impUp(impAuth, impProfileCreatedOnFirstUse("part_time"), noAssignments, noSessions, noShares), req),
		impSc("imports_csv_no_extracted_sessions_skips_assignment_lookup", up("part_time", noSessions, noShares), impCSV(true, impFile("csv_file", "roster.csv", impRosterHeader+"90001,Splash 1,Test Pool,Monday,not a time,x,Avery Adams,Booked,555-0101,5,1,8\n"))),
		// who is the caller
		impSc("imports_csv_session_refused_falls_back_to_guest", providerRefuses, req),
		impSc("imports_csv_auth_outage_falls_back_to_guest", providerOutage, req),
		impWithEnv(impSc("imports_csv_config_missing_falls_back_to_guest", noUpstream, req), "SUPABASE_URL", ""),
		impSc("imports_csv_bearer_header_ignored_guest", noUpstream, impWithHeader(impCSVOf(roster, false), "Authorization", "Bearer {{VAR:ACCESS}}")),
		impSc("imports_csv_access_cookie_only_is_signed_in", up("part_time", noAssignments, noSessions, noShares), func() Request {
			r := req
			r.Header = map[string]string{"Cookie": "decksupervisor_access_token={{VAR:ACCESS}}", "Content-Type": impMultipartType}
			return r
		}()),
		impSc("imports_csv_refresh_cookie_only_is_signed_in_internally", impUp(impRefreshing, impProfile("part_time"), noAssignments, noSessions, noShares), func() Request {
			r := req
			r.Header = map[string]string{"Cookie": "decksupervisor_refresh_token={{VAR:REFRESH}}", "Content-Type": impMultipartType}
			return r
		}()),
		impRefreshScenario("imports_csv_internal_refresh_sets_no_cookies", impUp(impProfile("part_time"), assignments, ownSessions, noShares), req),
		// which error wins
		impSc("imports_csv_signed_in_without_file_checks_profile_first", up("part_time"), impCSV(true, impField("day", "Monday"))),
		impSc("imports_csv_signed_in_full_time_without_file_is_no_file", up("full_time"), impCSV(true)),
		impSc("imports_csv_signed_in_bad_file_is_400_after_profile", up("part_time"), impCSVOf("", true)),
		impSc("imports_csv_signed_in_full_time_missing_team_beats_bad_file", up("full_time"), impCSVOf("", true)),
		impSc("imports_csv_signed_in_malformed_multipart_never_calls_upstream", noUpstream, impWithHeader(impReq("POST", impAnalyzePath, "junk"), "Content-Type", impMultipartType)),
	}
	// failures of each upstream call a signed-in caller triggers
	list = append(list, impFailureScenarios("imports_csv_profile_lookup", impAuth, "GET", "/rest/v1/profiles", req)...)
	list = append(list, impSc("imports_csv_profile_insert_fails", impUp(impAuth, impRest("GET", "profiles", 200, `[]`), impRest("POST", "profiles", 403, `{"message":"new row violates row-level security policy for table \"profiles\""}`)), req))
	list = append(list, impSc("imports_csv_profile_still_missing_after_insert", impUp(impAuth, impRest("GET", "profiles", 200, `[]`), impRest("POST", "profiles", 201, ``)), req))
	list = append(list, impFailureScenarios("imports_csv_assignments", up("part_time"), "GET", "/rest/v1/request_assignments", req)...)
	list = append(list, impFailureScenarios("imports_csv_sessions", up("part_time", noAssignments), "GET", "/rest/v1/sessions", req)...)
	list = append(list, impFailureScenarios("imports_csv_shares", up("part_time", noAssignments, noSessions, impTodayVar), "GET", "/rest/v1/session_shares", req)...)
	list = append(list, impFailureScenarios("imports_csv_team_sessions", up("full_time", noAssignments), "GET", "/rest/v1/sessions", reqWithTeam)...)
	return list
}

// ---- size matrix: 32 MiB for the entire multipart body ----

const impMultipartLimit = 32 << 20

func impAnalyzeSizeScenarios() []Scenario {
	sized := func(name string, total int) Scenario {
		body := impSizedMultipart(total, impFile("csv_file", "roster.csv", impSampleRoster()))
		s := impSc(name, noUpstream, impUploadReq(impAnalyzePath, body, false))
		s.Request.WantBodyLen = total
		return s
	}
	return []Scenario{
		sized("imports_csv_body_1mib_accepted", 1<<20),
		sized("imports_csv_body_32mib_minus_1", impMultipartLimit-1),
		sized("imports_csv_body_32mib_exactly", impMultipartLimit),
		sized("imports_csv_body_32mib_plus_1", impMultipartLimit+1),
		sized("imports_csv_body_33mib", impMultipartLimit+(1<<20)),
		impSc("imports_csv_signed_in_oversized_body_is_400_before_auth", noUpstream, func() Request {
			r := impUploadReq(impAnalyzePath, impSizedMultipart(impMultipartLimit+1, impFile("csv_file", "roster.csv", impSampleRoster())), true)
			r.WantBodyLen = impMultipartLimit + 1
			return r
		}()),
	}
}

// impWrongVerbs builds the wrong-verb probes of one path through the
// production-shaped handler. The custom roster handlers read
// CUSTOM_ROSTER_PEPPER first, so those probes run with it set.
func impWrongVerbs(slug, path string, pepper bool, methods ...string) []Scenario {
	var list []Scenario
	for _, m := range methods {
		name := "imports_" + slug + "_wrong_verb_" + strings.ToLower(m)
		req := Request{Method: m, Path: path}
		if pepper {
			list = append(list, impRosterSc(name, noUpstream, req))
		} else {
			list = append(list, impSc(name, noUpstream, req))
		}
	}
	return list
}

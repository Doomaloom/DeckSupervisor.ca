package contract

import (
	"fmt"
	"regexp"
	"strings"
	"time"
)

// ---- POST /api/session-planner/analyze ----

const impPlannerPath = "/api/session-planner/analyze"

// importedAt is the wall clock at import time.
var impImportedGen = Gen{Name: "imported_at", Find: regexp.MustCompile(`"importedAt":"([^"]*)"`)}

var impImportedRules = map[string]GenRule{
	"imported_at": {
		Pattern: `\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z`,
		Check: func(value string, w Window) error {
			at, err := time.Parse(time.RFC3339, value)
			if err != nil {
				return err
			}
			if at.Before(w.Start.Add(-2*time.Second)) || at.After(w.End.Add(2*time.Second)) {
				return fmt.Errorf("importedAt %s outside the request window", value)
			}
			return nil
		},
	},
}

func impWithImportedAt(s Scenario) Scenario {
	s.Gen, s.Rules = []Gen{impImportedGen}, impImportedRules
	return s
}

func impPlannerReq(signedIn bool, parts ...impPart) Request {
	return impUploadReq(impPlannerPath, impMultipart(parts...), signedIn)
}

func impPlannerParts(activity, roster string) []impPart {
	return []impPart{impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", roster)}
}

func impPlannerScenarios() []Scenario {
	activity, roster := impSamplePlannerActivity(), impSamplePlannerRoster()
	ok := func(name string, activity, roster string) Scenario {
		return impWithImportedAt(impSc(name, noUpstream, impPlannerReq(false, impPlannerParts(activity, roster)...)))
	}
	bad := func(name string, parts ...impPart) Scenario {
		return impSc(name, noUpstream, impPlannerReq(false, parts...))
	}
	act := func(rows ...map[string]string) string { return impActivityCSV(rows...) }
	ros := func(rows ...map[string]string) string { return impPlannerRosterCSV(rows...) }
	a1 := impActivityRow("00450001", "Splash 1", "Test Pool", "2026-09-14 04:00 PM", "2026-12-07 04:30 PM", "Mo", 2, 0)
	r1 := impPlannerRosterRow("00450001", "Splash 1", "Mo", "04:00 PM - 04:30 PM", "Test Pool", 2, "Avery Adams", "Booked", "555-0101", "avery@example.test")
	with := func(m map[string]string, kv ...string) map[string]string {
		out := map[string]string{}
		for k, v := range m {
			out[k] = v
		}
		for i := 0; i+1 < len(kv); i += 2 {
			out[kv[i]] = kv[i+1]
		}
		return out
	}
	crlf := func(s string) string { return strings.ReplaceAll(s, "\n", "\r\n") }
	headerOf := func(h []string) string { return strings.Join(h, ",") + "\n" }
	renamed := func(h []string, i int, name string) []string {
		out := append([]string(nil), h...)
		out[i] = name
		return out
	}

	list := []Scenario{
		ok("imports_planner_success_matched_activity_only_and_roster_only", activity, roster),
		ok("imports_planner_success_without_cookies_is_public", activity, roster),
		impWithImportedAt(impSc("imports_planner_signed_in_caller_makes_no_upstream_calls", noUpstream, impPlannerReq(true, impPlannerParts(activity, roster)...))),
		impWithImportedAt(impSc("imports_planner_refused_session_is_ignored", providerRefuses, impPlannerReq(true, impPlannerParts(activity, roster)...))),
		ok("imports_planner_bom_and_crlf_both_files", "\xEF\xBB\xBF"+crlf(activity), "\xEF\xBB\xBF"+crlf(roster)),
		ok("imports_planner_crlf_only", crlf(activity), crlf(roster)),
		ok("imports_planner_bom_on_roster_only", activity, "\xEF\xBB\xBF"+roster),
		ok("imports_planner_no_trailing_newline", strings.TrimSuffix(activity, "\n"), strings.TrimSuffix(roster, "\n")),
		ok("imports_planner_blank_rows_skipped", activity+strings.Repeat(",", 59)+"\n\n"+strings.Repeat(",", 59)+"\n", roster+"\n"+strings.Repeat(",", 24)+"\n"),
		ok("imports_planner_blank_lines_skipped", strings.ReplaceAll(activity, "\n", "\n\n"), strings.ReplaceAll(roster, "\n", "\n\n")),
		ok("imports_planner_waiting_participant_on_activity_class", activity, ros(
			impPlannerRosterRow("00450001", "Splash 1", "Mo", "04:00 PM - 04:30 PM", "Test Pool", 2, "Adams, Avery", "Booked", "555-0101", "avery@example.test"),
			impPlannerRosterRow("00450001", "Splash 1", "Mo", "04:00 PM - 04:30 PM", "Test Pool", 2, "Brown Blair", "Waiting", "555-0102", "blair@example.test"))),
		ok("imports_planner_same_name_different_phone_are_distinct_participants", act(a1), ros(
			r1,
			with(r1, "AttendeePhone", "555-0199", "AttendeeName", "AVERY ADAMS"))),
		ok("imports_planner_phone_blank_participant_id_ends_with_empty_phone", act(a1), ros(with(r1, "AttendeePhone", ""))),
		ok("imports_planner_name_whitespace_and_case_in_participant_id", act(a1), ros(with(r1, "AttendeeName", "  O'NEIL ,   Sam  Lee "))),
		ok("imports_planner_overlapping_classes_get_separate_lanes", act(
			a1,
			impActivityRow("00450002", "Splash 2", "Test Pool", "2026-09-14 04:15 PM", "2026-12-07 04:45 PM", "Mo", 0, 0),
			impActivityRow("00450003", "Splash 3", "Test Pool", "2026-09-14 04:30 PM", "2026-12-07 05:00 PM", "Mo", 0, 0)), ros(r1)),
		ok("imports_planner_facility_names_with_suffix_matched_loosely", act(with(a1, "MainFacility", "Test Pool (Main) - Test Recreation Centre")), ros(r1)),
		ok("imports_planner_seasons_by_start_month_one_session_per_day", act(
			a1,
			with(a1, "ID", "2", "Starts", "2026-01-12 04:00 PM", "Ends", "2026-04-06 04:30 PM", "Day", "Tu", "RegTotal", "0"),
			with(a1, "ID", "3", "Starts", "2026-04-13 04:00 PM", "Ends", "2026-06-29 04:30 PM", "Day", "We", "RegTotal", "0"),
			with(a1, "ID", "4", "Starts", "2026-07-13 04:00 PM", "Ends", "2026-08-24 04:30 PM", "Day", "Th", "RegTotal", "0"),
			with(a1, "ID", "5", "Starts", "2026-12-14 04:00 PM", "Ends", "2027-02-22 04:30 PM", "Day", "Fr", "RegTotal", "0")), ros(r1)),
		ok("imports_planner_formula_looking_cells_kept_verbatim", act(a1), ros(with(r1, "AttendeeName", "=1+1", "AttendeePhone", "+555-0101", "E-mail", "=HYPERLINK(\"x\")", "Age", "@SUM(A1)"))),
		ok("imports_planner_non_utf8_bytes_in_name", act(a1), ros(with(r1, "AttendeeName", "Ren\xe9e Adams"))),
		ok("imports_planner_very_long_cell_10000_bytes", act(a1), ros(with(r1, "AttendeeName", strings.Repeat("Longname", 1250)))),
		ok("imports_planner_utf8_names", act(a1), ros(with(r1, "AttendeeName", "Zoë Müller"))),
		ok("imports_planner_extra_whitespace_in_ids_trimmed", act(with(a1, "ID", " 00450001 ")), ros(with(r1, "EventID", "00450001 "))),
		ok("imports_planner_content_type_octet_stream_accepted", "", ""), // replaced below
		// who sees what: files and field names
		bad("imports_planner_missing_activity_file", impFile("roster_file", "roster.csv", roster)),
		bad("imports_planner_missing_roster_file", impFile("activity_summary_file", "activity.csv", activity)),
		bad("imports_planner_no_files_only_fields", impField("activity_summary_file", activity), impField("roster_file", roster)),
		bad("imports_planner_wrong_field_names", impFile("activity", "activity.csv", activity), impFile("roster", "roster.csv", roster)),
		bad("imports_planner_csv_file_field_of_the_other_route_not_accepted", impFile("csv_file", "roster.csv", roster)),
		bad("imports_planner_order_of_parts_reversed_accepted", impFile("roster_file", "roster.csv", roster), impFile("activity_summary_file", "activity.csv", activity)),
		bad("imports_planner_files_swapped", impFile("activity_summary_file", "roster.csv", roster), impFile("roster_file", "activity.csv", activity)),
		bad("imports_planner_same_file_twice", impFile("activity_summary_file", "a.csv", activity), impFile("roster_file", "b.csv", activity)),
		bad("imports_planner_duplicate_activity_part_first_wins", append(impPlannerParts(activity, roster), impFile("activity_summary_file", "second.csv", "garbage"))...),
		bad("imports_planner_extra_file_part_ignored", append(impPlannerParts(activity, roster), impFile("extra_file", "other.csv", "ignored"))...),
		bad("imports_planner_filenames_trimmed_and_directories_stripped", impFile("activity_summary_file", "  ../x/activity one.csv ", activity), impFile("roster_file", "C:\\data\\roster two.csv", roster)),
		bad("imports_planner_blank_filenames", impFile("activity_summary_file", " ", activity), impFile("roster_file", "", roster)),
		bad("imports_planner_xlsx_extension_with_csv_content_accepted", impFile("activity_summary_file", "activity.xlsx", activity), impFile("roster_file", "roster.xlsx", roster)),
		bad("imports_planner_truncated_xlsx_zip_header_as_activity", impFile("activity_summary_file", "activity.xlsx", "PK\x03\x04\x14\x00\x06\x00\x08\x00\x00\x00!\x00[Content_Types].xml"), impFile("roster_file", "roster.csv", roster)),
		bad("imports_planner_binary_png_as_roster", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")),
		bad("imports_planner_utf16_bom_text_as_roster", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", "\xff\xfeS\x00e\x00r\x00v\x00")),
		// the multipart envelope
		impSc("imports_planner_json_body_not_multipart", noUpstream, impWithHeader(impReq("POST", impPlannerPath, `{"activity_summary_file":"x"}`), "Content-Type", "application/json")),
		impSc("imports_planner_empty_body_no_content_type", noUpstream, impAnon("POST", impPlannerPath, "")),
		impSc("imports_planner_multipart_without_boundary_parameter", noUpstream, impWithHeader(impPlannerReq(false, impPlannerParts(activity, roster)...), "Content-Type", "multipart/form-data")),
		impSc("imports_planner_multipart_truncated_before_closing_boundary", noUpstream, impUploadReq(impPlannerPath, impMultipart(impPlannerParts(activity, roster)...)[:len(impMultipart(impPlannerParts(activity, roster)...))-60], false)),
		impSc("imports_planner_malformed_multipart_with_cookies_never_calls_upstream", noUpstream, impWithHeader(impReq("POST", impPlannerPath, "junk"), "Content-Type", impMultipartType)),
		// file content
		bad("imports_planner_empty_activity_file", impFile("activity_summary_file", "activity.csv", ""), impFile("roster_file", "roster.csv", roster)),
		bad("imports_planner_empty_roster_file", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", "")),
		bad("imports_planner_both_files_empty_activity_reported_first", impFile("activity_summary_file", "activity.csv", ""), impFile("roster_file", "roster.csv", "")),
		bad("imports_planner_activity_header_only", impFile("activity_summary_file", "activity.csv", headerOf(impActivityHeaders)), impFile("roster_file", "roster.csv", roster)),
		bad("imports_planner_roster_header_only", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", headerOf(impPlannerRosterHeaders))),
		bad("imports_planner_activity_header_renamed_column", impFile("activity_summary_file", "activity.csv", headerOf(renamed(impActivityHeaders, 0, "Group Name"))+strings.SplitN(activity, "\n", 2)[1]), impFile("roster_file", "roster.csv", roster)),
		bad("imports_planner_roster_header_renamed_column", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", headerOf(renamed(impPlannerRosterHeaders, 21, "age"))+strings.SplitN(roster, "\n", 2)[1])),
		bad("imports_planner_roster_header_extra_column", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", strings.Replace(roster, "\n", ",Notes\n", 1))),
		bad("imports_planner_roster_header_missing_column", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", strings.Replace(roster, ",ExtraFee\n", "\n", 1))),
		bad("imports_planner_roster_header_columns_reordered", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", headerOf(append([]string{"EventID"}, append([]string{"ServiceName"}, impPlannerRosterHeaders[2:]...)...))+strings.SplitN(roster, "\n", 2)[1])),
		bad("imports_planner_roster_row_with_extra_cell", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", roster+"a,b\n")),
		bad("imports_planner_roster_unterminated_quote", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", roster+"\"unterminated,x\n")),
		bad("imports_planner_semicolon_delimited_roster", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", strings.ReplaceAll(roster, ",", ";"))),
		bad("imports_planner_tab_delimited_roster", impFile("activity_summary_file", "activity.csv", activity), impFile("roster_file", "roster.csv", strings.ReplaceAll(roster, ",", "\t"))),
		// row validation, activity side
		bad("imports_planner_activity_row_missing_id", impFile("activity_summary_file", "activity.csv", act(with(a1, "ID", ""))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_row_invalid_starts", impFile("activity_summary_file", "activity.csv", act(with(a1, "Starts", "14/09/2026 4pm"))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_row_invalid_ends", impFile("activity_summary_file", "activity.csv", act(with(a1, "Ends", ""))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_row_negative_min", impFile("activity_summary_file", "activity.csv", act(with(a1, "Min", "-1"))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_row_max_not_a_number", impFile("activity_summary_file", "activity.csv", act(with(a1, "Max", "six"))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_row_regtotal_not_a_number", impFile("activity_summary_file", "activity.csv", act(with(a1, "RegTotal", "1.5"))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_row_waitlist_blank", impFile("activity_summary_file", "activity.csv", act(with(a1, "Waitlist", ""))), impFile("roster_file", "roster.csv", ros(r1))),
		bad("imports_planner_activity_duplicate_id", impFile("activity_summary_file", "activity.csv", act(a1, a1)), impFile("roster_file", "roster.csv", ros(r1))),
		// row validation, roster side
		bad("imports_planner_roster_row_missing_event_id", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "EventID", "")))),
		bad("imports_planner_roster_row_invalid_event_time", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "EventTime", "4pm to 5pm")))),
		bad("imports_planner_roster_row_invalid_event_schedule", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "EventSchedule", "2026-09-14 to 2026-12-07")))),
		bad("imports_planner_roster_row_booked_not_a_number", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "Booked", "one")))),
		bad("imports_planner_roster_row_missing_attendee_name", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "AttendeeName", "  ")))),
		bad("imports_planner_roster_row_status_cancelled_unsupported", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "AttendeeStatus", "Cancelled")))),
		bad("imports_planner_roster_row_status_lowercase_unsupported", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "AttendeeStatus", "booked")))),
		bad("imports_planner_roster_duplicate_participant_same_class", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "Booked", "2"), with(r1, "Booked", "2", "AttendeeName", "AVERY ADAMS ")))),
		bad("imports_planner_roster_duplicate_participant_last_first_variant", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "Booked", "2"), with(r1, "Booked", "2", "AttendeeName", "Adams, Avery")))),
		// activity versus roster conflicts
		bad("imports_planner_conflict_service_name", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "ServiceName", "Splash 9")))),
		bad("imports_planner_conflict_day", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "DayOfTheWeek", "Tu")))),
		bad("imports_planner_conflict_event_time", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "EventTime", "04:00 PM - 05:00 PM")))),
		bad("imports_planner_conflict_facility", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "Facility", "Other Pool")))),
		bad("imports_planner_conflict_minimum_capacity", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "MinimumCapacity", "2")))),
		bad("imports_planner_conflict_maximum_capacity", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "MaximumCapacity", "9")))),
		bad("imports_planner_conflict_booked_count", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "Booked", "5")))),
		bad("imports_planner_conflict_schedule_start_date", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "EventSchedule", "From 2026-09-15 to 2026-12-07")))),
		bad("imports_planner_conflict_schedule_end_date", impFile("activity_summary_file", "activity.csv", act(a1)), impFile("roster_file", "roster.csv", ros(with(r1, "EventSchedule", "From 2026-09-14 to 2026-12-08")))),
	}
	// every planner scenario may succeed, so every one allowlists importedAt
	for i := range list {
		list[i] = impWithImportedAt(list[i])
	}
	// the placeholder above: a content-typed variant of the success case
	for i := range list {
		if list[i].Name == "imports_planner_content_type_octet_stream_accepted" {
			list[i] = impWithImportedAt(impSc("imports_planner_content_type_octet_stream_accepted", noUpstream, impPlannerReq(false,
				impPart{Name: "activity_summary_file", Filename: "activity.csv", Type: "application/octet-stream", Data: activity},
				impPart{Name: "roster_file", Filename: "roster.csv", Data: roster})))
		}
	}
	return list
}

func impPlannerWrongVerbs() []Scenario {
	return impWrongVerbs("planner", impPlannerPath, false, "GET", "PUT", "DELETE", "PATCH", "HEAD")
}

func impPlannerSizeScenarios() []Scenario {
	activity, roster := impSamplePlannerActivity(), impSamplePlannerRoster()
	sized := func(name string, total int) Scenario {
		s := impWithImportedAt(impSc(name, noUpstream, impUploadReq(impPlannerPath, impSizedMultipart(total, impPlannerParts(activity, roster)...), false)))
		s.Request.WantBodyLen = total
		return s
	}
	return []Scenario{
		sized("imports_planner_body_1mib_accepted", 1<<20),
		sized("imports_planner_body_32mib_minus_1", impMultipartLimit-1),
		sized("imports_planner_body_32mib_exactly", impMultipartLimit),
		sized("imports_planner_body_32mib_plus_1", impMultipartLimit+1),
		sized("imports_planner_body_33mib", impMultipartLimit+(1<<20)),
	}
}

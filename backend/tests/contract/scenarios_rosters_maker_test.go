package contract

import (
	"fmt"
	"regexp"
	"strings"
)

// POST /api/schematic-maker: a public, upload-and-generate route. The input is
// multipart/form-data with the CSV in the file field "csv_file"; the output is
// an XLSX workbook (one location) or a ZIP of workbooks (several), so the
// success scenarios compare decoded content, not container bytes (see
// fixtures_rosters_test.go). Nothing here talks to Supabase.

// rsBOM is the UTF-8 byte order mark Excel writes at the start of a CSV.
const rsBOM = "\xef\xbb\xbf"

// rsTextFieldCap is the largest accepted value of a non-file field in a request shaped
// like the two scenarios below (measured: 44040192 minus 1610 bytes of part overhead).
const rsTextFieldCap = 44038582

const rsBoundary = "rsContractBoundary7MA4YWxk"

type rsPart struct{ name, filename, ctype, data string }

func rsMultipart(parts ...rsPart) string {
	var b strings.Builder
	for _, p := range parts {
		b.WriteString("--" + rsBoundary + "\r\n")
		b.WriteString(`Content-Disposition: form-data; name="` + p.name + `"`)
		if p.filename != "" {
			b.WriteString(`; filename="` + p.filename + `"`)
		}
		b.WriteString("\r\n")
		if p.ctype != "" {
			b.WriteString("Content-Type: " + p.ctype + "\r\n")
		}
		b.WriteString("\r\n" + p.data + "\r\n")
	}
	b.WriteString("--" + rsBoundary + "--\r\n")
	return b.String()
}

func rsUpload(parts ...rsPart) Request {
	return Request{Method: "POST", Path: "/api/schematic-maker",
		Header: map[string]string{"Content-Type": "multipart/form-data; boundary=" + rsBoundary}, Body: rsMultipart(parts...)}
}

func rsCSVFile(data string) rsPart {
	return rsPart{name: "csv_file", filename: "activity-summary.csv", ctype: "text/csv", data: data}
}

const rsCSVHeader = "GroupName,ID,MainFacility,Day,Starts,Ends,Max,Min,RegTotal,PercentFilled\n"

// rsRow builds one CSV row: name, id, facility, day, start/end clock text, capacity, registered, percent.
func rsRow(name, id, facility, day, start, end string, max, min, reg int, pct string) string {
	return fmt.Sprintf("%s,%s,%s,%s,2026-09-14 %s,2026-12-07 %s,%d,%d,%d,%s\n", name, id, facility, day, start, end, max, min, reg, pct)
}

var rsOneLocation = rsCSVHeader +
	rsRow("Splash 1", "91001", "QA Pool A", "Mo", "04:00 PM", "04:30 PM", 6, 1, 2, "") +
	rsRow("Splash 2", "91002", "QA Pool A", "Mo", "04:00 PM", "04:45 PM", 6, 1, 5, "") +
	rsRow("Kicks 3", "91003", "QA Pool A", "Mo", "05:00 PM", "06:00 PM", 8, 2, 8, "") +
	rsRow("Strokes 4", "91004", "QA Pool A", "We", "05:30 PM", "06:00 PM", 6, 1, 0, "")

var rsTwoLocations = rsOneLocation +
	rsRow("Dolphins 1", "92001", "QA Pool B", "Tu", "04:30 PM", "05:00 PM", 6, 1, 3, "50%") +
	rsRow("Dolphins 2", "92002", "QA Pool B", "Tu", "05:00 PM", "05:45 PM", 6, 1, 6, "100")

// rsMakerBinary names the scenarios whose success response is a workbook or an
// archive; their goldens hold {{GEN:content}} and are checked by decoded content.
var rsMakerBinary = map[string]bool{}

var rsDateGen = Gen{Name: "zip_date", Find: regexp.MustCompile(`schematic-maker-(\d{4}-\d{2}-\d{2})\.zip`)}

// rsMakerOK builds a success scenario whose body is checked by decoded content.
func rsMakerOK(name string, env map[string]string, req Request) Scenario {
	rsMakerBinary[name] = true
	return Scenario{
		Name: name, Upstream: noUpstream, Request: req, Env: env,
		Gen: []Gen{rsDateGen}, // the body placeholder is written by TestHelperWriteRostersContent
		Rules: map[string]GenRule{
			"zip_date": {Pattern: `\d{4}-\d{2}-\d{2}`, Check: rsTodayCheck},
			"content":  {Pattern: `[\s\S]*`, Check: rsContentCheck(name)},
		},
	}
}

func rsMaker(name string, req Request) Scenario { return rsMakerEnv(name, nil, req) }

func rsMakerEnv(name string, env map[string]string, req Request) Scenario {
	return Scenario{Name: name, Upstream: noUpstream, Request: req, Env: env}
}

func rsMakerScenarios() []Scenario {
	rsMakerBinary = map[string]bool{}
	var list []Scenario
	list = append(list,
		rsMakerOK("sm_xlsx_one_location_two_days", nil, rsUpload(rsCSVFile(rsOneLocation))),
		rsMakerOK("sm_zip_two_locations", nil, rsUpload(rsCSVFile(rsTwoLocations))),
		rsMakerOK("sm_upload_without_credentials_or_with_bad_ones_is_the_same", nil, func() Request {
			r := rsUpload(rsCSVFile(rsOneLocation))
			return rsWith(rsWith(r, "Cookie", "decksupervisor_access_token=not-a-token"), "Authorization", "Bearer not-a-token")
		}()),
		rsMakerOK("sm_part_content_type_and_filename_are_ignored", nil, rsUpload(rsPart{name: "csv_file", filename: "notes.txt", ctype: "application/octet-stream", data: rsOneLocation})),
		rsMakerOK("sm_part_without_content_type", nil, rsUpload(rsPart{name: "csv_file", filename: "a.csv", data: rsOneLocation})),
		rsMakerOK("sm_extra_fields_and_files_are_ignored", nil, rsUpload(
			rsPart{name: "note", data: "hello"}, rsPart{name: "other_file", filename: "other.csv", ctype: "text/csv", data: "junk"}, rsCSVFile(rsOneLocation))),
		rsMakerOK("sm_two_csv_file_parts_first_wins", nil, rsUpload(rsCSVFile(rsOneLocation), rsCSVFile(rsTwoLocations))),
		rsMakerOK("sm_crlf_line_endings", nil, rsUpload(rsCSVFile(strings.ReplaceAll(rsOneLocation, "\n", "\r\n")))),
		rsMakerOK("sm_utf8_bom_header", nil, rsUpload(rsCSVFile(rsBOM+rsOneLocation))),
		rsMakerOK("sm_header_case_and_space_insensitive", nil, rsUpload(rsCSVFile(strings.Replace(rsOneLocation, "GroupName,ID,MainFacility,Day,Starts,Ends", " groupname ,id,MAINFACILITY,day,STARTS,ends", 1)))),
		rsMakerOK("sm_extra_columns_ignored", nil, rsUpload(rsCSVFile("Status,"+strings.ReplaceAll(strings.TrimSuffix(rsOneLocation, "\n"), "\n", "\nConfirmed,")+"\n"))),
		rsMakerOK("sm_quoted_fields_with_commas", nil, rsUpload(rsCSVFile(rsCSVHeader+
			`"Splash, Level 1",91001,"QA Pool, North",Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,6,1,2,`+"\n"))),
		rsMakerOK("sm_capacity_colours_by_percent_filled", nil, rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Low", "1", "QA Pool A", "Mo", "04:00 PM", "04:30 PM", 10, 1, 1, "")+
			rsRow("Mid", "2", "QA Pool A", "Mo", "04:30 PM", "05:00 PM", 10, 1, 6, "")+
			rsRow("High", "3", "QA Pool A", "Mo", "05:00 PM", "05:30 PM", 10, 1, 10, "")+
			rsRow("Stated", "4", "QA Pool A", "Mo", "05:30 PM", "06:00 PM", 10, 1, 1, "95%")))),
		rsMakerOK("sm_unknown_location_and_day", nil, rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Splash 1", "91001", "", "", "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMakerOK("sm_time_formats_and_overnight_class", nil, rsUpload(rsCSVFile(rsCSVHeader+
			"Early,1,QA Pool A,Mo,2026-09-14 9:00 AM,2026-12-07 9:30 AM,6,1,2,\n"+
			"Noon,2,QA Pool A,Mo,2026-09-14 12:00 PM,2026-12-07 12:45 PM,6,1,2,\n"+
			"Late,3,QA Pool A,Mo,2026-09-14 11:30 PM,2026-12-07 12:30 AM,6,1,2,\n"+
			"Plain,4,QA Pool A,Mo,07:15 PM,08:00 PM,6,1,2,\n"+
			"Bare24h,5,QA Pool A,Mo,18:00,18:30,6,1,2,\n"))),
		rsMakerOK("sm_unparseable_times_are_kept_as_text", nil, rsUpload(rsCSVFile(rsCSVHeader+
			"Odd,1,QA Pool A,Mo,whenever,later,6,1,2,\n"+"Fine,2,QA Pool A,Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,6,1,2,\n"))),
		rsMakerOK("sm_day_ordering_and_mini_sessions", nil, rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("A", "1", "QA Pool A", "Su", "04:00 PM", "04:30 PM", 6, 1, 2, "")+
			rsRow("B", "2", "QA Pool A", "Mini Session 2", "04:00 PM", "04:30 PM", 6, 1, 2, "")+
			rsRow("C", "3", "QA Pool A", `"Mo,Tu,We,Th,Fr"`, "04:00 PM", "04:30 PM", 6, 1, 2, "")+
			rsRow("D", "4", "QA Pool A", "Tu", "04:00 PM", "04:30 PM", 6, 1, 2, "")+
			rsRow("E", "5", "QA Pool A", "Mini Session 1", "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMakerOK("sm_filename_is_sanitised_from_location", nil, rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Splash 1", "91001", "Pool / A&B (North)", "Mo", "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMakerOK("sm_filename_falls_back_when_location_has_no_safe_characters", nil, rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Splash 1", "91001", "***", "Mo", "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMakerOK("sm_unicode_location_and_class_names", nil, rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Zoë's Splash", "91001", "Piscine Été", "Mo", "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMakerOK("sm_many_locations_zip_entries_sorted", nil, rsUpload(rsCSVFile(rsManyLocations(12)))),
		rsMakerOK("sm_many_rows_one_day", nil, rsUpload(rsCSVFile(rsManyRows(400)))),
		rsMakerOK("sm_header_only_extra_blank_lines_ignored", nil, rsUpload(rsCSVFile(rsOneLocation+"\n\n"))),
	)

	// errors (text bodies, normal goldens)
	list = append(list,
		rsMaker("sm_error_no_file_field", rsUpload(rsPart{name: "note", data: "hello"})),
		rsMaker("sm_error_wrong_file_field_name_file", rsUpload(rsPart{name: "file", filename: "a.csv", ctype: "text/csv", data: rsOneLocation})),
		rsMaker("sm_error_wrong_file_field_name_camel_case", rsUpload(rsPart{name: "csvFile", filename: "a.csv", ctype: "text/csv", data: rsOneLocation})),
		rsMaker("sm_error_csv_file_is_a_text_field_not_a_file", rsUpload(rsPart{name: "csv_file", data: rsOneLocation})),
		rsMaker("sm_error_empty_multipart_form", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "multipart/form-data; boundary=" + rsBoundary}, Body: "--" + rsBoundary + "--\r\n"}),
		rsMaker("sm_error_empty_body_with_multipart_type", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "multipart/form-data; boundary=" + rsBoundary}}),
		rsMaker("sm_error_no_content_type", Request{Method: "POST", Path: "/api/schematic-maker", Body: rsMultipart(rsCSVFile(rsOneLocation))}),
		rsMaker("sm_error_json_content_type", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "application/json"}, Body: `{"csv_file":"GroupName"}`}),
		rsMaker("sm_error_urlencoded_form", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "application/x-www-form-urlencoded"}, Body: "csv_file=GroupName"}),
		rsMaker("sm_error_text_csv_body_not_multipart", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "text/csv"}, Body: rsOneLocation}),
		rsMaker("sm_error_multipart_without_boundary", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "multipart/form-data"}, Body: rsMultipart(rsCSVFile(rsOneLocation))}),
		rsMaker("sm_error_wrong_boundary", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "multipart/form-data; boundary=other"}, Body: rsMultipart(rsCSVFile(rsOneLocation))}),
		rsMaker("sm_error_truncated_multipart_no_closing_boundary", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "multipart/form-data; boundary=" + rsBoundary},
			Body:   strings.TrimSuffix(rsMultipart(rsCSVFile(rsOneLocation)), "--"+rsBoundary+"--\r\n")}),
		rsMaker("sm_error_malformed_part_header", Request{Method: "POST", Path: "/api/schematic-maker",
			Header: map[string]string{"Content-Type": "multipart/form-data; boundary=" + rsBoundary},
			Body:   "--" + rsBoundary + "\r\nbroken header line\r\n\r\ndata\r\n--" + rsBoundary + "--\r\n"}),
		rsMaker("sm_error_header_only_csv", rsUpload(rsCSVFile(rsCSVHeader))),
		rsMaker("sm_error_empty_file", rsUpload(rsCSVFile(""))),
		rsMaker("sm_error_blank_lines_only", rsUpload(rsCSVFile("\n\n\n"))),
		rsMaker("sm_error_missing_one_required_column", rsUpload(rsCSVFile("GroupName,MainFacility,Day,Starts\nSplash 1,QA Pool A,Mo,2026-09-14 04:00 PM\n"))),
		rsMaker("sm_error_missing_every_required_column", rsUpload(rsCSVFile("Name,Place\nSplash 1,QA Pool A\n"))),
		rsMaker("sm_error_not_a_csv_binary_file", rsUpload(rsPart{name: "csv_file", filename: "a.xlsx", ctype: "application/octet-stream", data: "PK\x03\x04\x00\x01\x02\xff\xfe binary"})),
		rsMaker("sm_error_single_line_without_newline", rsUpload(rsCSVFile("GroupName,ID,MainFacility,Day,Starts,Ends"))),
		rsMaker("sm_error_ragged_row_with_extra_field", rsUpload(rsCSVFile(rsCSVHeader+"Splash 1,91001,QA Pool A,Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,6,1,2,,extra,more\n"))),
		rsMaker("sm_error_ragged_row_with_missing_fields", rsUpload(rsCSVFile(rsCSVHeader+"Splash 1,91001,QA Pool A\n"))),
		rsMaker("sm_error_unterminated_quote", rsUpload(rsCSVFile(rsCSVHeader+`"Splash 1,91001,QA Pool A,Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,6,1,2,`+"\n"))),
		rsMaker("sm_error_day_is_not_a_valid_sheet_name", rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Splash 1", "91001", "QA Pool A", "Mo/Tu", "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMaker("sm_error_day_longer_than_31_characters", rsUpload(rsCSVFile(rsCSVHeader+
			rsRow("Splash 1", "91001", "QA Pool A", rsPad(32), "04:00 PM", "04:30 PM", 6, 1, 2, "")))),
		rsMaker("sm_wrong_verb_get", Request{Method: "GET", Path: "/api/schematic-maker"}),
		rsMaker("sm_wrong_verb_put", Request{Method: "PUT", Path: "/api/schematic-maker"}),
		rsMaker("sm_wrong_verb_delete", Request{Method: "DELETE", Path: "/api/schematic-maker"}),
	)

	// parts and sizes. The handler has no total request cap: ParseMultipartForm(32 MiB)
	// is only the memory threshold for file parts, so a larger file spills to a temporary
	// file (TestRostersSchematicMakerSpillsToDisk proves that). A text field may be up to 32 MiB + 10 MiB minus the part overhead; with the field and file part used here that is exactly rsTextFieldCap bytes. More than 1000 parts is refused.
	const mib32 = 32 * rsMiB
	list = append(list,
		rsMakerOK("sm_file_32mib_minus_1_accepted", nil, rsUpload(rsCSVFile(rsPaddedCSV(mib32-1)))),
		rsMakerOK("sm_file_32mib_accepted", nil, rsUpload(rsCSVFile(rsPaddedCSV(mib32)))),
		rsMakerOK("sm_file_32mib_plus_1_accepted", nil, rsUpload(rsCSVFile(rsPaddedCSV(mib32+1)))),
		rsMakerOK("sm_file_40mib_accepted_no_total_cap", nil, rsUpload(rsCSVFile(rsPaddedCSV(40*rsMiB)))),
		rsMakerOK("sm_text_field_at_the_effective_cap_accepted", nil, rsUpload(rsPart{name: "note", data: rsPad(rsTextFieldCap)}, rsCSVFile(rsOneLocation))),
		rsMaker("sm_text_field_over_the_effective_cap_refused", rsUpload(rsPart{name: "note", data: rsPad(rsTextFieldCap + 1)}, rsCSVFile(rsOneLocation))),
		rsMakerOK("sm_1000_parts_accepted", nil, rsUpload(rsManyFields(999, rsCSVFile(rsOneLocation))...)),
		rsMaker("sm_1001_parts_refused", rsUpload(rsManyFields(1000, rsCSVFile(rsOneLocation))...)),
	)
	return list
}

func rsManyFields(n int, file rsPart) []rsPart {
	parts := []rsPart{file}
	for i := 0; i < n; i++ {
		parts = append(parts, rsPart{name: fmt.Sprintf("f%d", i), data: "v"})
	}
	return parts
}

// rsPaddedCSV returns a CSV of exactly n bytes: the one-class CSV with a long
// Notes column that the generator ignores.
func rsPaddedCSV(n int) string {
	head := "GroupName,ID,MainFacility,Day,Starts,Ends,Notes\n"
	row := "Splash 1,91001,QA Pool A,Mo,2026-09-14 04:00 PM,2026-12-07 04:30 PM,"
	return head + row + rsPad(n-len(head)-len(row)-1) + "\n"
}

func rsManyLocations(n int) string {
	var b strings.Builder
	b.WriteString(rsCSVHeader)
	for i := n; i >= 1; i-- {
		b.WriteString(rsRow(fmt.Sprintf("Class %d", i), fmt.Sprintf("%d", 80000+i), fmt.Sprintf("Pool %02d", i), "Mo", "04:00 PM", "04:30 PM", 6, 1, 2, ""))
	}
	return b.String()
}

func rsManyRows(n int) string {
	var b strings.Builder
	b.WriteString(rsCSVHeader)
	for i := 0; i < n; i++ {
		hour := 6 + i%12
		b.WriteString(rsRow(fmt.Sprintf("Class %d", i), fmt.Sprintf("%d", 70000+i), "QA Pool A", "Mo", fmt.Sprintf("%02d:00", hour), fmt.Sprintf("%02d:30", hour), 6, 1, i%7, ""))
	}
	return b.String()
}

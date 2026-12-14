package contract

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Upstream fakes, input generators and helpers specific to the imports family:
// the two CSV upload routes, the three custom roster routes and the four
// instructor-view routes. Everything is synthetic: people are obviously fake,
// emails use example.test and phones use 555-01xx.

const (
	impUserID       = "00000000-0000-4000-8000-000000000001" // the caller of testUserJSON
	impOtherID      = "00000000-0000-4000-8000-000000000002" // an unrelated account
	impOwnerID      = "00000000-0000-4000-8000-000000000003" // the owner of the instructor-view session
	impInstructorID = "00000000-0000-4000-8000-000000000004" // an instructor linked to a class
	impPeerID       = "00000000-0000-4000-8000-000000000005" // an instructor linked to another class
	impSID          = "00000000-0000-4000-8000-0000000000a1" // a session
	impTeamID       = "00000000-0000-4000-8000-0000000000b1" // a team
	impAsgID        = "00000000-0000-4000-8000-0000000000c1" // an instructor assignment (linked to impInstructorID)
	impAsg2ID       = "00000000-0000-4000-8000-0000000000c2" // an assignment linked to impPeerID
	impClassID      = "00000000-0000-4000-8000-0000000000e1" // a class of impAsgID
	impClass2ID     = "00000000-0000-4000-8000-0000000000e2" // a second class of impAsgID
	impPeerClassID  = "00000000-0000-4000-8000-0000000000e3" // a class of impAsg2ID
	impWeek         = "2026-09-14"                           // a lesson week of the session
	impWeek2        = "2026-09-21"
	impRosterID     = "00000000-0000-4000-8000-0000000000f1" // a custom roster
	impPepper       = "contract-pepper-placeholder"
)

func impUp(parts ...func(*Fake)) func(*Fake) {
	return func(f *Fake) {
		for _, part := range parts {
			part(f)
		}
	}
}

func impAuth(f *Fake) { providerUserOK(f) }

func impReply(w http.ResponseWriter, status int, body string) {
	if body != "" {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

func impRest(method, table string, status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON(method, "/rest/v1/"+table, status, body) }
}

func impRPC(name string, status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON("POST", "/rest/v1/rpc/"+name, status, body) }
}

// ---- requests ----

const impCookies = "decksupervisor_access_token={{VAR:ACCESS}}; decksupervisor_refresh_token={{VAR:REFRESH}}"

func impReq(method, path, body string) Request {
	h := map[string]string{"Cookie": impCookies}
	if body != "" {
		h["Content-Type"] = "application/json"
	}
	return Request{Method: method, Path: path, Header: h, Body: body}
}

func impAnon(method, path, body string) Request {
	r := impReq(method, path, body)
	delete(r.Header, "Cookie")
	return r
}

func impBearerReq(method, path, body, authorization string) Request {
	r := impAnon(method, path, body)
	r.Header["Authorization"] = authorization
	return r
}

func impWithHeader(r Request, name, value string) Request {
	h := map[string]string{}
	for k, v := range r.Header {
		h[k] = v
	}
	h[name] = value
	r.Header = h
	return r
}

func impSc(name string, up func(*Fake), req Request) Scenario {
	return Scenario{Name: name, Vars: sessionVars(), Upstream: up, Request: req, UpstreamFields: true}
}

func impWithEnv(s Scenario, kv ...string) Scenario {
	s.Env = map[string]string{}
	for i := 0; i+1 < len(kv); i += 2 {
		s.Env[kv[i]] = kv[i+1]
	}
	return s
}

var impPortGen = Gen{Name: "port", Find: regexp.MustCompile(`127\.0\.0\.1:(\d+)`)}
var impPortRules = map[string]GenRule{"port": {Pattern: `\d{4,5}`}}

func impWithPort(s Scenario) Scenario {
	s.Gen, s.Rules = []Gen{impPortGen}, impPortRules
	return s
}

func impPad(prefix, suffix string, total int) string {
	n := total - len(prefix) - len(suffix)
	if n < 0 {
		panic("imports: padding target too small")
	}
	return prefix + strings.Repeat(" ", n) + suffix
}

func impRosterSc(name string, up func(*Fake), req Request) Scenario {
	return impWithEnv(impSc(name, up, req), "CUSTOM_ROSTER_PEPPER", impPepper)
}

// ---- refresh: an expired access token with a valid refresh cookie ----

var impRotatedAccess = syntheticJWT(farFutureExp + 1)

func impRefreshing(f *Fake) {
	f.JSON("GET", "/auth/v1/user", 401, `{"msg":"invalid JWT"}`)
	f.On("POST", "/auth/v1/token", func(w http.ResponseWriter, _ *http.Request) {
		impReply(w, 200, fmt.Sprintf(`{"access_token":%q,"token_type":"bearer","expires_in":3600,"expires_at":%d,"refresh_token":"refresh-rotated-placeholder","user":%s}`,
			impRotatedAccess, int64(farFutureExp+1), testUserJSON))
	})
}

// impRequireRotatedToken wraps every PostgREST handler registered so far so it
// answers 401 unless the call carries the rotated access token.
func impRequireRotatedToken(f *Fake) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for key, handler := range f.routes {
		if !strings.Contains(key, " /rest/v1/") {
			continue
		}
		handler := handler
		f.routes[key] = func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer "+impRotatedAccess {
				impReply(w, 401, `{"message":"stale access token"}`)
				return
			}
			handler(w, r)
		}
	}
}

// impRefreshScenario: expired access token, valid refresh cookie. The data
// request refreshes internally; the response must set no browser cookies and
// every data call must carry the rotated access token.
func impRefreshScenario(name string, rest func(*Fake), req Request, env ...string) Scenario {
	s := impSc(name, func(f *Fake) {
		impRefreshing(f)
		rest(f)
		impRequireRotatedToken(f)
	}, req)
	if len(env) > 0 {
		s = impWithEnv(s, env...)
	}
	return s
}

// ---- failure outcomes of one upstream call ----

type impOutcome struct {
	slug  string
	apply func(f *Fake, method, path string)
}

func impFixed(status int, body string) func(*Fake, string, string) {
	return func(f *Fake, method, path string) { f.JSON(method, path, status, body) }
}

var impFailures = []impOutcome{
	{"upstream_500", impFixed(500, `{"message":"boom"}`)},
	{"upstream_404_missing", impFixed(404, `{"code":"PGRST202","message":"Could not find the function public.missing in the schema cache"}`)},
	{"upstream_409_conflict", impFixed(409, `{"code":"23505","message":"duplicate key value violates unique constraint \"pkey\""}`)},
	{"upstream_403_denied", impFixed(403, `{"code":"42501","message":"permission denied"}`)},
	{"upstream_401_expired", impFixed(401, `{"message":"JWT expired"}`)},
	{"upstream_error_without_message", impFixed(502, `<html>bad gateway</html>`)},
	{"upstream_success_not_json", impFixed(200, `<html>ok</html>`)},
	{"upstream_dropped", func(f *Fake, method, path string) { f.On(method, path, dropConnection) }},
}

func impFailureScenarios(prefix string, before func(*Fake), method, path string, req Request) []Scenario {
	var list []Scenario
	for _, o := range impFailures {
		o := o
		s := impSc(prefix+"_"+o.slug, func(f *Fake) {
			before(f)
			o.apply(f, method, path)
		}, req)
		if o.slug == "upstream_dropped" {
			s = impWithPort(s)
		}
		list = append(list, s)
	}
	return list
}

// impCommonDenials are the credential outcomes shared by the cookie routes.
func impCommonDenials(prefix string, req, anon Request) []Scenario {
	return []Scenario{
		impSc(prefix+"_no_cookies", noUpstream, anon),
		impSc(prefix+"_session_refused", providerRefuses, req),
		impSc(prefix+"_auth_outage", providerOutage, req),
		impWithEnv(impSc(prefix+"_config_missing", noUpstream, req), "SUPABASE_URL", ""),
	}
}

// ---- multipart bodies ----

const impBoundary = "contractboundary7MA4YWxkTrZu0gW"

const impMultipartType = "multipart/form-data; boundary=" + impBoundary

type impPart struct {
	Name     string
	Filename string // empty: a plain form value
	Type     string // content type of a file part; empty omits it
	Data     string
}

func impMultipart(parts ...impPart) string {
	var b strings.Builder
	for _, p := range parts {
		b.WriteString("--" + impBoundary + "\r\n")
		if p.Filename == "" {
			fmt.Fprintf(&b, "Content-Disposition: form-data; name=%q\r\n\r\n", p.Name)
		} else {
			fmt.Fprintf(&b, "Content-Disposition: form-data; name=%q; filename=%q\r\n", p.Name, p.Filename)
			if p.Type != "" {
				b.WriteString("Content-Type: " + p.Type + "\r\n")
			}
			b.WriteString("\r\n")
		}
		b.WriteString(p.Data)
		b.WriteString("\r\n")
	}
	b.WriteString("--" + impBoundary + "--\r\n")
	return b.String()
}

func impFile(name, filename, data string) impPart {
	return impPart{Name: name, Filename: filename, Type: "text/csv", Data: data}
}

func impField(name, value string) impPart { return impPart{Name: name, Data: value} }

// impSizedMultipart builds a multipart body of exactly total bytes: a form
// value of "x" characters placed BEFORE the files (so the limit is hit while
// the parser is still reading) followed by the given parts.
func impSizedMultipart(total int, parts ...impPart) string {
	base := len(impMultipart(append([]impPart{impField("padding", "")}, parts...)...))
	if total < base {
		panic("imports: multipart padding target too small")
	}
	pad := impField("padding", strings.Repeat("x", total-base))
	return impMultipart(append([]impPart{pad}, parts...)...)
}

func impUploadReq(path, body string, signedIn bool) Request {
	var r Request
	if signedIn {
		r = impReq("POST", path, "")
	} else {
		r = impAnon("POST", path, "")
	}
	r.Header["Content-Type"] = impMultipartType
	r.Body = body
	return r
}

// ---- roster CSV for POST /api/analyzeCSV ----

const impRosterHeader = "EventID,ServiceName,Facility,DayOfTheWeek,EventTime,EventSchedule,AttendeeName,AttendeeStatus,AttendeePhone,Age,Booked,MaximumCapacity\n"

type impStudent struct {
	Name, Status, Phone, Age string
}

// impRosterRow writes one attendee row of a class (day Monday, Fall 2026).
func impRosterRow(eventID, service, facility, start, end string, booked int, s impStudent) string {
	return fmt.Sprintf("%s,%s,%s,Monday,2026-09-14 %s - 2026-09-14 %s,From 2026-09-14 to 2026-12-07,%s,%s,%s,%s,%d,8\n",
		eventID, service, facility, start, end, s.Name, s.Status, s.Phone, s.Age, booked)
}

// impSampleRoster: two classes at one pool, one waitlisted attendee.
func impSampleRoster() string {
	return impRosterHeader +
		impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 2, impStudent{"Avery Adams", "Booked", "555-0101", "5"}) +
		impRosterRow("90001", "Splash 1", "Test Pool", "7:00 AM", "7:30 AM", 2, impStudent{"Blair Brown", "Waiting", "555-0102", "6"}) +
		impRosterRow("90002", "Splash 2", "Test Pool", "7:30 AM", "8:00 AM", 1, impStudent{"Casey Chen", "Booked", "555-0103", "7"})
}

// impBigRoster generates a deterministic roster of the given number of
// attendees spread over classes of 8 students: 20 half-hour classes a day at
// each of as many pools as needed.
func impBigRoster(students int) string {
	var b strings.Builder
	b.WriteString(impRosterHeader)
	for i := 0; i < students; i++ {
		class := i / 8
		slot := class % 20
		pool := class / 20
		start := time.Date(2026, 9, 14, 6, 0, 0, 0, time.UTC).Add(time.Duration(slot) * 30 * time.Minute)
		end := start.Add(30 * time.Minute)
		b.WriteString(fmt.Sprintf("%d,Splash 1,Pool %03d,Monday,%s - %s,From 2026-09-14 to 2026-12-07,Student%05d Example,Booked,555-01%02d,6,8,8\n",
			91000+class, pool, start.Format("2006-01-02 15:04"), end.Format("2006-01-02 15:04"), i, i%100))
	}
	return b.String()
}

// ---- planner CSVs for POST /api/session-planner/analyze ----

var impActivityHeaders = []string{
	"GroupName", "SessionsGroupFooter", "TotalHoursGroupFooter", "MinGroupFooter", "MaxGroupFooter",
	"RegResidentGroupFooter", "RegNonResidentGroupFooter", "RegOnlineGroupFooter", "RegAdminGroupFooter",
	"RegGroupFooter", "AttGroupFooter", "PcTotalGroupFooter", "WaitGroupFooter", "WDOnlineGroupFooter",
	"WDAdminGroupFooter", "WDGroupFooter", "ResidentFeeGroupFooter", "NonResidentFeeGroupFooter",
	"FeeGroupFooter", "ResidentExtraGroupFooter", "NonResidentExtraGroupFooter", "ExtraGroupFooter",
	"ResidentTotalGroupFooter", "NonResidentTotalGroupFooter", "TotalGroupFooter", "ActivityName", "ID",
	"Status", "MainFacility", "Starts", "Ends", "Instructor", "MinimumAge", "MaximumAge", "Day",
	"Sessions", "TotalHours", "Min", "Max", "Resident", "NonResident", "RegOnline", "RegAdmin",
	"RegTotal", "PercentageFilled", "Attended", "PendingConfirmationTotal", "Waitlist", "WithdrawOnline",
	"WithdrawAdmin", "WithdrawTotal", "ResidentFee", "NonResidentFee", "Fee", "ResidentExtra",
	"NonResidentExtra", "Extra", "ResidentTotal", "NonResidentTotal", "Total",
}

var impPlannerRosterHeaders = []string{
	"ServiceName", "MinimumCapacity", "MaximumCapacity", "Booked", "DayOfTheWeek", "EventName",
	"EventTime", "EventID", "EventSchedule", "Facility", "Staff", "CalendarName", "Supervisor",
	"EventStatus", "textBox4", "textBox12", "Alert", "ServiceRowNumber", "AttendeeName",
	"AttendeeStatus", "AttendeePhone", "Age", "E-mail", "MedicalCondition", "ExtraFee",
}

func impCSVLine(headers []string, values map[string]string) string {
	cells := make([]string, len(headers))
	for i, h := range headers {
		cells[i] = impCSVCell(values[h])
	}
	return strings.Join(cells, ",") + "\n"
}

func impCSVCell(v string) string {
	if strings.ContainsAny(v, ",\"\r\n") {
		return `"` + strings.ReplaceAll(v, `"`, `""`) + `"`
	}
	return v
}

func impActivityCSV(rows ...map[string]string) string {
	var b strings.Builder
	b.WriteString(strings.Join(impActivityHeaders, ",") + "\n")
	for _, r := range rows {
		b.WriteString(impCSVLine(impActivityHeaders, r))
	}
	return b.String()
}

func impPlannerRosterCSV(rows ...map[string]string) string {
	var b strings.Builder
	b.WriteString(strings.Join(impPlannerRosterHeaders, ",") + "\n")
	for _, r := range rows {
		b.WriteString(impCSVLine(impPlannerRosterHeaders, r))
	}
	return b.String()
}

func impActivityRow(id, group, facility, start, end, day string, regTotal, waitlist int) map[string]string {
	return map[string]string{
		"GroupName": group, "ID": id, "Status": "Confirmed", "MainFacility": facility + " - Test Recreation Centre",
		"Starts": start, "Ends": end, "Day": day, "Min": "3", "Max": "6",
		"RegTotal": fmt.Sprint(regTotal), "Waitlist": fmt.Sprint(waitlist),
	}
}

func impPlannerRosterRow(id, service, day, eventTime, facility string, booked int, name, status, phone, email string) map[string]string {
	return map[string]string{
		"ServiceName": service, "MinimumCapacity": "3", "MaximumCapacity": "6", "Booked": fmt.Sprint(booked),
		"DayOfTheWeek": day, "EventTime": eventTime, "EventID": id,
		"EventSchedule": "From 2026-09-14 to 2026-12-07", "Facility": facility,
		"AttendeeName": name, "AttendeeStatus": status, "AttendeePhone": phone, "Age": "7", "E-mail": email,
	}
}

func impSamplePlannerActivity() string {
	return impActivityCSV(
		impActivityRow("00450001", "Splash 1", "Test Pool", "2026-09-14 04:00 PM", "2026-12-07 04:30 PM", "Mo", 2, 1),
		impActivityRow("00450002", "Splash 2", "Test Pool", "2026-09-14 04:30 PM", "2026-12-07 05:00 PM", "Mo", 0, 0),
	)
}

func impSamplePlannerRoster() string {
	return impPlannerRosterCSV(
		impPlannerRosterRow("00450001", "Splash 1", "Mo", "04:00 PM - 04:30 PM", "Test Pool", 2, "Adams, Avery", "Booked", "555-0101", "avery@example.test"),
		impPlannerRosterRow("00450001", "Splash 1", "Mo", "04:00 PM - 04:30 PM", "Test Pool", 2, "Brown Blair", "Booked", "555-0102", "blair@example.test"),
		impPlannerRosterRow("00450003", "Private Lesson", "Tu", "05:00 PM - 05:30 PM", "Test Pool", 1, "Chen Casey", "Waiting", "555-0103", "casey@example.test"),
	)
}

// ---- profile, request assignments and session rows (analyzeCSV) ----

func impProfileAs(id, email, accountType string) func(*Fake) {
	return func(f *Fake) {
		f.JSON("GET", "/rest/v1/profiles", 200, fmt.Sprintf(
			`[{"id":%q,"email":%q,"first_name":"Sam","last_name":"Swimmer","location":null,"account_type":%q}]`, id, email, accountType))
	}
}

func impProfile(accountType string) func(*Fake) {
	return impProfileAs(impUserID, "swimmer@example.test", accountType)
}

func impToday() string {
	loc, err := time.LoadLocation("America/Toronto")
	if err != nil {
		return time.Now().UTC().Format("2006-01-02")
	}
	return time.Now().In(loc).Format("2006-01-02")
}

func impTodayVar(f *Fake) { f.SetVar("TODAY", impToday()) }

// impShares answers the shared-with-me lookup. The query holds today's date
// (Toronto time), exposed to goldens as {{VAR:TODAY}}.
func impShares(body string) func(*Fake) {
	return func(f *Fake) {
		f.SetVar("TODAY", impToday())
		f.JSON("GET", "/rest/v1/session_shares", 200, body)
	}
}

// impProfileCreatedOnFirstUse: the first profile lookup is empty, the handler
// inserts the profile with the caller's token, the second lookup finds it.
func impProfileCreatedOnFirstUse(accountType string) func(*Fake) {
	return func(f *Fake) {
		var mu sync.Mutex
		lookups := 0
		f.On("GET", "/rest/v1/profiles", func(w http.ResponseWriter, _ *http.Request) {
			mu.Lock()
			lookups++
			n := lookups
			mu.Unlock()
			if n == 1 {
				impReply(w, 200, `[]`)
				return
			}
			impReply(w, 200, fmt.Sprintf(`[{"id":%q,"email":"swimmer@example.test","first_name":"","last_name":"","location":null,"account_type":%q}]`, impUserID, accountType))
		})
		f.JSON("POST", "/rest/v1/profiles", 201, ``)
	}
}

// ---- custom rosters: a stateful PostgREST table ----

type impRosterRow2 struct {
	ID            string   `json:"id"`
	SessionID     string   `json:"session_id"`
	OwnerID       string   `json:"owner_id"`
	Day           string   `json:"day"`
	ServiceName   string   `json:"service_name"`
	Instructor    string   `json:"instructor"`
	SourceCodes   []string `json:"source_codes"`
	StudentHashes []string `json:"student_hashes"`
	CreatedAt     string   `json:"created_at"`
}

type impRosterStore struct {
	mu   sync.Mutex
	rows []impRosterRow2
	// expect, when set, is the exact student_hashes list a save must send;
	// anything else is answered 500 so a wrong hash shows up in the golden.
	expect []string
}

func newImpRosterStore(seed ...impRosterRow2) *impRosterStore {
	return &impRosterStore{rows: append([]impRosterRow2(nil), seed...)}
}

// filter reads PostgREST "eq." filters.
func impEq(q url.Values, key string) (string, bool) {
	v := q.Get(key)
	if !strings.HasPrefix(v, "eq.") {
		return "", false
	}
	return strings.TrimPrefix(v, "eq."), true
}

func (s *impRosterStore) match(q url.Values, row impRosterRow2) bool {
	for key, value := range map[string]string{"id": row.ID, "owner_id": row.OwnerID, "session_id": row.SessionID, "day": row.Day} {
		if want, ok := impEq(q, key); ok && want != value {
			return false
		}
	}
	return true
}

// register installs GET, PATCH, POST and DELETE of /rest/v1/custom_rosters.
func (s *impRosterStore) register(f *Fake) {
	f.On("GET", "/rest/v1/custom_rosters", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		out := []map[string]any{}
		for _, row := range s.rows {
			if s.match(r.URL.Query(), row) {
				out = append(out, map[string]any{"id": row.ID, "service_name": row.ServiceName, "instructor": nilIfEmpty(row.Instructor), "source_codes": row.SourceCodes, "student_hashes": row.StudentHashes, "created_at": row.CreatedAt})
			}
		}
		raw, _ := json.Marshal(out)
		impReply(w, 200, string(raw))
	})
	f.On("PATCH", "/rest/v1/custom_rosters", func(w http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.expect != nil && strings.Join(impStrings(body["student_hashes"]), ",") != strings.Join(s.expect, ",") {
			impReply(w, 500, `{"message":"unexpected student_hashes"}`)
			return
		}
		out := []map[string]any{}
		for i, row := range s.rows {
			if !s.match(r.URL.Query(), row) {
				continue
			}
			row.Day, _ = body["day"].(string)
			row.ServiceName, _ = body["service_name"].(string)
			row.Instructor, _ = body["instructor"].(string)
			row.SourceCodes = impStrings(body["source_codes"])
			row.StudentHashes = impStrings(body["student_hashes"])
			s.rows[i] = row
			out = append(out, map[string]any{"id": row.ID})
		}
		raw, _ := json.Marshal(out)
		impReply(w, 200, string(raw))
	})
	f.On("POST", "/rest/v1/custom_rosters", func(w http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.expect != nil && strings.Join(impStrings(body["student_hashes"]), ",") != strings.Join(s.expect, ",") {
			impReply(w, 500, `{"message":"unexpected student_hashes"}`)
			return
		}
		row := impRosterRow2{SourceCodes: impStrings(body["source_codes"]), StudentHashes: impStrings(body["student_hashes"])}
		row.ID, _ = body["id"].(string)
		row.SessionID, _ = body["session_id"].(string)
		row.OwnerID, _ = body["owner_id"].(string)
		row.Day, _ = body["day"].(string)
		row.ServiceName, _ = body["service_name"].(string)
		row.Instructor, _ = body["instructor"].(string)
		row.CreatedAt = "2026-09-01T12:00:00Z"
		s.rows = append(s.rows, row)
		impReply(w, 201, `[{"id":"`+row.ID+`"}]`)
	})
	f.On("DELETE", "/rest/v1/custom_rosters", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		kept := s.rows[:0:0]
		deleted := []map[string]any{}
		for _, row := range s.rows {
			if s.match(r.URL.Query(), row) {
				deleted = append(deleted, map[string]any{"id": row.ID})
				continue
			}
			kept = append(kept, row)
		}
		s.rows = kept
		raw, _ := json.Marshal(deleted)
		impReply(w, 200, string(raw))
	})
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func impStrings(v any) []string {
	items, _ := v.([]any)
	out := make([]string, 0, len(items))
	for _, item := range items {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// impAccess answers can_edit_session / can_read_session: true only for the
// caller's own id and the session of the request, so a wrong p_uid or
// p_session_id shows up as a refusal.
func impAccess(rpc string, allowed bool) func(*Fake) {
	return func(f *Fake) {
		f.On("POST", "/rest/v1/rpc/"+rpc, func(w http.ResponseWriter, r *http.Request) {
			body := jsonBody(r)
			ok := allowed && body["p_uid"] == impUserID && body["p_session_id"] == impSID
			impReply(w, 200, fmt.Sprintf("%t", ok))
		})
	}
}

func impAccessOK(f *Fake) {
	impUp(impAccess("can_edit_session", true), impAccess("can_read_session", true))(f)
}

// ---- instructor view: a small world of sessions, assignments, classes, plans ----

type impPlanKey struct{ session, class, week string }

type impWorld struct {
	mu    sync.Mutex
	plans map[impPlanKey]map[string]any
}

// Tokens: each synthetic account has its own access token; the fake Auth
// resolves them. The scenarios put the token in the ACCESS run value.
var (
	impTokenInstructor = syntheticJWT(farFutureExp + 11)
	impTokenPeer       = syntheticJWT(farFutureExp + 12)
	impTokenOwner      = syntheticJWT(farFutureExp + 13)
	impTokenOther      = syntheticJWT(farFutureExp + 14)
)

func impVarsFor(token string) map[string]string {
	return map[string]string{"ACCESS": token, "REFRESH": "refresh-placeholder"}
}

var impAccounts = map[string]struct{ id, email string }{
	impTokenInstructor: {impInstructorID, "ivy.instructor@example.test"},
	impTokenPeer:       {impPeerID, "pat.peer@example.test"},
	impTokenOwner:      {impOwnerID, "olive.owner@example.test"},
	impTokenOther:      {impOtherID, "otto.other@example.test"},
}

func impBearerOf(r *http.Request) string {
	return strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
}

// newImpWorld installs Auth (token to account) and the instructor tables/RPCs.
// The world models what RLS does upstream, so each scenario shows which rows
// each kind of caller gets: the instructor linked to impAsgID sees its two
// classes; the peer sees only its own; the owner and an unrelated account have
// no links and so see nothing, and can plan nothing.
func newImpWorld() *impWorld { return &impWorld{plans: map[impPlanKey]map[string]any{}} }

type impAsgRow struct{ id, name, account string }
type impClassRow struct{ id, assignment, code, level, start, end string }

var impAssignments = []impAsgRow{{impAsgID, "Ivy Instructor", impInstructorID}, {impAsg2ID, "Pat Peer", impPeerID}}
var impClasses = []impClassRow{
	{impClassID, impAsgID, "90001", "Splash 1", "17:30", "18:00"},
	{impClass2ID, impAsgID, "90002", "Splash 2", "17:00", "17:30"},
	{impPeerClassID, impAsg2ID, "90003", "Splash 3", "18:00", "18:30"},
}

func impLessonWeeks() map[string]bool { return map[string]bool{impWeek: true, impWeek2: true} }

func (w *impWorld) user(r *http.Request) string { return impAccounts[impBearerOf(r)].id }

func (w *impWorld) canPlan(user, session, class, week string) bool {
	if session != impSID || !impLessonWeeks()[week] {
		return false
	}
	for _, c := range impClasses {
		if c.id != class {
			continue
		}
		for _, a := range impAssignments {
			if a.id == c.assignment && a.account == user {
				return true
			}
		}
	}
	return false
}

func (w *impWorld) register(f *Fake) {
	f.On("GET", "/auth/v1/user", func(wr http.ResponseWriter, r *http.Request) {
		account, ok := impAccounts[impBearerOf(r)]
		if !ok {
			impReply(wr, 401, `{"msg":"invalid JWT"}`)
			return
		}
		impReply(wr, 200, fmt.Sprintf(`{"id":%q,"email":%q}`, account.id, account.email))
	})
	f.On("POST", "/rest/v1/rpc/instructor_sessions", func(wr http.ResponseWriter, r *http.Request) {
		user := w.user(r)
		for _, a := range impAssignments {
			if a.account == user {
				impReply(wr, 200, fmt.Sprintf(`[{"session_id":%q,"session_day":"Monday","session_season":"Fall","session_year":2026,"start_date":"2026-09-14","end_date":"2026-12-07","location":"Lakeside Pool","assignment_id":%q,"assignment_name":%q}]`, impSID, a.id, a.name))
				return
			}
		}
		impReply(wr, 200, `[]`)
	})
	f.On("GET", "/rest/v1/instructor_assignments", func(wr http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		session, _ := impEq(q, "session_id")
		account, _ := impEq(q, "account_id")
		out := []map[string]any{}
		for _, a := range impAssignments {
			if session == impSID && a.account == account && account == w.user(r) {
				out = append(out, map[string]any{"id": a.id, "name": a.name})
			}
		}
		raw, _ := json.Marshal(out)
		impReply(wr, 200, string(raw))
	})
	f.On("GET", "/rest/v1/instructor_classes", func(wr http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		assignment, _ := impEq(q, "assignment_id")
		out := []map[string]any{}
		// PostgREST orders by start_time then id.
		var matching []impClassRow
		for _, c := range impClasses {
			if c.assignment == assignment {
				matching = append(matching, c)
			}
		}
		for i := 0; i < len(matching); i++ {
			for j := i + 1; j < len(matching); j++ {
				if matching[j].start < matching[i].start || (matching[j].start == matching[i].start && matching[j].id < matching[i].id) {
					matching[i], matching[j] = matching[j], matching[i]
				}
			}
		}
		for _, c := range matching {
			out = append(out, map[string]any{"id": c.id, "session_id": impSID, "assignment_id": c.assignment, "code": c.code, "level": c.level, "start_time": c.start, "end_time": c.end})
		}
		raw, _ := json.Marshal(out)
		impReply(wr, 200, string(raw))
	})
	f.On("POST", "/rest/v1/rpc/can_plan_class", func(wr http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		session, _ := body["p_session"].(string)
		class, _ := body["p_class"].(string)
		week, _ := body["p_week"].(string)
		if _, err := time.Parse("2006-01-02", week); err != nil {
			impReply(wr, 400, fmt.Sprintf(`{"code":"22007","message":"invalid input syntax for type date: %q"}`, week))
			return
		}
		if !impUUID.MatchString(session) || !impUUID.MatchString(class) {
			impReply(wr, 400, `{"code":"22P02","message":"invalid input syntax for type uuid"}`)
			return
		}
		impReply(wr, 200, fmt.Sprintf("%t", w.canPlan(w.user(r), session, class, week)))
	})
	f.On("GET", "/rest/v1/instructor_plans", func(wr http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		session, _ := impEq(q, "session_id")
		class, _ := impEq(q, "class_id")
		week, _ := impEq(q, "week")
		w.mu.Lock()
		plan, ok := w.plans[impPlanKey{session, class, week}]
		w.mu.Unlock()
		if !ok || !w.canPlan(w.user(r), session, class, week) {
			impReply(wr, 200, `[]`)
			return
		}
		raw, _ := json.Marshal([]any{plan})
		impReply(wr, 200, string(raw))
	})
	f.On("POST", "/rest/v1/instructor_plans", func(wr http.ResponseWriter, r *http.Request) {
		body := jsonBody(r)
		session, _ := body["session_id"].(string)
		class, _ := body["class_id"].(string)
		week, _ := body["week"].(string)
		if !w.canPlan(w.user(r), session, class, week) || body["updated_by"] != w.user(r) {
			impReply(wr, 403, `{"code":"42501","message":"new row violates row-level security policy for table \"instructor_plans\""}`)
			return
		}
		plan := map[string]any{"session_id": session, "class_id": class, "week": week, "rows": body["rows"], "curriculum_level": body["curriculum_level"], "updated_at": "2026-09-14T22:00:00+00:00"}
		w.mu.Lock()
		w.plans[impPlanKey{session, class, week}] = plan
		w.mu.Unlock()
		raw, _ := json.Marshal([]any{plan})
		impReply(wr, 201, string(raw))
	})
}

func (w *impWorld) seedPlan(session, class, week, rows string) {
	var parsed any
	_ = json.Unmarshal([]byte(rows), &parsed)
	w.plans[impPlanKey{session, class, week}] = map[string]any{"session_id": session, "class_id": class, "week": week, "rows": parsed, "curriculum_level": "Splash1", "updated_at": "2026-09-10T12:00:00+00:00"}
}

var impUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

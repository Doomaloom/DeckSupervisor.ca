package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/gorilla/mux"
	"github.com/xuri/excelize/v2"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

func mountSchematicsServer(t *testing.T, handler http.HandlerFunc) *mux.Router {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			_, _ = io.WriteString(w, `{"id":"`+httpAuthorID+`","email":"user@example.invalid"}`)
			return
		}
		handler(w, r)
	}))
	t.Cleanup(upstream.Close)

	api := handlers.NewAPI(handlers.Deps{
		Config: config.FromLookup(func(k string) (string, bool) {
			v, ok := map[string]string{
				"SUPABASE_URL":      upstream.URL,
				"SUPABASE_ANON_KEY": "anon-key",
			}[k]
			return v, ok
		}),
	})
	s := &server{api: api}
	return handlerTestRouter(s)
}

func TestSchematicsAuthValidationAndEndpoints(t *testing.T) {
	r := mountSchematicsServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/v1/schematics":
			if r.URL.Query().Get("session_id") == "eq."+httpSessionID {
				_, _ = io.WriteString(w, `[{"session_id":"`+httpSessionID+`","data":{"version":1,"cover":true},"revision":2,"updated_at":"2026-09-01T10:00:00Z"}]`)
				return
			}
			if r.URL.Query().Get("session_id") == "eq.00000000-0000-4000-8000-000000000099" {
				_, _ = io.WriteString(w, `[]`)
				return
			}
			if strings.HasPrefix(r.URL.Query().Get("session_id"), "in.(") {
				_, _ = io.WriteString(w, `[{"session_id":"`+httpSessionID+`","data":{"version":1},"revision":2,"updated_at":"2026-09-01T10:00:00Z"}]`)
				return
			}
			t.Fatalf("unexpected query %v", r.URL.Query())
		case "/rest/v1/rpc/save_schematic":
			var args map[string]any
			_ = json.NewDecoder(r.Body).Decode(&args)
			switch int(args["p_expected_revision"].(float64)) {
			case 99:
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"code":"40001","message":"stale"}`)
			case 88:
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, `{"code":"23514","message":"unknown instructor"}`)
			case 77:
				w.WriteHeader(http.StatusForbidden)
				_, _ = io.WriteString(w, `{"code":"42501","message":"not allowed"}`)
			default:
				_, _ = io.WriteString(w, `{"session_id":"`+httpSessionID+`","data":{"version":1},"revision":3,"updated_at":"2026-09-01T10:05:00Z"}`)
			}
		default:
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
	})

	// Guest 401 on all 4 routes.
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/schematics?sessionIds=" + httpSessionID},
		{"GET", "/api/schematics/" + httpSessionID},
		{"PUT", "/api/schematics/" + httpSessionID},
		{"POST", "/api/schematic-maker"},
	} {
		w := doReq(r, tc.method, tc.path, "", false)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s unauth = %d", tc.method, tc.path, w.Code)
		}
	}

	// GET batch: invalid UUID and >100 UUIDs -> 400.
	if w := doReq(r, "GET", "/api/schematics?sessionIds=bad", "", true); w.Code != http.StatusBadRequest {
		t.Fatalf("invalid sessionIds = %d", w.Code)
	}
	if w := doReq(r, "GET", "/api/schematics?sessionIds="+httpSessionID+",", "", true); w.Code != http.StatusBadRequest {
		t.Fatalf("trailing comma = %d", w.Code)
	}
	many := make([]string, 101)
	for i := range many {
		many[i] = fmt.Sprintf("00000000-0000-4000-8000-%012d", i+1)
	}
	if w := doReq(r, "GET", "/api/schematics?sessionIds="+strings.Join(many, ","), "", true); w.Code != http.StatusBadRequest {
		t.Fatalf("101 sessionIds = %d", w.Code)
	}

	// GET batch valid -> 200 {"schematics": [...]}
	w := doReq(r, "GET", "/api/schematics?sessionIds="+httpSessionID+",00000000-0000-4000-8000-000000000099", "", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"schematics":[{`) {
		t.Fatalf("GET batch = %d %s", w.Code, w.Body.String())
	}

	// GET single: 404 on missing/unreadable, 200 flat object on found.
	if w := doReq(r, "GET", "/api/schematics/00000000-0000-4000-8000-000000000099", "", true); w.Code != http.StatusNotFound {
		t.Fatalf("GET missing = %d", w.Code)
	}
	w = doReq(r, "GET", "/api/schematics/"+httpSessionID, "", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"revision":2`) || strings.Contains(w.Body.String(), `"schematic":`) {
		t.Fatalf("GET single = %d %s", w.Code, w.Body.String())
	}

	// PUT validation: unknown fields, missing expected_revision, >1 MiB, schematics_no_names -> 400.
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"version":1},"expected_revision":1,"extra":true}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("unknown field = %d", w.Code)
	}
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"version":1}}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("missing expected_revision = %d", w.Code)
	}
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"names":["Alice"]},"expected_revision":0}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("schematics_no_names = %d", w.Code)
	}
	oversize := `{"data":{"version":1},"expected_revision":0,"pad":"` + strings.Repeat("a", 1<<20) + `"}`
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, oversize, true); w.Code != http.StatusBadRequest {
		t.Fatalf("oversize = %d", w.Code)
	}

	// PUT DB error mappings: 40001 -> 409, 23514 -> 400, 42501 -> 403.
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"version":1},"expected_revision":99}`, true); w.Code != http.StatusConflict {
		t.Fatalf("stale = %d %s", w.Code, w.Body.String())
	}
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"version":1},"expected_revision":88}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("23514 = %d %s", w.Code, w.Body.String())
	}
	if w := doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"version":1},"expected_revision":77}`, true); w.Code != http.StatusForbidden {
		t.Fatalf("42501 = %d %s", w.Code, w.Body.String())
	}

	// PUT valid -> 200 flat object.
	w = doReq(r, "PUT", "/api/schematics/"+httpSessionID, `{"data":{"version":1},"expected_revision":2}`, true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"revision":3`) {
		t.Fatalf("PUT valid = %d %s", w.Code, w.Body.String())
	}
}

func TestSchematicMakerAuthInputAndInMemoryOutput(t *testing.T) {
	capsJSON := `{"accountId":"` + httpAuthorID + `","emailConfirmed":true,"roles":[{"role":"programmer","programId":"` + httpProgID + `","scopes":[{"centreId":"` + httpCentreID + `"}]}],"designations":[]}`
	r := mountSchematicsServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rest/v1/rpc/my_capabilities" {
			_, _ = io.WriteString(w, capsJSON)
			return
		}
		t.Fatalf("unexpected upstream %s", r.URL.Path)
	})

	validOne := `{"classes":[{"code":"SW-101","label":"Swimmer 1","location":"Cedar Pool","start":"2026-09-12 09:00 AM","end":"2026-09-12 09:30 AM","capacity":8,"registered":6}]}`

	// Unconfirmed, plain instructor, programmer without scopes -> 403.
	for _, caps := range []string{
		`{"accountId":"` + httpAuthorID + `","emailConfirmed":false,"roles":[],"designations":[{"programId":"` + httpProgID + `"}]}`,
		`{"accountId":"` + httpAuthorID + `","emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`,
		`{"accountId":"` + httpAuthorID + `","emailConfirmed":true,"roles":[{"role":"programmer","programId":"` + httpProgID + `","scopes":[]}],"designations":[]}`,
	} {
		capsJSON = caps
		if w := doReq(r, "POST", "/api/schematic-maker", validOne, true); w.Code != http.StatusForbidden {
			t.Fatalf("unauthorized caps %s -> %d", caps, w.Code)
		}
	}

	// Confirmed programmer with scope -> allowed; test strict JSON & multipart rejection.
	capsJSON = `{"accountId":"` + httpAuthorID + `","emailConfirmed":true,"roles":[{"role":"programmer","programId":"` + httpProgID + `","scopes":[{"centreId":"` + httpCentreID + `"}]}],"designations":[]}`

	mpReq := httptest.NewRequest("POST", "/api/schematic-maker", strings.NewReader("--b\r\nContent-Disposition: form-data; name=\"csv_file\"\r\n\r\nhi\r\n--b--\r\n"))
	mpReq.Header.Set("Content-Type", "multipart/form-data; boundary=b")
	mpReq.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: "tok"})
	mpW := httptest.NewRecorder()
	r.ServeHTTP(mpW, mpReq)
	if mpW.Code != http.StatusBadRequest {
		t.Fatalf("multipart = %d", mpW.Code)
	}

	// Missing or invalid fields must still fail before generation.
	if w := doReq(r, "POST", "/api/schematic-maker", `{"classes":[]}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("empty classes = %d", w.Code)
	}
	if w := doReq(r, "POST", "/api/schematic-maker", `{"classes":[{"code":"A","label":"L","location":"P","start":"09:00","end":"09:30","capacity":-1,"registered":0}]}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("negative capacity = %d", w.Code)
	}
	if w := doReq(r, "POST", "/api/schematic-maker", `{"classes":[{"code":"A","label":"L","location":"P","start":"09:00","end":"09:30","capacity":5,"registered":0}],"extra":1}`, true); w.Code != http.StatusBadRequest {
		t.Fatalf("extra field = %d", w.Code)
	}
	// Verify zero temp files are created (FD-29).
	tmpDir := t.TempDir()
	t.Setenv("TMPDIR", tmpDir)

	// Single location -> XLSX.
	w := doReq(r, "POST", "/api/schematic-maker", validOne, true)
	if w.Code != http.StatusOK {
		t.Fatalf("single location = %d %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	if w.Header().Get("Content-Type") != "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" {
		t.Fatalf("Content-Type = %q", w.Header().Get("Content-Type"))
	}
	if !bytes.HasPrefix(w.Body.Bytes(), []byte("PK\x03\x04")) {
		t.Fatalf("expected XLSX zip signature")
	}

	// Supervisor designation + two locations -> ZIP.
	capsJSON = `{"accountId":"` + httpAuthorID + `","emailConfirmed":true,"roles":[],"designations":[{"programId":"` + httpProgID + `"}]}`
	twoLocs := `{"classes":[
		{"code":"SW-101","label":"Swimmer 1","location":"Cedar Pool","start":"09:00","end":"09:30","capacity":8,"registered":6},
		{"code":"SW-202","label":"Swimmer 2","location":"Maple Pool","start":"10:00","end":"10:45","capacity":10,"registered":5}
	]}`
	w = doReq(r, "POST", "/api/schematic-maker", twoLocs, true)
	if w.Code != http.StatusOK {
		t.Fatalf("two locations = %d %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("Content-Type = %q", w.Header().Get("Content-Type"))
	}
	zr, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil || len(zr.File) != 2 {
		t.Fatalf("zip entries = %d, err = %v", len(zr.File), err)
	}

	entries, err := os.ReadDir(tmpDir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("expected zero temp files in %s, got %d (%v)", tmpDir, len(entries), err)
	}
}

func TestSchematicMakerLargeFacility(t *testing.T) {
	r := mountSchematicsServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/v1/rpc/my_capabilities" {
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"accountId":"`+httpAuthorID+`","emailConfirmed":true,"roles":[],"designations":[{"programId":"`+httpProgID+`"}]}`)
	})
	post := func(rows []string) *httptest.ResponseRecorder {
		return doReq(r, "POST", "/api/schematic-maker", `{"classes":[`+strings.Join(rows, ",")+`]}`, true)
	}
	row := func(i int, location string) string {
		hour := 8 + i%12
		return fmt.Sprintf(`{"code":"%08d","label":"Splash","location":"%s","start":"%02d:00","end":"%02d:30","capacity":5,"registered":0}`, i, location, hour, hour)
	}
	rows := make([]string, 623)
	for i := range rows {
		rows[i] = row(i, "Cedar Pool")
	}
	w := post(rows)
	if w.Code != http.StatusOK {
		t.Fatalf("large facility = %d", w.Code)
	}
	book, err := excelize.OpenReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	defer book.Close()
	cells, err := book.GetRows("Schedule")
	if err != nil {
		t.Fatal(err)
	}
	counts := make(map[string]int)
	for _, line := range cells {
		for _, cell := range line {
			counts[cell]++
		}
	}
	for i := range rows {
		if counts[fmt.Sprintf("%08d", i)] != 1 {
			t.Fatalf("expected exactly one occurrence of code %08d", i)
		}
	}
	// Per-request bounds apply to the bytes and the number of workbooks.
	for i := range rows {
		rows[i] = row(i, fmt.Sprintf("Pool %d", i))
	}
	if w := post(rows); w.Code != http.StatusBadRequest {
		t.Fatalf("excessive workbook count = %d", w.Code)
	}
	if w := post([]string{row(0, "Pool") + strings.Repeat(" ", maxSchematicBodyBytes)}); w.Code != http.StatusBadRequest {
		t.Fatalf("oversize JSON = %d", w.Code)
	}
	w = post([]string{row(0, "Pool A"), row(1, "Pool-A")})
	zr, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil || len(zr.File) != 2 || zr.File[0].Name == zr.File[1].Name {
		t.Fatalf("expected two distinct workbook filenames, status %d, error %v", w.Code, err)
	}
}

func TestSchematicAndSetupRoutesRequireSignIn(t *testing.T) {
	r := mountSchematicsServer(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected upstream request %s", r.URL.Path)
	})
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/schematics?sessionIds=" + httpSessionID},
		{"GET", "/api/schematics/" + httpSessionID},
		{"PUT", "/api/schematics/" + httpSessionID},
		{"POST", "/api/schematic-maker"},
		{"GET", "/api/sessions/" + httpSessionID + "/setup"},
		{"PATCH", "/api/sessions/" + httpSessionID + "/setup"},
	} {
		w := doReq(r, tc.method, tc.path, "", false)
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s: got %d, want 401", tc.method, tc.path, w.Code)
		}
	}
}

func TestSessionSetupProgress(t *testing.T) {
	const result = `{"step":null,"acceptedRevision":1,"dayOneStatus":"skipped"}`
	r := mountSchematicsServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/v1/rpc/session_setup" || r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("unexpected request %s", r.URL.Path)
		}
		var args struct {
			Session string          `json:"p_session"`
			Patch   json.RawMessage `json:"p_patch"`
		}
		if json.NewDecoder(r.Body).Decode(&args) != nil || args.Session != httpSessionID || (string(args.Patch) != "null" && string(args.Patch) != `{"step":null}`) {
			t.Errorf("unexpected args %+v", args)
		}
		io.WriteString(w, result)
	})
	path := "/api/sessions/" + httpSessionID + "/setup"
	for _, method := range []string{"GET", "PATCH"} {
		if w := doRostersReq(r, method, path, "", false); w.Code != 401 {
			t.Errorf("anonymous %s=%d", method, w.Code)
		}
		w := doRostersReq(r, method, path, `{"step":null}`, true)
		if w.Code != 200 || strings.TrimSpace(w.Body.String()) != result || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s=%d %s", method, w.Code, w.Body.String())
		}
	}
	for _, body := range []string{`{}`, `{"accountId":"x"}`, `{"step":"print"}`, `{"acceptedRevision":0}`, `{"acceptedRevision":1}`, `{"acceptedRevision":1,"expectedSessionRevision":null}`, `{"expectedSessionRevision":2}`, `{"dayOneStatus":null}`, `{"dayOneStatus":"done"}`} {
		if w := doRostersReq(r, "PATCH", path, body, true); w.Code != 400 {
			t.Errorf("invalid %s=%d", body, w.Code)
		}
	}
}

func TestSaveSchematicSchedule(t *testing.T) {
	r := mountSchematicsServer(t, func(w http.ResponseWriter, r *http.Request) {
		var args struct {
			Session         string           `json:"p_session"`
			Classes         []map[string]any `json:"p_classes"`
			Revision        int              `json:"p_expected_revision"`
			SessionRevision int              `json:"p_expected_session_revision"`
		}
		if r.URL.Path != "/rest/v1/rpc/save_schematic_schedule" || r.Header.Get("Authorization") != "Bearer tok" || json.NewDecoder(r.Body).Decode(&args) != nil || args.Session != httpSessionID || args.Revision != 3 || args.SessionRevision != 7 || len(args.Classes) != 1 || args.Classes[0]["session_instructor_id"] != httpAuthorID {
			t.Errorf("unexpected schedule save %s %+v", r.URL.Path, args)
		}
		io.WriteString(w, `{"revision":4,"session_revision":8,"data":{},"classes":[{"code":"001","active":true}]}`)
	})
	path := "/api/schematics/" + httpSessionID
	const base = `{"data":{},"expected_revision":3`
	classes := `,"classes":[{"code":"001","level":"Swimmer 1","session_instructor_id":"` + httpAuthorID + `","start_time":"10:00","end_time":"10:30"}]`
	const revision = `,"expected_session_revision":7`
	for _, suffix := range []string{classes, revision, revision + `,"classes":[]`} {
		if w := doRostersReq(r, "PUT", path, base+suffix+"}", true); w.Code != 400 {
			t.Errorf("incomplete input status %d", w.Code)
		}
	}
	if w := doRostersReq(r, "PUT", path, base+classes+revision+"}", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"session_revision":8`) || !strings.Contains(w.Body.String(), `"code":"001"`) {
		t.Fatalf("save %d %s", w.Code, w.Body.String())
	}
}

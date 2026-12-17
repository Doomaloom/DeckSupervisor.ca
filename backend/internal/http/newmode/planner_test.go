package newmode

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

const (
	plannerCreatorID      = "00000000-0000-4000-8000-000000000061"
	plannerCollabID       = "00000000-0000-4000-8000-000000000062"
	plannerStrangerID     = "00000000-0000-4000-8000-000000000063"
	plannerConfiguredOrig = "https://planner.example.test"
)

type plannerHarness struct {
	userReads, capabilityReads atomic.Int32
	router                     *mux.Router
	now                        *atomic.Pointer[time.Time]
	capsMu                     sync.RWMutex
	caps                       map[string]string
}

func (h *plannerHarness) setCap(uid, val string) {
	h.capsMu.Lock()
	defer h.capsMu.Unlock()
	h.caps[uid] = val
}

func (h *plannerHarness) getCap(uid string) string {
	h.capsMu.RLock()
	defer h.capsMu.RUnlock()
	return h.caps[uid]
}

func mountPlannerServer(t *testing.T) *plannerHarness {
	t.Helper()
	var nowPtr atomic.Pointer[time.Time]
	start := time.Date(2026, 9, 12, 9, 0, 0, 0, time.UTC)
	nowPtr.Store(&start)

	h := &plannerHarness{
		now: &nowPtr,
		caps: map[string]string{
			plannerCreatorID:  `{"accountId":"` + plannerCreatorID + `","emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`,
			plannerCollabID:   `{"accountId":"` + plannerCollabID + `","emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`,
			plannerStrangerID: `{"accountId":"` + plannerStrangerID + `","emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`,
		},
	}

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		tok := ""
		if c, err := r.Cookie("decksupervisor_access_token"); err == nil {
			tok = c.Value
		} else if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ") {
			tok = strings.TrimPrefix(auth, "Bearer ")
		}
		uid := plannerCreatorID
		switch tok {
		case "collab":
			uid = plannerCollabID
		case "stranger":
			uid = plannerStrangerID
		}
		switch r.URL.Path {
		case "/auth/v1/user":
			h.userReads.Add(1)
			_, _ = io.WriteString(w, `{"id":"`+uid+`","email":"user@example.invalid"}`)
		case "/rest/v1/rpc/my_capabilities":
			h.capabilityReads.Add(1)
			_, _ = io.WriteString(w, h.getCap(uid))
		default:
			t.Fatalf("unexpected upstream %s", r.URL.Path)
		}
	}))
	t.Cleanup(upstream.Close)

	api := handlers.NewAPI(handlers.Deps{
		Now: func() time.Time { return *nowPtr.Load() },
		Config: config.FromLookup(func(k string) (string, bool) {
			v, ok := map[string]string{
				"DATA_VERSION":         "2",
				"ALLOWED_ORIGINS":      plannerConfiguredOrig,
				"SESSION_ENVELOPE_KEY": "cTdacjEhbVB4OUx3MyNUbjVWYjgmS2MySGQ0Rmc2SnM=",
				"SUPABASE_URL":         upstream.URL,
				"SUPABASE_ANON_KEY":    "anon-key",
			}[k]
			return v, ok
		}),
	})
	s := &server{api: api}
	r := mux.NewRouter()
	s.registerPlanner(r)
	h.router = r
	return h
}

func doPlannerReq(r *mux.Router, method, path, body, token string, headers ...string) *httptest.ResponseRecorder {
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if token != "" {
		req.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: token})
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func cleanPlannerDatasetJSON() string {
	return `{
		"sourceFileName": "schedule.csv",
		"classes": [{
			"classKey": "Mo|09:00|Swimmer1|Cedar",
			"serviceName": "Swimmer 1",
			"laneIndex": 0,
			"planningStatus": "active",
			"plannedMoveType": "new_time",
			"plannedMoveTime": "10:00 AM",
			"plannedMoveTargetClassKey": "",
			"barcodeCancelledAt": "",
			"participantIds": ["swimmer-a1", "00000000-0000-4000-8000-000000000001"]
		}],
		"participants": [
			{"id": "swimmer-a1", "name": "Alice Swimmer", "phone": "", "email": "", "classKey": "Mo|09:00|Swimmer1|Cedar"},
			{"id": "00000000-0000-4000-8000-000000000001", "name": "Bob Swimmer", "label": "Bob Swimmer"}
		],
		"callRecords": {}
	}`
}

func TestPlannerGuest401OnAllRoutes(t *testing.T) {
	h := mountPlannerServer(t)
	routes := []struct{ method, path string }{
		{"POST", "/api/planner-shares"},
		{"POST", "/api/planner-shares/ABC234/join"},
		{"GET", "/api/planner-shares/ABC234?participantId=p1"},
		{"POST", "/api/planner-shares/ABC234/heartbeat"},
		{"POST", "/api/planner-shares/ABC234/leave"},
		{"POST", "/api/planner-shares/ABC234/close"},
		{"POST", "/api/planner-shares/ABC234/call-record"},
		{"POST", "/api/planner-shares/ABC234/class-lanes"},
		{"POST", "/api/planner-shares/ABC234/class-metadata"},
		{"POST", "/api/planner-shares/ABC234/class-move"},
		{"POST", "/api/planner-shares/ABC234/class-status"},
		{"POST", "/api/planner-shares/ABC234/details"},
		{"POST", "/api/planner-shares/ABC234/save-state"},
	}
	for _, rt := range routes {
		w := doPlannerReq(h.router, rt.method, rt.path, `{}`, "")
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s guest = %d, want 401", rt.method, rt.path, w.Code)
		}
	}
}

func TestPlannerCreateOpaqueIDsContactChecksShareURLAndCap(t *testing.T) {
	h := mountPlannerServer(t)

	// Opaque ID validation -> 400 on missing ID, whitespace, @, or >=7 consecutive digits in IDs.
	// Note: participants[].name / label / displayName with spaces is allowed (CSV-imported datasets).
	badDatasets := []string{
		`{"dataset":{"participants":[{"name":"Alice Swimmer"}]}}`,
		`{"dataset":{"participants":[{"id":"Jane Doe"}]}}`,
		`{"dataset":{"participants":[{"id":"jane@example.com"}]}}`,
		`{"dataset":{"participants":[{"id":"4165550100"}]}}`,
		`{"dataset":{"students":[{"id":"stu-1","studentId":"4165550100"}]}}`,
		`{"dataset":{"swimmers":[{"id":"sw-1","swimmerId":"sw@pool.ca"}]}}`,
		`{"dataset":{"classes":[{"classKey":"c1","participantIds":["John Smith"]}]}}`,
		`{"dataset":{"classes":[{"classKey":"c1","waitingParticipantIds":["5551234"]}]}}`,
		`{"dataset":{"callRecords":{"alice@example.com":{"participantId":"p1"}}}}`,
	}
	for i, body := range badDatasets {
		w := doPlannerReq(h.router, "POST", "/api/planner-shares", body, "creator")
		if w.Code != http.StatusBadRequest {
			t.Errorf("badDataset[%d] = %d (%s)", i, w.Code, w.Body.String())
		}
	}

	// Non-empty contact fields, non-empty callRecords, or top-level callbackPhoneNumber/ccEmail rejected with 403 for plain instructor.
	for _, body := range []string{
		`{"dataset":{"participants":[{"id":"p1","phone":"416-555-0100"}]}}`,
		`{"dataset":{"participants":[{"id":"p1","email":"parent@example.com"}]}}`,
		`{"dataset":{"participants":[{"id":"p1","address":"123 Main St"}]}}`,
		`{"dataset":{"callbackPhoneNumber":"416-555-0100"}}`,
		`{"dataset":{"participants":[{"id":"p1"}],"callRecords":{"p1":{"participantId":"p1","status":"not_started"}}}}`,
		`{"dataset":` + cleanPlannerDatasetJSON() + `,"callbackPhoneNumber":"416-555-0100"}`,
		`{"dataset":` + cleanPlannerDatasetJSON() + `,"ccEmail":"coord@example.test"}`,
	} {
		w := doPlannerReq(h.router, "POST", "/api/planner-shares", body, "creator")
		if w.Code != http.StatusForbidden {
			t.Errorf("instructor restricted share = %d (%s), want 403", w.Code, w.Body.String())
		}
	}

	// Invalid locationOverrides on create -> 400.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares", `{"dataset":`+cleanPlannerDatasetJSON()+`,"locationOverrides":{"Cedar":""}}`, "creator"); w.Code != http.StatusBadRequest {
		t.Fatalf("empty locationOverride = %d, want 400", w.Code)
	}

	// Valid clean dataset (including participants[].name with spaces and empty phone/email) succeeds for instructor,
	// accepts locationOverrides, and builds shareUrl strictly from ALLOWED_ORIGINS[0].
	createBody := `{"dataset":` + cleanPlannerDatasetJSON() + `,"displayName":"Instructor A","allowedAccountIds":["` + plannerCollabID + `"],"locationOverrides":{"Cedar":"Cedar Community Pool"}}`
	w := doPlannerReq(h.router, "POST", "/api/planner-shares", createBody, "creator", "Origin", "https://evil.attacker.test")
	if w.Code != http.StatusCreated {
		t.Fatalf("create clean = %d %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	var created struct {
		Code                string            `json:"code"`
		ParticipantID       string            `json:"participantId"`
		HostParticipantID   string            `json:"hostParticipantId"`
		Version             int               `json:"version"`
		Dataset             map[string]any    `json:"dataset"`
		ShareURL            string            `json:"shareUrl"`
		AllowedAccountIDs   []string          `json:"allowedAccountIds"`
		LocationOverrides   map[string]string `json:"locationOverrides"`
		CallbackPhoneNumber string            `json:"callbackPhoneNumber"`
		CCEmail             string            `json:"ccEmail"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if len(created.Code) != 6 || created.Version != 1 || created.ParticipantID == "" || created.HostParticipantID != created.ParticipantID {
		t.Fatalf("unexpected created = %+v", created)
	}
	if created.LocationOverrides["Cedar"] != "Cedar Community Pool" {
		t.Fatalf("locationOverrides = %+v", created.LocationOverrides)
	}
	if created.ShareURL != plannerConfiguredOrig+"/session-planning?share="+created.Code {
		t.Fatalf("shareUrl = %q, want prefix %q", created.ShareURL, plannerConfiguredOrig)
	}
	if strings.Contains(created.ShareURL, "evil.attacker.test") {
		t.Fatalf("shareUrl leaked request Origin: %q", created.ShareURL)
	}

	// Supervisor designation CAN create share with CSV participant names, contact fields, callbackPhoneNumber, and ccEmail.
	h.setCap(plannerCreatorID, `{"accountId":"`+plannerCreatorID+`","emailConfirmed":true,"roles":[],"designations":[{"programId":"`+httpProgID+`"}]}`)
	supBody := `{"dataset":{"participants":[{"id":"p1","name":"Alice Swimmer","phone":"416-555-0100","email":"alice@example.test"}],"callRecords":{"p1":{"participantId":"p1","status":"not_started"}}},"locationOverrides":{"Main":"Main Pool"},"callbackPhoneNumber":"416-555-0199","ccEmail":"desk@example.test"}`
	supW := doPlannerReq(h.router, "POST", "/api/planner-shares", supBody, "creator")
	if supW.Code != http.StatusCreated {
		t.Fatalf("supervisor create with contact+name = %d %s", supW.Code, supW.Body.String())
	}
	var supCreated struct {
		Code                string            `json:"code"`
		ParticipantID       string            `json:"participantId"`
		HostParticipantID   string            `json:"hostParticipantId"`
		LocationOverrides   map[string]string `json:"locationOverrides"`
		CallbackPhoneNumber string            `json:"callbackPhoneNumber"`
		CCEmail             string            `json:"ccEmail"`
	}
	_ = json.Unmarshal(supW.Body.Bytes(), &supCreated)
	if supCreated.CallbackPhoneNumber != "416-555-0199" || supCreated.CCEmail != "desk@example.test" || supCreated.LocationOverrides["Main"] != "Main Pool" {
		t.Fatalf("supervisor top-level fields = %+v", supCreated)
	}
	// GET returns top-level hostParticipantId, locationOverrides, callbackPhoneNumber, ccEmail.
	getSup := doPlannerReq(h.router, "GET", "/api/planner-shares/"+supCreated.Code+"?participantId="+supCreated.ParticipantID, "", "creator")
	if getSup.Code != http.StatusOK {
		t.Fatalf("GET sup share = %d %s", getSup.Code, getSup.Body.String())
	}
	var gotSup struct {
		HostParticipantID   string            `json:"hostParticipantId"`
		LocationOverrides   map[string]string `json:"locationOverrides"`
		CallbackPhoneNumber string            `json:"callbackPhoneNumber"`
		CCEmail             string            `json:"ccEmail"`
	}
	_ = json.Unmarshal(getSup.Body.Bytes(), &gotSup)
	if gotSup.HostParticipantID != supCreated.ParticipantID || gotSup.CallbackPhoneNumber != "416-555-0199" || gotSup.CCEmail != "desk@example.test" || gotSup.LocationOverrides["Main"] != "Main Pool" {
		t.Fatalf("GET top-level fields = %+v", gotSup)
	}

	for i := 3; i <= 5; i++ {
		cw := doPlannerReq(h.router, "POST", "/api/planner-shares", `{"dataset":{"participants":[{"id":"p1","phone":"416-555-0100"}]}}`, "creator")
		if cw.Code != http.StatusCreated {
			t.Fatalf("create #%d = %d %s", i, cw.Code, cw.Body.String())
		}
	}
	// 6th active share -> 429 ErrRateLimited.
	w6 := doPlannerReq(h.router, "POST", "/api/planner-shares", `{"dataset":`+cleanPlannerDatasetJSON()+`}`, "creator")
	if w6.Code != http.StatusTooManyRequests {
		t.Fatalf("6th active share = %d, want 429", w6.Code)
	}

	// Advancing clock past 24h TTL expires the old 5 shares, allowing a new one.
	later := h.now.Load().Add(24*time.Hour + time.Second)
	h.now.Store(&later)
	wAfterTTL := doPlannerReq(h.router, "POST", "/api/planner-shares", `{"dataset":`+cleanPlannerDatasetJSON()+`}`, "creator")
	if wAfterTTL.Code != http.StatusCreated {
		t.Fatalf("after TTL = %d %s", wAfterTTL.Code, wAfterTTL.Body.String())
	}
}

func TestPlannerJoinGetMutationsConflictAndLifecycle(t *testing.T) {
	h := mountPlannerServer(t)

	// Create share allowing plannerCollabID.
	createBody := `{"dataset":` + cleanPlannerDatasetJSON() + `,"allowedAccountIds":["` + plannerCollabID + `"]}`
	cw := doPlannerReq(h.router, "POST", "/api/planner-shares", createBody, "creator")
	if cw.Code != http.StatusCreated {
		t.Fatalf("create = %d %s", cw.Code, cw.Body.String())
	}
	var created struct {
		Code          string `json:"code"`
		ParticipantID string `json:"participantId"`
	}
	_ = json.Unmarshal(cw.Body.Bytes(), &created)

	// Stranger cannot join -> 403.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/join", `{"displayName":"Stranger"}`, "stranger"); w.Code != http.StatusForbidden {
		t.Fatalf("stranger join = %d, want 403", w.Code)
	}

	// Collaborator can join -> 200.
	jw := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/join", `{"displayName":"Collab"}`, "collab")
	if jw.Code != http.StatusOK {
		t.Fatalf("collab join = %d %s", jw.Code, jw.Body.String())
	}
	var joined struct {
		ParticipantID string `json:"participantId"`
		Version       int    `json:"version"`
	}
	_ = json.Unmarshal(jw.Body.Bytes(), &joined)
	if joined.ParticipantID == "" || joined.Version != 1 {
		t.Fatalf("joined = %+v", joined)
	}

	// GET: padded participantId -> 400; creator's participantId used by collab -> 403; sinceVersion=1 -> unchanged.
	if w := doPlannerReq(h.router, "GET", "/api/planner-shares/"+created.Code+"?participantId=%20"+joined.ParticipantID, "", "collab"); w.Code != http.StatusBadRequest {
		t.Fatalf("GET padded participantId = %d, want 400", w.Code)
	}
	if w := doPlannerReq(h.router, "GET", "/api/planner-shares/"+created.Code+"?participantId="+created.ParticipantID, "", "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("GET wrong owner participantId = %d, want 403", w.Code)
	}
	gwUnchanged := doPlannerReq(h.router, "GET", "/api/planner-shares/"+created.Code+"?participantId="+joined.ParticipantID+"&sinceVersion=1", "", "collab")
	if gwUnchanged.Code != http.StatusOK || !strings.Contains(gwUnchanged.Body.String(), `"unchanged":true`) || !strings.Contains(gwUnchanged.Body.String(), `"dataset":null`) {
		t.Fatalf("GET unchanged = %d %s", gwUnchanged.Code, gwUnchanged.Body.String())
	}

	// Padded participantId on mutation -> 400 (FD-11); wrong owner -> 403; unknown field -> 400.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-status", `{"participantId":" `+joined.ParticipantID+` ","version":1,"classKey":"Mo|09:00|Swimmer1|Cedar","status":"cancelled"}`, "collab"); w.Code != http.StatusBadRequest {
		t.Fatalf("padded participantId = %d, want 400", w.Code)
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-status", `{"participantId":"`+created.ParticipantID+`","version":1,"classKey":"Mo|09:00|Swimmer1|Cedar","status":"cancelled"}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("wrong owner mutation = %d, want 403", w.Code)
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-status", `{"participantId":"`+joined.ParticipantID+`","version":1,"classKey":"Mo|09:00|Swimmer1|Cedar","status":"cancelled","unknownKey":1}`, "collab"); w.Code != http.StatusBadRequest {
		t.Fatalf("unknown field = %d, want 400", w.Code)
	}

	// Valid partial mutation on class-move preserves omitted plannedMoveTime!
	mw := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-move", `{"participantId":"`+joined.ParticipantID+`","version":1,"classKey":"Mo|09:00|Swimmer1|Cedar","plannedMoveType":"target_class"}`, "collab")
	if mw.Code != http.StatusOK || !strings.Contains(mw.Body.String(), `"version":2`) || !strings.Contains(mw.Body.String(), `"plannedMoveTime":"10:00 AM"`) {
		t.Fatalf("partial class-move = %d %s", mw.Code, mw.Body.String())
	}

	// Stale version on mutation -> 409 {"error":"conflict","version":2} (FD-12).
	sw := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-status", `{"participantId":"`+joined.ParticipantID+`","version":1,"classKey":"Mo|09:00|Swimmer1|Cedar","status":"cancelled"}`, "collab")
	if sw.Code != http.StatusConflict || !strings.Contains(sw.Body.String(), `"error":"conflict"`) || !strings.Contains(sw.Body.String(), `"version":2`) {
		t.Fatalf("stale version = %d %s", sw.Code, sw.Body.String())
	}

	// Other mutations: class-lanes, class-metadata, details (locationOverrides), save-state.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-lanes", `{"participantId":"`+joined.ParticipantID+`","version":2,"classLaneIndexes":{"Mo|09:00|Swimmer1|Cedar":3}}`, "collab"); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"laneIndex":3`) {
		t.Fatalf("class-lanes = %d %s", w.Code, w.Body.String())
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/class-metadata", `{"participantId":"`+joined.ParticipantID+`","version":3,"classKey":"Mo|09:00|Swimmer1|Cedar","barcodeCancelledAt":"2026-09-12T10:00:00Z"}`, "collab"); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"barcodeCancelledAt":"2026-09-12T10:00:00Z"`) {
		t.Fatalf("class-metadata = %d %s", w.Code, w.Body.String())
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/details", `{"participantId":"`+joined.ParticipantID+`","version":4,"locationOverrides":{"Cedar":"Cedar Pool"}}`, "collab"); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"Cedar":"Cedar Pool"`) {
		t.Fatalf("details = %d %s", w.Code, w.Body.String())
	}
	// Plain instructor cannot set callbackPhoneNumber in /details -> 403.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/details", `{"participantId":"`+joined.ParticipantID+`","version":5,"callbackPhoneNumber":"416-555-0100"}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("instructor details phone = %d, want 403", w.Code)
	}

	call := func(body, token string) *httptest.ResponseRecorder {
		t.Helper()
		beforeUser, beforeCaps := h.userReads.Load(), h.capabilityReads.Load()
		w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/call-record", body, token)
		if users, caps := h.userReads.Load()-beforeUser, h.capabilityReads.Load()-beforeCaps; users != 1 || caps != 1 {
			t.Fatalf("provider reads user=%d capabilities=%d", users, caps)
		}
		return w
	}
	// call-record: plain instructor -> 403; programmer with non-empty scopes -> 200 and preserves omitted fields!
	if w := call(`{"participantId":"`+joined.ParticipantID+`","version":5,"participantRecordId":"swimmer-a1","update":{"status":"called"}}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("instructor call-record = %d, want 403", w.Code)
	}
	h.setCap(plannerCreatorID, `{"accountId":"`+plannerCreatorID+`","emailConfirmed":true,"roles":[{"role":"programmer","programId":"`+httpProgID+`","scopes":[{"centreId":"`+httpCentreID+`"}]}],"designations":[]}`)
	crw := call(`{"participantId":"`+joined.ParticipantID+`","version":5,"participantRecordId":"swimmer-a1","update":{"status":"called"}}`, "creator")
	// Creator cannot use collab's participantId -> 403!
	if crw.Code != http.StatusForbidden {
		t.Fatalf("creator using collab participantId = %d, want 403", crw.Code)
	}
	crw = call(`{"participantId":"`+created.ParticipantID+`","version":5,"participantRecordId":"swimmer-a1","update":{"status":"called","classKey":"Mo|09:00|Swimmer1|Cedar"}}`, "creator")
	if crw.Code != http.StatusOK || !strings.Contains(crw.Body.String(), `"version":6`) || !strings.Contains(crw.Body.String(), `"classKey":"Mo|09:00|Swimmer1|Cedar"`) || !strings.Contains(crw.Body.String(), `"hostParticipantId":"`+created.ParticipantID+`"`) {
		t.Fatalf("programmer call-record = %d %s", crw.Code, crw.Body.String())
	}
	crw2 := call(`{"participantId":"`+created.ParticipantID+`","version":6,"participantRecordId":"swimmer-a1","update":{"notes":"left vm"}}`, "creator")
	if crw2.Code != http.StatusOK || !strings.Contains(crw2.Body.String(), `"version":7`) || !strings.Contains(crw2.Body.String(), `"status":"called"`) || !strings.Contains(crw2.Body.String(), `"notes":"left vm"`) {
		t.Fatalf("partial call-record merge = %d %s", crw2.Code, crw2.Body.String())
	}

	// save-state validates locationOverrides (400 if empty value) and partial-merges without clearing existing fields.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/save-state", `{"participantId":"`+joined.ParticipantID+`","version":7,"locationOverrides":{"Cedar":""}}`, "collab"); w.Code != http.StatusBadRequest {
		t.Fatalf("save-state invalid locationOverrides = %d, want 400", w.Code)
	}
	if denied := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/save-state", `{"participantId":"`+joined.ParticipantID+`","version":7,"classStatuses":{"Mo|09:00|Swimmer1|Cedar":"pending_cancellation"}}`, "collab"); denied.Code != http.StatusForbidden {
		t.Fatalf("instructor mutation after restricted data = %d, want 403", denied.Code)
	}
	ssw := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/save-state", `{"participantId":"`+created.ParticipantID+`","version":7,"classStatuses":{"Mo|09:00|Swimmer1|Cedar":"pending_cancellation"}}`, "creator")
	if ssw.Code != http.StatusOK || !strings.Contains(ssw.Body.String(), `"version":8`) || !strings.Contains(ssw.Body.String(), `"laneIndex":3`) || !strings.Contains(ssw.Body.String(), `"Cedar":"Cedar Pool"`) {
		t.Fatalf("save-state = %d %s", ssw.Code, ssw.Body.String())
	}

	// Heartbeat: padded -> 400; valid -> 200.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/heartbeat", `{"participantId":" `+joined.ParticipantID+`"}`, "collab"); w.Code != http.StatusBadRequest {
		t.Fatalf("heartbeat padded = %d, want 400", w.Code)
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/heartbeat", `{"participantId":"`+joined.ParticipantID+`"}`, "collab"); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"ok":true`) {
		t.Fatalf("heartbeat = %d %s", w.Code, w.Body.String())
	}

	// Leave: collab cannot remove creator -> 403; collab removes self -> 200; subsequent GET -> 403.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/leave", `{"participantId":"`+created.ParticipantID+`"}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("collab leave creator = %d, want 403", w.Code)
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/close", `{"participantId":"`+joined.ParticipantID+`"}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("collab close = %d, want 403", w.Code)
	}
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/leave", `{"participantId":"`+joined.ParticipantID+`"}`, "collab"); w.Code != http.StatusOK {
		t.Fatalf("collab leave self = %d %s", w.Code, w.Body.String())
	}
	if w := doPlannerReq(h.router, "GET", "/api/planner-shares/"+created.Code+"?participantId="+joined.ParticipantID, "", "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("GET after leave = %d, want 403", w.Code)
	}

	// Creator closes share -> 200; subsequent GET -> 404.
	if w := doPlannerReq(h.router, "POST", "/api/planner-shares/"+created.Code+"/close", `{"participantId":"`+created.ParticipantID+`"}`, "creator"); w.Code != http.StatusOK {
		t.Fatalf("creator close = %d %s", w.Code, w.Body.String())
	}
	if w := doPlannerReq(h.router, "GET", "/api/planner-shares/"+created.Code+"?participantId="+created.ParticipantID, "", "creator"); w.Code != http.StatusNotFound {
		t.Fatalf("GET after close = %d, want 404", w.Code)
	}
}

func TestPlannerJoinRateLimitAndRouterIsolation(t *testing.T) {
	h1 := mountPlannerServer(t)
	h2 := mountPlannerServer(t)

	cw := doPlannerReq(h1.router, "POST", "/api/planner-shares", `{"dataset":`+cleanPlannerDatasetJSON()+`}`, "creator")
	if cw.Code != http.StatusCreated {
		t.Fatalf("create = %d", cw.Code)
	}
	var created struct {
		Code          string `json:"code"`
		ParticipantID string `json:"participantId"`
	}
	_ = json.Unmarshal(cw.Body.Bytes(), &created)

	// Isolated store: h2 must not see h1's share.
	if w := doPlannerReq(h2.router, "GET", "/api/planner-shares/"+created.Code+"?participantId="+created.ParticipantID, "", "creator"); w.Code != http.StatusNotFound {
		t.Fatalf("h2 saw h1 share: %d", w.Code)
	}

	// Rate limit join guesses per account -> 429 after plannerJoinPerMin attempts.
	for range plannerJoinPerMin {
		w := doPlannerReq(h1.router, "POST", "/api/planner-shares/ZZZZZZ/join", `{}`, "stranger")
		if w.Code != http.StatusNotFound {
			t.Fatalf("join miss = %d, want 404", w.Code)
		}
	}
	wLimited := doPlannerReq(h1.router, "POST", "/api/planner-shares/ZZZZZZ/join", `{}`, "stranger")
	if wLimited.Code != http.StatusTooManyRequests {
		t.Fatalf("join over limit = %d, want 429", wLimited.Code)
	}
}

func TestPlannerCurrentAuthorityAndEmptyContactWrites(t *testing.T) {
	h := mountPlannerServer(t)
	create := doPlannerReq(h.router, "POST", "/api/planner-shares", `{"dataset":`+cleanPlannerDatasetJSON()+`,"allowedAccountIds":["`+plannerCollabID+`"],"callbackPhoneNumber":"","ccEmail":""}`, "creator")
	if create.Code != http.StatusCreated {
		t.Fatalf("clean create: %d %s", create.Code, create.Body.String())
	}
	var share struct {
		Code          string `json:"code"`
		ParticipantID string `json:"participantId"`
	}
	_ = json.Unmarshal(create.Body.Bytes(), &share)
	join := doPlannerReq(h.router, "POST", "/api/planner-shares/"+share.Code+"/join", `{}`, "collab")
	if join.Code != http.StatusOK {
		t.Fatalf("clean join: %d %s", join.Code, join.Body.String())
	}
	var participant struct {
		ParticipantID string `json:"participantId"`
	}
	_ = json.Unmarshal(join.Body.Bytes(), &participant)
	path := "/api/planner-shares/" + share.Code
	for _, patch := range []string{
		`{"callbackPhoneNumber":""}`, `{"ccEmail":""}`, `{"details":{"callbackPhoneNumber":""}}`,
	} {
		body := `{"participantId":"` + participant.ParticipantID + `","version":1,` + patch[1:]
		if w := doPlannerReq(h.router, "POST", path+"/details", body, "collab"); w.Code != http.StatusForbidden {
			t.Fatalf("empty details %s: %d", patch, w.Code)
		}
	}
	for _, patch := range []string{`{"callRecords":{}}`, `{"callbackPhoneNumber":""}`, `{"ccEmail":""}`, `{"dataset":{"participants":[{"id":"swimmer-a1","phone":""}]}}`, `{"dataset":{"callRecords":{}}}`} {
		body := `{"participantId":"` + participant.ParticipantID + `","version":1,` + patch[1:]
		if w := doPlannerReq(h.router, "POST", path+"/save-state", body, "collab"); w.Code != http.StatusForbidden {
			t.Fatalf("empty save-state %s: %d", patch, w.Code)
		}
	}
	elevated := `{"accountId":"` + plannerCreatorID + `","emailConfirmed":true,"roles":[{"role":"programmer","programId":"` + httpProgID + `","scopes":[{"centreId":"` + httpCentreID + `"}]}],"designations":[]}`
	h.setCap(plannerCreatorID, elevated)
	update := doPlannerReq(h.router, "POST", path+"/details", `{"participantId":"`+share.ParticipantID+`","version":1,"callbackPhoneNumber":"555-0100"}`, "creator")
	if update.Code != http.StatusOK {
		t.Fatalf("authorized write: %d %s", update.Code, update.Body.String())
	}
	for _, since := range []string{"", "&sinceVersion=2"} {
		if w := doPlannerReq(h.router, "GET", path+"?participantId="+participant.ParticipantID+since, "", "collab"); w.Code != http.StatusForbidden {
			t.Fatalf("restricted poll %q: %d", since, w.Code)
		}
	}
	if w := doPlannerReq(h.router, "POST", path+"/join", `{}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("restricted join: %d", w.Code)
	}
	if w := doPlannerReq(h.router, "POST", path+"/class-status", `{"participantId":"`+participant.ParticipantID+`","version":2,"classKey":"Mo|09:00|Swimmer1|Cedar","status":"cancelled"}`, "collab"); w.Code != http.StatusForbidden {
		t.Fatalf("restricted mutation: %d", w.Code)
	}
	h.setCap(plannerCreatorID, `{"accountId":"`+plannerCreatorID+`","emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":[]}`)
	if w := doPlannerReq(h.router, "GET", path+"?participantId="+share.ParticipantID+"&sinceVersion=2", "", "creator"); w.Code != http.StatusForbidden {
		t.Fatalf("revoked poll: %d", w.Code)
	}
}

func TestPlannerRoomMetadataAndUUIDRestore(t *testing.T) {
	h := mountPlannerServer(t)
	const swimmer = "12345678-abcd-4abc-8abc-123456789abc"
	h.setCap(plannerCreatorID, `{"accountId":"`+plannerCreatorID+`","emailConfirmed":true,"roles":[],"designations":[{"programId":"`+httpProgID+`"}]}`)
	h.setCap(plannerCollabID, `{"accountId":"`+plannerCollabID+`","emailConfirmed":true,"roles":[],"designations":[{"programId":"`+httpProgID+`"}]}`)
	type response struct {
		Code, ParticipantID string
		Participants        []plannerDisplayMember
		ExpiresAt           time.Time
		Dataset             map[string]any
		Unchanged           bool
	}
	expiry := h.now.Load().Add(24 * time.Hour)
	read := func(w *httptest.ResponseRecorder, count int, secret string) response {
		t.Helper()
		var r response
		raw := w.Body.String()
		if w.Code >= 300 || json.Unmarshal(w.Body.Bytes(), &r) != nil || !r.ExpiresAt.Equal(expiry) || len(r.Participants) != count || !r.Participants[0].IsHost || strings.Contains(raw, plannerCreatorID) || strings.Contains(raw, plannerCollabID) || (secret != "" && strings.Contains(raw, secret)) {
			t.Fatalf("room snapshot %d %s", w.Code, raw)
		}
		return r
	}
	dataset := strings.ReplaceAll(cleanPlannerDatasetJSON(), "swimmer-a1", swimmer)
	created := read(doPlannerReq(h.router, "POST", "/api/planner-shares", `{"dataset":`+dataset+`,"allowedAccountIds":["`+plannerCollabID+`"]}`, "creator"), 1, "")
	late := expiry.Add(-time.Hour)
	h.now.Store(&late)
	base := "/api/planner-shares/" + created.Code
	joined := read(doPlannerReq(h.router, "POST", base+"/join", `{"displayName":"Guest"}`, "collab"), 2, created.ParticipantID)
	poll := func(count int) {
		r := read(doPlannerReq(h.router, "GET", base+"?participantId="+created.ParticipantID+"&sinceVersion=1", "", "creator"), count, joined.ParticipantID)
		if !r.Unchanged || r.Dataset != nil {
			t.Fatal("unexpected dataset on unchanged poll")
		}
	}
	poll(2)
	if joined.Participants[1].DisplayName != "Guest" || joined.Participants[1].IsHost || joined.Participants[1].ID == joined.ParticipantID {
		t.Fatal("guest metadata")
	}
	doPlannerReq(h.router, "POST", base+"/leave", `{"participantId":"`+joined.ParticipantID+`"}`, "collab")
	poll(1)
	read(doPlannerReq(h.router, "POST", base+"/call-record", `{"participantId":"`+created.ParticipantID+`","version":1,"participantRecordId":"`+swimmer+`","update":{"notes":"called"}}`, "creator"), 1, "")
	saved := read(doPlannerReq(h.router, "POST", base+"/save-state", `{"participantId":"`+created.ParticipantID+`","version":2,"callRecords":{"orphan":{"notes":"skip"},"`+swimmer+`":{"notes":"restored"}}}`, "creator"), 1, "")
	calls := saved.Dataset["callRecords"].(map[string]any)
	if len(calls) != 1 || calls[swimmer].(map[string]any)["notes"] != "restored" {
		t.Fatalf("unexpected calls %v", calls)
	}
}

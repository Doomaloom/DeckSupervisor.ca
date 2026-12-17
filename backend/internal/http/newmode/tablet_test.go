package newmode

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/services/tabletrendezvous"
	"github.com/gorilla/mux"
)

func TestTabletApprovalRequiresRecipientAndLiveAttempt(t *testing.T) {
	now := time.Now().UTC()
	handoff := slHTTPHandoff
	session := slHTTPSess
	class := slHTTPCls
	account := slHTTPAcc
	pkg := `{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"dataset","instructor":"Synthetic","courses":[{"sourceId":"course","name":"Synthetic","level":"Splash1","startTime":"09:00","location":"Pool","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"student","name":"Synthetic"}]}]}`
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	block, _ := aes.NewCipher(key)
	gcm, _ := cipher.NewGCM(block)
	nonce := make([]byte, gcm.NonceSize())
	_, _ = rand.Read(nonce)
	ct := append(nonce, gcm.Seal(nil, nonce, []byte(pkg), []byte(handoff))...)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/auth/v1/user":
			io.WriteString(w, `{"id":"`+account+`"}`)
		case "/rest/v1/handoffs":
			if strings.Contains(r.URL.RawQuery, "recipient_account_id") {
				io.WriteString(w, `[{"recipient_account_id":"`+account+`","kind":"device_package"}]`)
			} else {
				io.WriteString(w, `[{"id":"`+handoff+`","session_id":"`+session+`","created_at":"`+now.Format(time.RFC3339)+`","expires_at":"`+now.Add(time.Minute).Format(time.RFC3339)+`","content_stored_at":"`+now.Format(time.RFC3339)+`"}]`)
			}
		case "/rest/v1/handoff_classes":
			io.WriteString(w, `[{"class_id":"`+class+`"}]`)
		case "/rest/v1/rpc/prepare_result_registry":
			io.WriteString(w, `null`)
		case "/rest/v1/rpc/result_registry":
			io.WriteString(w, `{"datasetId":"dataset","courses":[{"sourceId":"course","classId":"`+class+`","instructorId":"00000000-0000-4000-8000-000000000499","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"student","enrollmentId":"00000000-0000-4000-8000-000000000498","active":true,"matchKeys":["secret-hmac"]}]}]}`)
		case "/rest/v1/rpc/preview_tablet_handoff", "/rest/v1/rpc/approve_tablet_handoff":
			io.WriteString(w, `{"handoff_id":"`+handoff+`","content_key":"`+base64.StdEncoding.EncodeToString(key)+`","ciphertext":"`+base64.StdEncoding.EncodeToString(ct)+`","grant":{"expiresAt":"2027-01-01T00:00:00Z"}}`)
		default:
			t.Errorf("unexpected %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	api := handlers.NewAPI(handlers.Deps{Config: config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon", "SUPABASE_SERVICE_ROLE_KEY": "sb_secret_results_test"}[k]
		return v, ok
	}), Now: func() time.Time { return now }})
	store, e := tabletrendezvous.New(func() time.Time { return now })
	if e != nil {
		t.Fatal(e)
	}
	s := &server{api: api, tablet: store, tabletPending: map[string]tabletApproval{}}
	r := mux.NewRouter()
	s.registerTablet(r)

	call := func(method, path, body string, auth bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if auth {
			req.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: "tok"})
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}
	path := "/api/handoffs/" + handoff + "/tablet-approval"
	if w := call("POST", path, `{"ref":"`+strings.Repeat("a", 64)+`"}`, false); w.Code != 401 {
		t.Fatalf("unauthenticated: %d", w.Code)
	}
	w := call("POST", path, `{"ref":"`+strings.Repeat("a", 64)+`"}`, true)
	if w.Code != 201 {
		t.Fatalf("create: %d %s", w.Code, w.Body)
	}
	var issued struct {
		Code string `json:"code"`
		Path string `json:"server_path"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &issued)
	for _, disconnect := range []bool{true, false} {
		old := issued
		secret := strings.TrimPrefix(old.Path, "/api/tablet/")
		body := `{"code":"` + old.Code + `"}`
		req := httptest.NewRequest("POST", old.Path+"/api/device-shares/redeem", strings.NewReader(body))
		req.RemoteAddr = "192.0.2.20:8080"
		response := httptest.NewRecorder()
		if disconnect {
			ctx, cancel := context.WithCancel(req.Context())
			cancel()
			r.ServeHTTP(response, req.WithContext(ctx))
		} else {
			s.redeemTabletWithin(response, mux.SetURLVars(req, map[string]string{"secret": secret}), 0)
			if response.Code != 404 {
				t.Fatal("expected wait timeout")
			}
		}
		if _, live := store.Status(old.Code, secret); live || len(s.tabletPending) != 0 {
			t.Fatal("ended request retained an issuance")
		}
		if w = call("GET", path, "", true); w.Code != 404 {
			t.Fatalf("ended status %d", w.Code)
		}
		w = call("POST", path, `{"ref":"`+strings.Repeat("a", 64)+`"}`, true)
		if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &issued) != nil {
			t.Fatal("reissue failed")
		}
		if w = call("POST", old.Path+"/api/device-shares/redeem", body, false); w.Code != 404 {
			t.Fatalf("old credentials %d", w.Code)
		}
		// Simulate delayed cleanup with a reused six-digit code.
		s.cancelTabletAttempt(issued.Code, secret, "old attempt")
		if w = call("GET", path, "", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"pending":false`) {
			t.Fatalf("replacement lost %d %s", w.Code, w.Body)
		}
	}
	if w = call("POST", path+"/confirm", `{"attempt_id":"guess"}`, true); w.Code != 404 {
		t.Fatalf("approved without tablet: %d", w.Code)
	}
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		done <- call("POST", issued.Path+"/api/device-shares/redeem", `{"code":"`+issued.Code+`"}`, false)
	}()
	var pending struct {
		Pending bool   `json:"pending"`
		Attempt string `json:"attempt_id"`
	}
	for i := 0; i < 100; i++ {
		w = call("GET", path, "", true)
		_ = json.Unmarshal(w.Body.Bytes(), &pending)
		if pending.Pending {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if !pending.Pending {
		t.Fatal("tablet did not wait")
	}
	if w = call("POST", path+"/confirm", `{"attempt_id":"`+pending.Attempt+`"}`, true); w.Code != 204 {
		t.Fatalf("confirm: %d %s", w.Code, w.Body)
	}
	w = <-done
	if w.Code != 200 || !bytes.Contains(w.Body.Bytes(), []byte(`"uploadToken"`)) || bytes.Contains(w.Body.Bytes(), []byte("secret-hmac")) {
		t.Fatalf("redeem: %d %s", w.Code, w.Body)
	}
	if w = call("POST", issued.Path+"/api/device-shares/redeem", `{"code":"`+issued.Code+`"}`, false); w.Code != 404 {
		t.Fatalf("reused: %d", w.Code)
	}
}

func TestTabletPackageRejectsInvalidNestedTypes(t *testing.T) {
	b := tabletBinding{SchemaVersion: 1, SessionID: "s", DatasetID: "d", InstructorID: "i", Courses: []tabletCourse{{SourceID: "c", ClassID: "class", LessonDates: []string{"2026-10-05"}, Swimmers: []tabletSwimmer{{SourceID: "p", EnrollmentID: "enrolment"}}}}}
	base := `{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"d","instructor":"Instructor","courses":[{"sourceId":"c","name":"Class","level":"Splash1","startTime":"09:00","location":"Pool","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"p","name":"Student"}],"lessonPlans":[{"date":"2026-10-05","curriculumLevel":"Splash1","rows":[{"skill":"Float","activity":"Practice","location":"Pool","duration":10,"equipment":["Float"],"activities":[{"kind":"custom","text":"Practice"}]}]}]}]}`
	if _, err := validateTabletPackage([]byte(base), b); err != nil {
		t.Fatalf("valid package rejected: %v", err)
	}
	for label, raw := range map[string]string{"name is object": strings.Replace(base, `"name":"Student"`, `"name":{}`, 1), "equipment is number": strings.Replace(base, `["Float"]`, `[3]`, 1), "activity text is object": strings.Replace(base, `"text":"Practice"`, `"text":{}`, 1), "duration is string": strings.Replace(base, `"duration":10`, `"duration":"10"`, 1), "contact field": strings.Replace(base, `"name":"Student"`, `"name":"Student","phone":"123"`, 1)} {
		if _, err := validateTabletPackage([]byte(raw), b); err == nil {
			t.Errorf("%s accepted", label)
		}
	}
}

func TestTabletPackagePinnedLimitsAndIdentities(t *testing.T) {
	b := tabletBinding{DatasetID: "d", Courses: []tabletCourse{{SourceID: "c", ClassID: "one", LessonDates: []string{"2026-10-05"}, Swimmers: []tabletSwimmer{{SourceID: "p", EnrollmentID: "e"}}}}}
	base := `{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"d","instructor":"Instructor","courses":[{"sourceId":"c","name":"Class","level":"Splash1","startTime":"09:00","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"p","name":"Student"}],"lessonPlans":[{"date":"2026-10-05","curriculumLevel":"Splash1","rows":[{"skill":"Float","skillId":"x","activity":"Practice","location":"Pool","duration":10,"activities":[{"kind":"custom","text":"Practice"}]}]}]}]}`
	for _, tc := range []struct{ name, old, replacement string }{
		{"curriculumLevel", "\"curriculumLevel\":\"Splash1\"", `"curriculumLevel":"` + strings.Repeat("é", 51) + `"`},
		{"skill", "\"skill\":\"Float\"", `"skill":"` + strings.Repeat("é", 1001) + `"`},
		{"skillId", "\"skillId\":\"x\"", `"skillId":"` + strings.Repeat("é", 101) + `"`},
		{"activity", "\"activity\":\"Practice\"", `"activity":"` + strings.Repeat("é", 5001) + `"`},
		{"location", "\"location\":\"Pool\"", `"location":"` + strings.Repeat("é", 51) + `"`},
		{"activity text", "\"text\":\"Practice\"", `"text":"` + strings.Repeat("é", 5001) + `"`},
		{"private alias", "\"name\":\"Student\"", `"name":"Student","level":"Splash-Private"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := strings.Replace(base, tc.old, tc.replacement, 1)
			if _, e := validateTabletPackage([]byte(raw), b); e == nil {
				t.Fatal("invalid package accepted")
			}
		})
	}
	private := strings.Replace(base, `"level":"Splash1"`, `"level":"Splash Private"`, 1)
	private = strings.Replace(private, `"name":"Student"`, `"name":"Student","level":""`, 1)
	if _, e := validateTabletPackage([]byte(private), b); e != nil {
		t.Fatalf("valid private level rejected: %v", e)
	}
	dup := strings.Replace(base, `["2026-10-05"]`, `["2026-10-05","2026-10-05"]`, 1)
	dupBound := b
	dupBound.Courses = append([]tabletCourse(nil), b.Courses...)
	dupBound.Courses[0].LessonDates = []string{"2026-10-05", "2026-10-05"}
	if _, e := validateTabletPackage([]byte(dup), dupBound); e == nil {
		t.Fatal("duplicate dates accepted")
	}
	var pkg map[string]any
	_ = json.Unmarshal([]byte(base), &pkg)
	courses := pkg["courses"].([]any)
	encoded, _ := json.Marshal(courses[0])
	var second map[string]any
	_ = json.Unmarshal(encoded, &second)
	second["sourceId"] = "other"
	second["swimmers"].([]any)[0].(map[string]any)["name"] = "Someone else"
	pkg["courses"] = append(courses, second)
	secondBound := b
	secondBound.Courses = append(append([]tabletCourse(nil), b.Courses...), tabletCourse{SourceID: "other", ClassID: "two", LessonDates: []string{"2026-10-05"}, Swimmers: []tabletSwimmer{{SourceID: "p", EnrollmentID: "e"}}})
	raw, _ := json.Marshal(pkg)
	if _, e := validateTabletPackage(raw, secondBound); e == nil {
		t.Fatal("conflicting swimmer names accepted")
	}
}

func TestTabletPlanByteBoundariesAndRuneFields(t *testing.T) {
	mk := func(value string) []any {
		return []any{map[string]any{"date": "2026-10-05", "curriculumLevel": "Splash1", "rows": []any{map[string]any{"duration": float64(10), "activity": value, "activities": []any{map[string]any{"kind": "custom", "text": value}}, "equipment": []any{strings.Repeat("é", 100)}}}}}
	}
	if !safeTabletPlans(mk(strings.Repeat("é", 5000)), []string{"2026-10-05"}) {
		t.Fatal("10,000 byte activity or 100-rune equipment rejected")
	}
	if safeTabletPlans(mk(strings.Repeat("é", 5001)), []string{"2026-10-05"}) {
		t.Fatal("over-10,000-byte activity accepted")
	}
	b := tabletBinding{DatasetID: "d", Courses: []tabletCourse{{SourceID: "c", LessonDates: []string{"2026-10-05"}, Swimmers: []tabletSwimmer{{SourceID: "p", EnrollmentID: "e"}}}}}
	pkg := map[string]any{"schemaVersion": 1, "kind": "rec-tablet-classes", "datasetId": "d", "instructor": strings.Repeat("é", 1000), "courses": []any{map[string]any{"sourceId": "c", "name": "Class", "level": "Splash1", "startTime": "09:00", "lessonDates": []string{"2026-10-05"}, "swimmers": []any{map[string]any{"sourceId": "p", "name": strings.Repeat("é", 1000)}}}}}
	raw, _ := json.Marshal(pkg)
	if _, err := validateTabletPackage(raw, b); err != nil {
		t.Fatal("1,000-rune name rejected", err)
	}
}

func TestTabletPlanPreservesStructuredWorkout(t *testing.T) {
	set := map[string]any{"repetitions": float64(2), "distance": float64(25), "activity": "Swim", "notes": "", "timing": map[string]any{"kind": "rest", "seconds": float64(15)}}
	workout := map[string]any{"version": float64(1), "title": "Workout", "sections": map[string]any{"warmUp": []any{set}, "mainSet": []any{set}, "coolDown": []any{set}}}
	row := map[string]any{"duration": float64(10), "activity": "Workout", "workout": workout}
	plans := []any{map[string]any{"date": "2026-10-05", "curriculumLevel": "Splash1", "rows": []any{row}}}
	if !safeTabletPlans(plans, []string{"2026-10-05"}) {
		t.Fatal("valid structured workout rejected")
	}
	row["activities"] = []any{map[string]any{"kind": "custom", "text": "Workout"}}
	if safeTabletPlans(plans, []string{"2026-10-05"}) {
		t.Fatal("workout and activities accepted together")
	}
}

package newmode

import (
	"bytes"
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

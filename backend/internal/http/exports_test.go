package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

func TestSupervisorExportCodes(t *testing.T) {
	now := time.Now().UTC()
	const session = slHTTPSess
	setup := `null`
	responsible := true
	secondInstructor := "Sam"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/auth/v1/user":
			io.WriteString(w, `{"id":"`+slHTTPAcc+`"}`)
		case "/rest/v1/rpc/my_setup_snapshot":
			fmt.Fprintf(w, `{"detail":{"account_id":%q,"sessions":[{"id":%q,"responsible":%t,"linked":true}],"centres":[],
   "instructors":[{"id":"a","display_name":"Alex","active":true},{"id":"b","display_name":%q,"active":true}],
   "classes":[{"id":"one","active":true,"session_instructor_id":"a"},{"id":"two","active":true,"session_instructor_id":"b"}]},
   "progress":{},"record":%s}`, slHTTPAcc, session, responsible, secondInstructor, setup)
		case "/rest/v1/rpc/result_registry":
			io.WriteString(w, `{"sessionId":"`+session+`","datasetId":"dataset","courses":[
   {"classId":"one","sourceId":"first","instructorId":"a","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"x","active":true}]},
   {"classId":"two","sourceId":"second","instructorId":"b","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"y","active":true}]}]}`)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	api := handlers.NewAPI(handlers.Deps{Config: config.FromLookup(func(k string) (string, bool) {
		v, ok := map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon"}[k]
		return v, ok
	}), Now: func() time.Time { return now }})
	router := handlerTestRouter(&server{api: api})
	call := func(path, body string, status int) string {
		req := httptest.NewRequest("POST", "/api/device-shares"+path, strings.NewReader(body))
		if path != "/redeem" {
			req.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: "tok"})
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s got %d %s, want %d", path, w.Code, w.Body.String(), status)
		}
		return w.Body.String()
	}
	item := func(id, name, course, source, student string) string {
		return fmt.Sprintf(`{"instructorId":%q,"package":{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"dataset","instructor":%q,
  "courses":[{"sourceId":%q,"name":"Synthetic","level":"Splash1","startTime":"09:00","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":%q,"name":%q}]}]}}`, id, name, course, source, student)
	}
	body := `{"sessionId":"` + session + `","packages":[` + item("a", "Alex", "first", "x", "Alice") + "," + item("b", "Sam", "second", "y", "Bob") + `]}`
	call("", body, 403)
	setup = `{"session_id":"` + session + `","revision":1,"data":{"assignments":[{"instructorId":"a","classIds":["one"]},{"instructorId":"b","classIds":["two"]}]}}`
	responsible = false
	call("", body, 403)
	responsible = true
	secondInstructor = "  Alex "
	call("", strings.Replace(body, `"Sam"`, `"  Alex "`, 1), 400)
	secondInstructor = "Sam"
	call("", strings.Replace(body, `"first"`, `"second"`, 1), 400)
	var room exportWindow
	start := func() {
		if err := json.Unmarshal([]byte(call("", body, 200)), &room); err != nil {
			t.Fatal(err)
		}
		if len(room.Codes) != 2 || room.Codes[0].Code == room.Codes[1].Code || !room.ExpiresAt.Equal(now.Add(5*time.Minute)) {
			t.Fatal("invalid room")
		}
	}
	start()
	redeem := func(i, status int) string { return call("/redeem", `{"code":"`+room.Codes[i].Code+`"}`, status) }
	for i, code := range room.Codes {
		if !regexp.MustCompile(`^[0-9]{6}$`).MatchString(code.Code) {
			t.Fatal("bad code")
		}
		data := redeem(i, 200)
		var imported struct {
			Package struct{ DatasetID, Instructor string }
		}
		if err := json.Unmarshal([]byte(data), &imported); err != nil || imported.Package.DatasetID != "dataset" ||
			strings.TrimSpace(imported.Package.Instructor) != []string{"Alex", "Sam"}[i] || imported.Package.Instructor != code.Instructor {
			t.Fatal("tablet profile and supervisor code must identify the same instructor")
		}
		if data != redeem(i, 200) || !strings.Contains(data, []string{"Alice", "Bob"}[i]) || strings.Contains(data, []string{"Bob", "Alice"}[i]) || strings.Contains(data, "sync") {
			t.Fatal("wrong package")
		}
	}
	path := "/" + room.ID
	token := `{"hostToken":"` + room.HostToken + `",`
	pulse := func(room exportWindow, status int) {
		call("/"+room.ID+"/heartbeat", `{"hostToken":"`+room.HostToken+`","sessionId":"`+session+`"}`, status)
	}
	call(path+"/close", token+`"suspend":true}`, 204)
	pulse(room, 404)
	redeem(0, 404)
	now = now.Add(4 * time.Minute)
	var resumed exportWindow
	if err := json.Unmarshal([]byte(call(path+"/heartbeat", token+body[1:], 200)), &resumed); err != nil || resumed.Codes[0] != room.Codes[0] || resumed.HostToken == room.HostToken || !resumed.ExpiresAt.Equal(room.ExpiresAt) {
		t.Fatal("reload changed room")
	}
	redeem(0, 404)
	pulse(room, 404)
	pulse(resumed, 204)
	call(path+"/close", token+`"suspend":true}`, 204)
	redeem(0, 200)
	now = now.Add(time.Minute - time.Second)
	pulse(resumed, 204)
	redeem(1, 200)
	now = now.Add(time.Second)
	pulse(resumed, 404)
	redeem(0, 404)
	redeem(1, 404)

	// A lost close cannot leave codes usable for the rest of the window.
	start()
	now = now.Add(exportHostLease - time.Second)
	pulse(room, 204)
	now = now.Add(exportHostLease - time.Second)
	redeem(0, 200)
	now = now.Add(time.Second)
	redeem(0, 404)
	pulse(room, 404)

	// The replacement page left before the resume response arrived. Its
	// previous handle can close the room, and the delayed token is useless.
	start()
	path = "/" + room.ID
	token = `{"hostToken":"` + room.HostToken + `",`
	delay := call(path+"/heartbeat", token+body[1:], 200)
	redeem(0, 404)
	call(path+"/close", token+`"suspend":false}`, 204)
	if err := json.Unmarshal([]byte(delay), &resumed); err != nil {
		t.Fatal(err)
	}
	pulse(resumed, 404)
	redeem(0, 404)

	start()
	call("/"+room.ID+"/close", `{"hostToken":"`+room.HostToken+`"}`, 204)
	redeem(0, 404)
	redeem(1, 404)
}

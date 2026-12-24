package authzqa

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Tests pinned tablet implementation copied read-only with a test-only adapter.
func TestD1TabletRestartRetry(t *testing.T) {
	tablet := os.Getenv("REC_TEC_QA_TABLET")
	if tablet == "" {
		t.Skip("set REC_TEC_QA_TABLET to pinned tablet checkout")
	}
	rev, err := exec.Command("git", "-C", tablet, "rev-parse", "--short=7", "HEAD").Output()
	if err != nil || strings.TrimSpace(string(rev)) != "a202064" {
		t.Fatalf("expected pinned tablet a202064, got %q: %v", rev, err)
	}
	temp := t.TempDir()
	for _, p := range []string{"go.mod", "go.sum", "src"} {
		cmd := exec.Command("cp", "-a", filepath.Join(tablet, p), temp)
		if out, e := cmd.CombinedOutput(); e != nil {
			t.Fatalf("copy tablet: %v %s", e, out)
		}
	}
	adapter, err := os.ReadFile(filepath.Join(W.repo, "backend/tests/tablet-qa/d1_adapter_test.go.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(temp, "src/workflows/swimming/repository/d1_adapter_test.go"), adapter, 0600); err != nil {
		t.Fatal(err)
	}
	build := exec.Command("go", "test", "-tags", "ci", "-c", "-o", filepath.Join(temp, "tablet-test"), "./src/workflows/swimming/repository")
	build.Dir = temp
	if out, e := build.CombinedOutput(); e != nil {
		t.Fatalf("build pinned tablet adapter: %v %s", e, out)
	}
	persona, _ := ensureTestSupervisor(t)
	pool := ownerQuery(t, "insert into public.centre_pools (centre_id,name) values ('"+W.ids["cedar"]+"','D1 Pool') on conflict (centre_id,name) do update set active=true returning id")
	srv := startApp(t, "candidate", serverOpts{clock: &clock{t: time.Now()}})
	sup := signedIn(t, srv.URL, persona)
	recipient := signedIn(t, srv.URL, "pt1")
	call := func(b *browser, method, path string, body any, want int) string {
		t.Helper()
		res := b.do(method, "/api/"+path, body)
		if res.Status != want {
			t.Fatalf("%s %s: %d %s want %d", method, path, res.Status, res.Body, want)
		}
		return res.Body
	}
	var ss struct {
		Session struct {
			ID string `json:"id"`
		} `json:"session"`
	}
	_ = json.Unmarshal([]byte(call(sup, "POST", "sessions", map[string]any{"csv": true, "program_id": swimming, "centre_id": W.ids["cedar"], "season": "Winter", "year": 2040, "weekday": 6, "start_date": "2040-01-06", "end_date": "2040-03-24", "start_time": "09:00", "end_time": "12:00"}, 200)), &ss)
	sid := ss.Session.ID
	var ins struct {
		Instructors []struct {
			ID string `json:"id"`
		} `json:"instructors"`
	}
	_ = json.Unmarshal([]byte(call(sup, "PUT", "sessions/"+sid+"/instructors", map[string]any{"expected_revision": 1, "roster": []map[string]any{{"display_name": "Synthetic D1", "position": 1}}}, 200)), &ins)
	entry := ins.Instructors[0].ID
	call(sup, "PUT", "sessions/"+sid+"/instructors/"+entry+"/link", map[string]any{"account_id": W.accounts["pt1"]}, 200)
	var cs struct {
		Classes []struct {
			ID string `json:"id"`
		} `json:"classes"`
	}
	_ = json.Unmarshal([]byte(call(sup, "PUT", "sessions/"+sid+"/classes", map[string]any{"expected_revision": 2, "classes": []map[string]any{{"code": "D1", "level": "Splash1", "pool_id": pool, "instructor_id": entry, "start_time": "09:00", "end_time": "09:30"}}}, 200)), &cs)
	class := cs.Classes[0].ID
	call(sup, "POST", "sessions/"+sid+"/shifts", map[string]any{"dates": []string{"2040-01-07"}}, 200)
	var en struct {
		Enrolments []struct {
			ID string `json:"enrolment_id"`
		} `json:"enrolments"`
	}
	_ = json.Unmarshal([]byte(call(sup, "POST", "classes/"+class+"/enrolments", map[string]any{"match_keys": []string{"synthetic-d1"}}, 200)), &en)
	enrolment := en.Enrolments[0].ID
	call(sup, "PUT", "classes/"+class+"/result-roster", map[string]any{"expectedRevision": 0, "enrolmentIds": []string{enrolment}}, 200)
	var registry struct {
		Dataset string `json:"datasetId"`
		Courses []struct {
			Source   string   `json:"sourceId"`
			Dates    []string `json:"lessonDates"`
			Swimmers []struct {
				Source string `json:"sourceId"`
			} `json:"swimmers"`
		} `json:"courses"`
	}
	_ = json.Unmarshal([]byte(call(recipient, "GET", "sessions/"+sid+"/result-identities", nil, 200)), &registry)
	if len(registry.Courses) != 1 || len(registry.Courses[0].Swimmers) != 1 {
		t.Fatal("missing registry identities")
	}
	course := registry.Courses[0]
	pkg := map[string]any{"schemaVersion": 1, "kind": "rec-tablet-classes", "datasetId": registry.Dataset, "instructor": "Synthetic D1", "courses": []any{map[string]any{"sourceId": course.Source, "name": "Synthetic D1", "level": "Splash1", "startTime": "09:00", "location": "Pool", "lessonDates": course.Dates, "lessonPlans": []any{map[string]any{"date": course.Dates[0], "curriculumLevel": "Splash1", "rows": []any{map[string]any{"skill": "Float", "activity": "Practice", "location": "Pool", "duration": 10, "equipment": []string{"Float"}, "workout": map[string]any{"version": 1, "title": "Synthetic workout", "sections": map[string]any{"warmUp": []any{map[string]any{"repetitions": 1, "distance": 25, "activity": "Swim", "notes": ""}}, "mainSet": []any{map[string]any{"repetitions": 1, "distance": 25, "activity": "Swim", "notes": ""}}, "coolDown": []any{map[string]any{"repetitions": 1, "distance": 25, "activity": "Swim", "notes": ""}}}}}}}}, "swimmers": []any{map[string]any{"sourceId": course.Swimmers[0].Source, "name": "Synthetic swimmer"}}}}}
	var h struct {
		ID  string `json:"handoff_id"`
		Ref string `json:"ref"`
		Key string `json:"content_key"`
	}
	_ = json.Unmarshal([]byte(call(sup, "POST", "handoffs", map[string]any{"session_id": sid, "class_ids": []string{class}, "recipient_account_id": W.accounts["pt1"], "field_scope": "roster_names", "kind": "device_package"}, 201)), &h)
	key, e := base64.StdEncoding.DecodeString(h.Key)
	if e != nil {
		t.Fatal(e)
	}
	block, _ := aes.NewCipher(key)
	gcm, _ := cipher.NewGCM(block)
	nonce := make([]byte, gcm.NonceSize())
	_, _ = rand.Read(nonce)
	plain, _ := json.Marshal(pkg)
	ct := append(nonce, gcm.Seal(nil, nonce, plain, []byte(h.ID))...)
	call(sup, "PUT", "handoffs/"+h.ID+"/content", map[string]any{"ciphertext": base64.StdEncoding.EncodeToString(ct)}, 204)
	path := "handoffs/" + h.ID + "/tablet-approval"
	var code struct {
		Code string `json:"code"`
		Path string `json:"server_path"`
	}
	_ = json.Unmarshal([]byte(call(recipient, "POST", path, map[string]string{"ref": h.Ref}, 201)), &code)
	cmd := exec.Command(filepath.Join(temp, "tablet-test"), "-test.run=^TestD1NewSchemaRestartRetry$", "-test.v")
	cmd.Env = append(os.Environ(), "COB_D1_SERVER="+srv.URL+code.Path, "COB_D1_CODE="+code.Code)
	var output strings.Builder
	cmd.Stdout = &output
	cmd.Stderr = &output
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	var pending struct {
		Pending bool   `json:"pending"`
		Attempt string `json:"attempt_id"`
	}
	for i := 0; i < 150; i++ {
		_ = json.Unmarshal([]byte(call(recipient, "GET", path, nil, 200)), &pending)
		if pending.Pending {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !pending.Pending {
		_ = cmd.Process.Kill()
		t.Fatal("tablet did not register its request")
	}
	call(recipient, "POST", path+"/confirm", map[string]string{"attempt_id": pending.Attempt}, 204)
	if err = cmd.Wait(); err != nil {
		t.Fatalf("pinned tablet test: %v\n%s", err, output.String())
	}
	if !strings.Contains(output.String(), "--- PASS: TestD1NewSchemaRestartRetry") {
		t.Fatal("tablet assertions did not run")
	}
	snapshot := call(recipient, "GET", "sessions/"+sid+"/results?classId="+class, nil, 200)
	if !strings.Contains(snapshot, fmt.Sprintf(`"recordId":"attendance:%s:2040-01-07"`, enrolment)) || !strings.Contains(snapshot, `"revision":1`) {
		t.Fatalf("missing accepted result: %s", snapshot)
	}
	// A malformed package must fail before the atomic claim/mint, leaving no grant.
	var bad map[string]any
	data, _ := json.Marshal(pkg)
	_ = json.Unmarshal(data, &bad)
	bad["courses"].([]any)[0].(map[string]any)["swimmers"].([]any)[0].(map[string]any)["name"] = map[string]any{"unexpected": "value"}
	before := ownerQuery(t, "select count(*) from public.result_grants where session_id='"+sid+"'")
	var badH struct {
		ID  string `json:"handoff_id"`
		Ref string `json:"ref"`
		Key string `json:"content_key"`
	}
	_ = json.Unmarshal([]byte(call(sup, "POST", "handoffs", map[string]any{"session_id": sid, "class_ids": []string{class}, "recipient_account_id": W.accounts["pt1"], "field_scope": "roster_names", "kind": "device_package"}, 201)), &badH)
	badKey, _ := base64.StdEncoding.DecodeString(badH.Key)
	badBlock, _ := aes.NewCipher(badKey)
	badGCM, _ := cipher.NewGCM(badBlock)
	badNonce := make([]byte, badGCM.NonceSize())
	_, _ = rand.Read(badNonce)
	badPlain, _ := json.Marshal(bad)
	badCT := append(badNonce, badGCM.Seal(nil, badNonce, badPlain, []byte(badH.ID))...)
	call(sup, "PUT", "handoffs/"+badH.ID+"/content", map[string]any{"ciphertext": base64.StdEncoding.EncodeToString(badCT)}, 204)
	badPath := "handoffs/" + badH.ID + "/tablet-approval"
	var badCode struct {
		Code string `json:"code"`
		Path string `json:"server_path"`
	}
	_ = json.Unmarshal([]byte(call(recipient, "POST", badPath, map[string]string{"ref": badH.Ref}, 201)), &badCode)
	response := make(chan int, 1)
	go func() {
		res, e := http.Post(srv.URL+badCode.Path+"/api/device-shares/redeem", "application/json", strings.NewReader(`{"code":"`+badCode.Code+`"}`))
		if e != nil {
			response <- 0
			return
		}
		defer res.Body.Close()
		_, _ = io.Copy(io.Discard, res.Body)
		response <- res.StatusCode
	}()
	pending.Pending = false
	pending.Attempt = ""
	for i := 0; i < 150; i++ {
		_ = json.Unmarshal([]byte(call(recipient, "GET", badPath, nil, 200)), &pending)
		if pending.Pending {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !pending.Pending {
		t.Fatal("malformed package request did not wait")
	}
	call(recipient, "POST", badPath+"/confirm", map[string]string{"attempt_id": pending.Attempt}, 204)
	if status := <-response; status != 502 {
		t.Fatalf("malformed package returned %d", status)
	}
	after := ownerQuery(t, "select count(*) from public.result_grants where session_id='"+sid+"'")
	if before != after {
		t.Fatal("malformed package minted a grant")
	}
	if ownerQuery(t, "select claimed_at is null from public.handoffs where id='"+badH.ID+"'") != "t" {
		t.Fatal("malformed package consumed handoff")
	}

}

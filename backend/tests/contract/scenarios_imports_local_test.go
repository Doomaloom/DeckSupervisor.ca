package contract

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
)

const (
	importMatchPath = "/api/sessions/" + impSID + "/enrolments/match"
	importMatchRPC  = "/rest/v1/rpc/resolve_roster_batch"
)

type importClassKeys struct {
	ID   string   `json:"class_id"`
	Keys []string `json:"match_keys"`
}

func importMatchBody(t *testing.T, classes []importClassKeys) string {
	t.Helper()
	raw, err := json.Marshal(map[string]any{"classes": classes})
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// The service gets scoped aliases only after the caller can read every class.
func checkImportMatch(t *testing.T, r *http.Request) []importClassKeys {
	t.Helper()
	var args struct {
		Actor     string            `json:"p_actor"`
		Session   string            `json:"p_session"`
		Classes   []importClassKeys `json:"p_classes"`
		MatchOnly bool              `json:"p_match_only"`
		Revision  *int              `json:"p_expected_revision"`
	}
	if err := json.NewDecoder(r.Body).Decode(&args); err != nil || args.Actor != impInstructorID || args.Session != impSID || !args.MatchOnly || args.Revision != nil {
		t.Error("invalid read-only enrolment request")
		return nil
	}
	return args.Classes
}

func TestImportsLargeGeneratedUploads(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, impInstructorID)
		// Raw participant files stay in the browser, even for large sessions.
		upload := impMultipart(impFile("csv_file", "roster.csv", impBigRoster(10000)))
		for _, path := range []string{impAnalyzePath, impPlannerPath} {
			got := c.request(t, "POST", path, impMultipartType, upload)
			if got.Status != 404 || got.Body != `{"error":"not_found"}`+"\n" || len(got.Upstream) != 0 {
				t.Fatalf("%s must refuse CSV uploads without contacting the provider", path)
			}
		}

		const classCount, students = 20, 500
		classes := make([]importClassKeys, classCount)
		visible := make([]map[string]string, classCount)
		for i := range classes {
			id := fmt.Sprintf("00000000-0000-4000-8000-%012d", i+1)
			classes[i] = importClassKeys{ID: id, Keys: make([]string, students)}
			visible[i] = map[string]string{"id": id}
			for j := range classes[i].Keys {
				classes[i].Keys[j] = fmt.Sprintf("%064x", i*students+j)
			}
		}
		fake.On("GET", "/rest/v1/classes", func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			if q.Get("session_id") != "eq."+impSID || q.Get("active") != "eq.true" || q.Get("select") != "id" {
				t.Error("class visibility check was not scoped to this session")
			}
			_ = json.NewEncoder(w).Encode(visible)
		})
		fake.On("POST", importMatchRPC, func(w http.ResponseWriter, r *http.Request) {
			rows := checkImportMatch(t, r)
			if len(rows) != len(classes) {
				t.Errorf("matched %d classes, want %d", len(rows), len(classes))
				return
			}
			result := make([]map[string]any, len(rows))
			for i, row := range rows {
				if row.ID != classes[i].ID || len(row.Keys) != students {
					t.Errorf("wrong class or key count at %d", i)
					return
				}
				for j, key := range row.Keys {
					if !rsHash64.MatchString(key) || key == classes[i].Keys[j] {
						t.Error("service received an unscoped key")
						return
					}
				}
				result[i] = map[string]any{"class_id": row.ID, "enrolment_ids": make([]*string, students)}
			}
			_ = json.NewEncoder(w).Encode(result)
		})
		got := c.json(t, "POST", importMatchPath, importMatchBody(t, classes))
		checkGuardedCalls(t, got, 200, "GET /rest/v1/classes", "POST "+importMatchRPC)
		var result struct {
			Classes []struct {
				ID  string    `json:"class_id"`
				IDs []*string `json:"enrolment_ids"`
			}
		}
		if json.Unmarshal([]byte(got.Body), &result) != nil || len(result.Classes) != classCount {
			t.Fatal("missing classes in batch response")
		}
		for i, row := range result.Classes {
			if row.ID != classes[i].ID || len(row.IDs) != students {
				t.Fatalf("incomplete class %d", i)
			}
		}
		classes[0].Keys = append(classes[0].Keys, strings.Repeat("f", 64))
		checkGuardedCalls(t, c.json(t, "POST", importMatchPath, importMatchBody(t, classes)), 400)
	})
}

func TestImportsMatchEnrolmentsByPosition(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, impInstructorID)
		retired := c.json(t, "POST", impResolvePath, impResolveBody(`[{"id":"stu-1","name":"Example"}]`))
		if retired.Status != 404 || retired.Body != `{"error":"not_found"}`+"\n" || len(retired.Upstream) != 0 {
			t.Fatal("retired name-based matching should make no upstream calls")
		}
		first, duplicate, third, unknown := strings.Repeat("a", 64), strings.Repeat("b", 64), strings.Repeat("c", 64), strings.Repeat("d", 64)
		body := importMatchBody(t, []importClassKeys{{ID: impClassID, Keys: []string{first, duplicate, third, duplicate, unknown}}})
		fake.JSON("GET", "/rest/v1/classes", 200, "[]")
		checkGuardedCalls(t, c.json(t, "POST", importMatchPath, body), 403, "GET /rest/v1/classes")
		fake.JSON("GET", "/rest/v1/classes", 200, `[{"id":"`+impClassID+`"}]`)
		const a, b = "00000000-0000-4000-8000-000000003001", "00000000-0000-4000-8000-000000003002"
		fake.On("POST", importMatchRPC, func(w http.ResponseWriter, r *http.Request) {
			rows := checkImportMatch(t, r)
			if len(rows) != 1 || rows[0].ID != impClassID || len(rows[0].Keys) != 3 {
				t.Error("ambiguous keys reached the matcher")
				return
			}
			impReply(w, 200, `[{"class_id":"`+impClassID+`","enrolment_ids":["`+a+`","`+b+`",null]}]`)
		})
		got := c.json(t, "POST", importMatchPath, body)
		checkGuardedCalls(t, got, 200, "GET /rest/v1/classes", "POST "+importMatchRPC)
		want := `{"classes":[{"class_id":"` + impClassID + `","revision":null,"enrolment_ids":["` + a + `",null,"` + b + `",null,null]}]}` + "\n"
		if got.Body != want {
			t.Fatal("matched IDs must retain their positions alongside duplicate and unmatched rows")
		}
	})
}

func TestImportsValidateInstructorClasses(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, impInstructorID)
		const path = "/rest/v1/rpc/my_instructor_schedule"
		row := `{"id":"` + impClassID + `","session_id":"` + impSID + `"}`
		for _, bad := range []string{"null", row + ",null", strings.Replace(row, impSID, impOtherID, 1)} {
			fake.JSON("POST", path, 200, `{"sessions":[],"classes":[`+bad+`]}`)
			checkGuardedCalls(t, c.json(t, "GET", impClassesPath(impSID), ""), 502, "POST "+path)
		}
		fake.JSON("POST", path, 200, `{"sessions":[],"classes":[`+row+`]}`)
		got := c.json(t, "GET", impClassesPath(impSID), "")
		checkGuardedCalls(t, got, 200, "POST "+path)
		if !strings.Contains(got.Body, impClassID) || got.Headers.Get("Cache-Control") != "private, no-store" {
			t.Fatal("missing private instructor schedule")
		}
	})
}

func TestImportsPlanPutLargestValidBody(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, impInstructorID)
		path := impPlanPath(impSID, impClassID, impWeek)
		const rpc = "/rest/v1/rpc/write_lesson_plan"
		skill, activity := strings.Repeat("s", 2000), strings.Repeat("a", 10000)
		row := fmt.Sprintf(`{"skill":%q,"activity":%q,"location":"Lane 99","duration":240}`, skill, activity)
		plan := func(count int) string {
			body := impPlanBody(strings.Join(repeat(row, count), ","), "null")
			return strings.TrimSuffix(body, "}") + `,"expected_revision":3}`
		}
		fake.On("POST", rpc, func(w http.ResponseWriter, r *http.Request) {
			args := jsonBody(r)
			rows, _ := args["p_rows"].([]any)
			if args["p_expected_revision"] != float64(3) || args["p_session"] != impSID || args["p_class"] != impClassID || args["p_week"] != impWeek || len(rows) != 200 {
				t.Error("lesson plan lost its revision, scope or rows")
			}
			for _, value := range rows {
				fields, _ := value.(map[string]any)
				if fields["skill"] != skill || fields["activity"] != activity {
					t.Error("lesson row truncated")
					break
				}
			}
			impReply(w, 200, `{"revision":4,"rows":[]}`)
		})
		body := plan(200)
		got := c.json(t, "PUT", path, body)
		checkGuardedCalls(t, got, 200, "POST "+rpc)
		if !strings.Contains(got.Body, `"revision":4`) {
			t.Fatal("missing new lesson revision")
		}
		checkGuardedCalls(t, c.json(t, "PUT", path, plan(201)), 400)
		checkGuardedCalls(t, c.json(t, "PUT", path, body+strings.Repeat(" ", (3<<20)+1-len(body))), 400)
	})
}

func TestImportsCustomRostersRequireIDs(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		c := newGuardedClient(t, tg, fake, impUserID)
		checkGuardedCalls(t, c.json(t, "POST", impRostersPath, impSaveBody(`["Example Swimmer"]`)), 400)
		ids := make([]string, 301)
		for i := range ids {
			ids[i] = fmt.Sprintf("00000000-0000-4000-8000-%012d", 1000+i)
		}
		body := func(n int) string {
			members, err := json.Marshal(ids[:n])
			if err != nil {
				t.Fatal(err)
			}
			return `{"id":"` + impRosterID + `","session_id":"` + impSID + `","label":"Group A","class_ids":["` + impClassID + `"],"enrolment_ids":` + string(members) + `,"expected_revision":0}`
		}
		checkGuardedCalls(t, c.json(t, "POST", impRostersPath, body(301)), 400)
		const rpc = "/rest/v1/rpc/save_custom_roster_group"
		fake.On("POST", rpc, func(w http.ResponseWriter, r *http.Request) {
			args := jsonBody(r)
			if args["p_session"] != impSID || args["p_group"] != impRosterID || !slices.Equal(impStrings(args["p_enrolment_ids"]), ids[:300]) {
				t.Error("custom roster membership changed before save")
			}
			impReply(w, 200, `"`+impRosterID+`"`)
		})
		fake.JSON("GET", "/rest/v1/custom_roster_groups", 200, `[{"id":"`+impRosterID+`","session_id":"`+impSID+`","label":"Group A","revision":1}]`)
		fake.JSON("GET", "/rest/v1/custom_roster_group_classes", 200, `[{"class_id":"`+impClassID+`"}]`)
		fake.On("GET", "/rest/v1/custom_roster_members", func(w http.ResponseWriter, r *http.Request) {
			members := make([]map[string]string, 300)
			for i := range members {
				members[i] = map[string]string{"enrolment_id": ids[i]}
			}
			_ = json.NewEncoder(w).Encode(members)
		})
		valid := body(300)
		atLimit := valid + strings.Repeat(" ", (64<<10)-len(valid))
		checkGuardedCalls(t, c.json(t, "POST", impRostersPath, atLimit+" "), 400)
		got := c.json(t, "POST", impRostersPath, atLimit)
		checkGuardedCalls(t, got, 200, "POST "+rpc, "GET /rest/v1/custom_roster_groups", "GET /rest/v1/custom_roster_group_classes", "GET /rest/v1/custom_roster_members")
		var saved struct {
			Group struct {
				IDs []string `json:"enrolment_ids"`
			}
		}
		if json.Unmarshal([]byte(got.Body), &saved) != nil || !slices.Equal(saved.Group.IDs, ids[:300]) {
			t.Fatal("response did not return all 300 saved members")
		}
	})
}

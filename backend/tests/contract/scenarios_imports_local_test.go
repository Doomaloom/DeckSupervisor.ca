package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"testing"
	"time"
)

// Family-local tests: behaviour the golden runner cannot express (order that
// varies between runs, a connection dropped by a panic) and measurements that
// are recorded with t.Log rather than frozen (large generated uploads, whose
// responses would make poor goldens). Nothing here asserts a timing.

// impPost sends one request to a fresh current target and returns status, body
// and the elapsed time.
func impLocalDo(t *testing.T, factory TargetFactory, f *Fake, build func(base string) *http.Request) (int, []byte, time.Duration) {
	t.Helper()
	target := factory(t, f)
	req := build(target.BaseURL())
	start := time.Now()
	resp, err := newClient(nil).Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, body, time.Since(start)
}

func impUpload(t *testing.T, path, body string, headers map[string]string) func(string) *http.Request {
	return func(base string) *http.Request {
		req, err := http.NewRequest("POST", base+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", impMultipartType)
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		return req
	}
}

func TestImportsLargeGeneratedUploads(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		t.Run("analyzeCSV_many_students", func(t *testing.T) {
			for _, students := range []int{1000, 5000, 10000} {
				students := students
				t.Run(fmt.Sprintf("%d", students), func(t *testing.T) {
					csv := impBigRoster(students)
					body := impMultipart(impFile("csv_file", "big.csv", csv))
					status, resp, took := impLocalDo(t, tg.Factory, NewFake(t), impUpload(t, impAnalyzePath, body, nil))
					if status != 200 {
						t.Fatalf("status %d: %.200s", status, resp)
					}
					var out struct {
						Success       bool `json:"success"`
						TotalStudents int  `json:"totalStudents"`
					}
					if err := json.Unmarshal(resp, &out); err != nil {
						t.Fatal(err)
					}
					if !out.Success || out.TotalStudents != students {
						t.Fatalf("totalStudents %d, want %d", out.TotalStudents, students)
					}
					t.Logf("analyzeCSV: %d students, request %d bytes (csv %d), response %d bytes, %s", students, len(body), len(csv), len(resp), took.Round(time.Millisecond))
				})
			}
		})
		t.Run("analyzeCSV_one_cell_of_1mib_and_8mib", func(t *testing.T) {
			for _, size := range []int{1 << 20, 8 << 20} {
				name := strings.Replace(impSampleRoster(), "Avery Adams", strings.Repeat("N", size), 1)
				body := impMultipart(impFile("csv_file", "cell.csv", name))
				status, resp, took := impLocalDo(t, tg.Factory, NewFake(t), impUpload(t, impAnalyzePath, body, nil))
				if status != 200 || !strings.Contains(string(resp), `"totalStudents":3`) {
					t.Fatalf("size %d: status %d: %.200s", size, status, resp)
				}
				t.Logf("analyzeCSV: one %d byte cell, request %d bytes, response %d bytes, %s", size, len(body), len(resp), took.Round(time.Millisecond))
			}
		})
		t.Run("analyzeCSV_many_extra_file_parts", func(t *testing.T) {
			parts := []impPart{impFile("csv_file", "roster.csv", impSampleRoster())}
			for i := 0; i < 200; i++ {
				parts = append(parts, impFile(fmt.Sprintf("extra_%d", i), "x.csv", "ignored"))
			}
			body := impMultipart(parts...)
			status, resp, took := impLocalDo(t, tg.Factory, NewFake(t), impUpload(t, impAnalyzePath, body, nil))
			if status != 200 || !strings.Contains(string(resp), `"totalStudents":3`) {
				t.Fatalf("status %d: %.200s", status, resp)
			}
			t.Logf("analyzeCSV: 201 file parts, request %d bytes, %s", len(body), took.Round(time.Millisecond))
		})
		t.Run("planner_many_participants", func(t *testing.T) {
			for _, n := range []int{1000, 5000} {
				n := n
				t.Run(fmt.Sprintf("%d", n), func(t *testing.T) {
					var activity []map[string]string
					var roster []map[string]string
					// one class per 8 participants, all on separate days/facilities so ordering is unambiguous
					classes := (n + 7) / 8
					for c := 0; c < classes; c++ {
						id := fmt.Sprintf("%08d", 450000+c)
						facility := fmt.Sprintf("Pool %04d", c)
						activity = append(activity, impActivityRow(id, "Splash 1", facility, "2026-09-14 04:00 PM", "2026-12-07 04:30 PM", "Mo", 8, 0))
						for p := 0; p < 8 && c*8+p < n; p++ {
							name := fmt.Sprintf("Student%05d Example", c*8+p)
							roster = append(roster, impPlannerRosterRow(id, "Splash 1", "Mo", "04:00 PM - 04:30 PM", facility, 8, name, "Booked", fmt.Sprintf("555-01%02d", p), "p@example.test"))
						}
					}
					body := impMultipart(impFile("activity_summary_file", "activity.csv", impActivityCSV(activity...)), impFile("roster_file", "roster.csv", impPlannerRosterCSV(roster...)))
					status, resp, took := impLocalDo(t, tg.Factory, NewFake(t), impUpload(t, impPlannerPath, body, nil))
					if status != 200 {
						t.Fatalf("status %d: %.200s", status, resp)
					}
					var out struct {
						Meta struct {
							ParticipantCount int `json:"participantCount"`
							ClassCount       int `json:"classCount"`
						} `json:"meta"`
					}
					if err := json.Unmarshal(resp, &out); err != nil {
						t.Fatal(err)
					}
					if out.Meta.ParticipantCount != n || out.Meta.ClassCount != classes {
						t.Fatalf("meta %+v, want %d participants and %d classes", out.Meta, n, classes)
					}
					t.Logf("planner: %d participants in %d classes, request %d bytes, response %d bytes, %s", n, classes, len(body), len(resp), took.Round(time.Millisecond))
				})
			}
		})
		t.Run("planner_one_cell_of_8mib", func(t *testing.T) {
			a := impActivityRow("00450001", "Splash 1", "Test Pool", "2026-09-14 04:00 PM", "2026-12-07 04:30 PM", "Mo", 2, 0)
			r := impPlannerRosterRow("00450001", "Splash 1", "Mo", "04:00 PM - 04:30 PM", "Test Pool", 2, strings.Repeat("N", 8<<20), "Booked", "555-0101", "p@example.test")
			body := impMultipart(impFile("activity_summary_file", "a.csv", impActivityCSV(a)), impFile("roster_file", "r.csv", impPlannerRosterCSV(r)))
			status, resp, took := impLocalDo(t, tg.Factory, NewFake(t), impUpload(t, impPlannerPath, body, nil))
			if status != 200 {
				t.Fatalf("status %d: %.200s", status, resp)
			}
			t.Logf("planner: one 8 MiB name, request %d bytes, response %d bytes (name appears in id, name and call record), %s", len(body), len(resp), took.Round(time.Millisecond))
		})
	})
}

// TestImportsResolveStudentIdsOrderInsensitive: the ids of one resolved roster
// come from a Go map, so their order is not stable between requests. The set is.
func TestImportsResolveStudentIdsOrderInsensitive(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		want := []string{"stu-1", "stu-2", "stu-3", "stu-4", "stu-5", "stu-6"}
		hashes := []string{impHashSam, impHashAlex, impHashCasey}
		students := `[{"id":"stu-1","name":"Sam Swimmer"},{"id":"stu-2","name":"sam  swimmer"},{"id":"stu-3","name":"Alex O'Neil"},{"id":"stu-4","name":"ALEX O NEIL"},{"id":"stu-5","name":"Casey Chen"},{"id":"stu-6","name":"casey chen!"},{"id":"stu-7","name":"Nobody Matches"}]`
		orders := map[string]bool{}
		for run := 0; run < 25; run++ {
			fake := NewFake(t)
			impUp(impAuth, impAccess("can_read_session", true), impTodayVar, newImpRosterStore(impSeedRoster(impUserID, hashes...)).register)(fake)
			fake.Overrides = map[string]string{"CUSTOM_ROSTER_PEPPER": impPepper}
			vars := sessionVars()
			status, body, _ := impLocalDo(t, tg.Factory, fake, func(base string) *http.Request {
				req, _ := http.NewRequest("POST", base+impResolvePath, strings.NewReader(impResolveBody(students)))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Cookie", expand(impCookies, "", vars))
				return req
			})
			if status != 200 {
				t.Fatalf("status %d: %s", status, body)
			}
			var out struct {
				Rosters []struct {
					ID         string   `json:"id"`
					StudentIDs []string `json:"studentIds"`
				} `json:"rosters"`
			}
			if err := json.Unmarshal(body, &out); err != nil {
				t.Fatal(err)
			}
			if len(out.Rosters) != 1 {
				t.Fatalf("got %d rosters", len(out.Rosters))
			}
			ids := append([]string(nil), out.Rosters[0].StudentIDs...)
			orders[strings.Join(ids, ",")] = true
			sort.Strings(ids)
			if strings.Join(ids, ",") != strings.Join(want, ",") {
				t.Fatalf("student ids %v, want exactly %v (no duplicates, none missing)", ids, want)
			}
		}
		t.Logf("%d distinct orderings of studentIds seen in 25 runs", len(orders))
	})
}

// TestImportsClassesNullRowAbortsConnection freezes a crash that only a
// misbehaving upstream can cause: PostgREST never returns a null array element,
// but if it did the handler would write into a nil map, net/http would recover
// the panic and close the connection without any response.
func TestImportsClassesNullRowAbortsConnection(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		fake := NewFake(t)
		impUp(impAuth, impRest("GET", "instructor_assignments", 200, `[{"id":"`+impAsgID+`","name":"Ivy Instructor"}]`), impRest("GET", "instructor_classes", 200, `[null]`))(fake)
		target := tg.Factory(t, fake)
		req, err := http.NewRequest("GET", target.BaseURL()+impClassesPath(impSID), nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Cookie", expand(impCookies, "", sessionVars()))
		resp, err := newClient(nil).Do(req)
		if err == nil {
			resp.Body.Close()
			globalFrozen.fatal(t, "TestImportsClassesNullRowAbortsConnection", tg.Name, "got status %d, want the connection to be closed without a response", resp.StatusCode)
		}
		var got []string
		for _, op := range fake.Ops() {
			got = append(got, op.Method+" "+op.Path)
		}
		want := "GET /auth/v1/user|GET /rest/v1/instructor_assignments|GET /rest/v1/instructor_classes"
		if strings.Join(got, "|") != want {
			t.Fatalf("upstream calls %v, want %s", got, want)
		}
	})
}

// TestImportsPlanPutLargestValidBody: 200 rows with the longest skill (2000
// bytes) and activity (10000 bytes) the validation allows is about 2.4 MB, under
// the 3 MiB cap, and is accepted and forwarded whole.
func TestImportsPlanPutLargestValidBody(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		row := fmt.Sprintf(`{"skill":%q,"activity":%q,"location":"Lane 99","duration":240}`, strings.Repeat("s", 2000), strings.Repeat("a", 10000))
		body := impPlanBody(strings.Join(repeat(row, 200), ","), `null`)
		fake := NewFake(t)
		newImpWorld().register(fake)
		var forwarded int
		fake.On("POST", "/rest/v1/instructor_plans", func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			forwarded = len(raw)
			impReply(w, 201, `[]`)
		})
		vars := impVarsFor(impTokenInstructor)
		status, resp, took := impLocalDo(t, tg.Factory, fake, func(base string) *http.Request {
			req, _ := http.NewRequest("PUT", base+impPlanPath(impSID, impClassID, impWeek), strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Cookie", expand(impCookies, "", vars))
			return req
		})
		if status != 200 || string(resp) != "{\"plan\":null}\n" {
			t.Fatalf("status %d: %.200s", status, resp)
		}
		if forwarded < len(body) {
			t.Fatalf("forwarded %d bytes upstream, request was %d", forwarded, len(body))
		}
		t.Logf("plan PUT: %d byte body accepted, %d bytes forwarded upstream, %s", len(body), forwarded, took.Round(time.Millisecond))
	})
}

// TestImportsCustomRosterSaveWithManyNames: a real (not padded) body above 1 MiB
// is accepted and every distinct name is hashed and forwarded.
func TestImportsCustomRosterSaveWithManyNames(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		const names = 50000
		var b strings.Builder
		b.WriteString("[")
		for i := 0; i < names; i++ {
			if i > 0 {
				b.WriteString(",")
			}
			fmt.Fprintf(&b, `"Student%05d Example"`, i)
		}
		b.WriteString("]")
		body := impSaveBody(b.String())
		if len(body) <= 1<<20 {
			t.Fatalf("body is only %d bytes", len(body))
		}
		fake := NewFake(t)
		fake.Overrides = map[string]string{"CUSTOM_ROSTER_PEPPER": impPepper}
		impUp(impAuth, impAccess("can_edit_session", true))(fake)
		hashes := 0
		fake.On("PATCH", "/rest/v1/custom_rosters", func(w http.ResponseWriter, r *http.Request) {
			hashes = len(impStrings(jsonBody(r)["student_hashes"]))
			impReply(w, 200, `[{"id":"x"}]`)
		})
		vars := sessionVars()
		status, resp, took := impLocalDo(t, tg.Factory, fake, func(base string) *http.Request {
			req, _ := http.NewRequest("POST", base+impRostersPath, strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Cookie", expand(impCookies, "", vars))
			return req
		})
		if status != 200 || hashes != names {
			t.Fatalf("status %d (%s), %d hashes forwarded, want %d", status, resp, hashes, names)
		}
		t.Logf("custom roster save: %d byte body, %d names hashed, %s", len(body), hashes, took.Round(time.Millisecond))
	})
}

package newmode

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/curriculum"
	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/lessonplan"
	"github.com/gorilla/mux"
)

const lessonPlanPath = "/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}"

var lessonUUID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func (s *server) registerLessonPlans(r *mux.Router) {
	r.HandleFunc("/api/instructor/sessions/{sessionId}/plans/read", s.readLessonPlans).Methods(http.MethodPost)
	found := false
	_ = r.Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		if path, err := route.GetPathTemplate(); err == nil && path == lessonPlanPath {
			route.HandlerFunc(s.lessonPlan)
			found = true
		}
		return nil
	})
	if !found {
		r.HandleFunc(lessonPlanPath, s.lessonPlan).Methods("GET", "PUT")
	}
}

func (s *server) lessonPlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	session, class, week := routeparams.Param(r, "sessionId"), routeparams.Param(r, "classId"), routeparams.Param(r, "week")
	date, err := time.Parse("2006-01-02", week)
	if !lessonUUID.MatchString(session) || !lessonUUID.MatchString(class) || err != nil || date.Format("2006-01-02") != week {
		fail(w, authz.ErrInvalid)
		return
	}
	args := map[string]any{"p_session": session, "p_class": class, "p_week": week}
	rpc := "read_lesson_plan"
	if r.Method == http.MethodPut {
		var body struct {
			Rows             []lessonplan.Row `json:"rows"`
			CurriculumLevel  *string          `json:"curriculum_level"`
			ExpectedRevision *int             `json:"expected_revision"`
		}
		if !decodeLimit(w, r, &body, false, 3<<20) {
			return
		}
		if body.Rows == nil || len(body.Rows) > 200 || (body.CurriculumLevel != nil && !curriculum.SupportsLevel(*body.CurriculumLevel)) {
			fail(w, authz.ErrInvalid)
			return
		}
		for _, row := range body.Rows {
			if lessonplan.RowError(row) != "" {
				fail(w, authz.ErrInvalid)
				return
			}
		}
		revision := -1
		if body.ExpectedRevision != nil {
			revision = *body.ExpectedRevision
		}
		if raw := r.Header.Get("X-Lesson-Plan-Revision"); raw != "" {
			header, err := strconv.Atoi(raw)
			if err != nil || (body.ExpectedRevision != nil && header != revision) {
				fail(w, authz.ErrInvalid)
				return
			}
			revision = header
		}
		if revision < 0 {
			fail(w, authz.ErrInvalid)
			return
		}
		args["p_rows"], args["p_curriculum_level"], args["p_expected_revision"] = body.Rows, body.CurriculumLevel, revision
		rpc = "write_lesson_plan"
	} else if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var plan json.RawMessage
	if err := c.RPC(r.Context(), rpc, args, &plan); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if r.Method == http.MethodGet {
		var envelope struct {
			Plan json.RawMessage `json:"plan"`
		}
		if err := json.Unmarshal(plan, &envelope); err != nil {
			fail(w, authz.ErrUpstream)
			return
		}
		plan = envelope.Plan
	}
	if len(plan) == 0 || string(plan) == "null" {
		plan = json.RawMessage("null")
	}
	var rows json.RawMessage
	var decoded struct {
		Rows json.RawMessage `json:"rows"`
	}
	_ = json.Unmarshal(plan, &decoded)
	rows = decoded.Rows
	if len(rows) == 0 {
		rows = json.RawMessage("[]")
	}
	ok(w, http.StatusOK, map[string]any{"plan": plan, "rows": rows, "revision": func() int {
		var p struct {
			Revision int `json:"revision"`
		}
		_ = json.Unmarshal(plan, &p)
		return p.Revision
	}()})
}

type planSelection struct {
	ClassID string   `json:"class_id"`
	Weeks   []string `json:"weeks"`
}

func (s *server) readLessonPlans(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	session := routeparams.Param(r, "sessionId")
	var body struct {
		Classes        []planSelection `json:"classes"`
		IncludeRosters bool            `json:"include_rosters"`
		Instructor     *string         `json:"instructor_id"`
	}
	if !decodeLimit(w, r, &body, false, 16<<10) {
		return
	}
	if !lessonUUID.MatchString(session) || len(body.Classes) == 0 || len(body.Classes) > 64 ||
		body.Instructor != nil && (!lessonUUID.MatchString(*body.Instructor) || body.IncludeRosters) {
		fail(w, authz.ErrInvalid)
		return
	}
	slots := 0
	seen := make(map[string]bool)
	for _, class := range body.Classes {
		slots += len(class.Weeks)
		id := strings.ToLower(class.ClassID)
		if slots > 256 || len(class.Weeks) == 0 || !lessonUUID.MatchString(id) || seen[id] {
			fail(w, authz.ErrInvalid)
			return
		}
		seen[id] = true
		weeks := make(map[string]bool)
		for _, week := range class.Weeks {
			if _, err := time.Parse(time.DateOnly, week); err != nil || weeks[week] {
				fail(w, authz.ErrInvalid)
				return
			}
			weeks[week] = true
		}
	}
	var result struct {
		Plans   []json.RawMessage `json:"plans"`
		Rosters []json.RawMessage `json:"rosters"`
		Split   bool              `json:"split,omitempty"`
	}
	if err := c.RPC(r.Context(), "read_lesson_plans", map[string]any{
		"p_session": session, "p_classes": body.Classes, "p_include_rosters": body.IncludeRosters, "p_instructor": body.Instructor,
	}, &result); err != nil {
		fail(w, authz.Map(err))
		return
	}
	if result.Split && slots > 1 {
		ok(w, http.StatusOK, map[string]bool{"split": true})
		return
	}
	if result.Split || result.Plans == nil || result.Rosters == nil || len(result.Plans) > slots ||
		len(result.Rosters) > len(body.Classes) || !body.IncludeRosters && len(result.Rosters) > 0 {
		fail(w, authz.ErrUpstream)
		return
	}
	ok(w, http.StatusOK, result)
}

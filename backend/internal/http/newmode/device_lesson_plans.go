package newmode

import (
	"encoding/json"
	"net/http"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
	"github.com/gorilla/mux"
)

func (s *server) registerDeviceLessonPlans(r *mux.Router) {
	replaceOrAddRoutes(r, []routeSpec{{path: "/api/sessions/{sessionId}/device-lesson-plans", method: "GET", handler: s.deviceLessonPlans}})
}

func (s *server) deviceLessonPlans(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	session := routeparams.Param(r, "sessionId")
	if !lessonUUID.MatchString(session) {
		fail(w, authz.ErrInvalid)
		return
	}
	var out json.RawMessage
	if err := c.RPC(r.Context(), "device_lesson_plans", map[string]any{"p_session": session}, &out); err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, out)
}

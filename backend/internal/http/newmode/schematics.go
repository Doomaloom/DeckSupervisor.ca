package newmode

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/services/schematic"
)

const (
	maxSchematicBodyBytes  = 1 << 20
	maxMakerClasses        = 500
	maxMakerFieldRunes     = 200
	maxMakerTimestampRunes = 64
)

func (s *server) registerSchematics(r *mux.Router) {
	replaceOrAddRoutes(r, []routeSpec{
		{"/api/sessions/{sessionId}/setup", "GET", s.sessionSetup},
		{"/api/sessions/{sessionId}/setup", "PATCH", s.sessionSetup},
		{path: "/api/schematics", method: "GET", handler: s.getSchematics},
		{path: "/api/schematics/{sessionId}", method: "GET", handler: s.getSchematic},
		{path: "/api/schematics/{sessionId}", method: "PUT", handler: s.saveSchematic},
		{path: "/api/schematic-maker", method: "POST", handler: s.schematicMaker},
	})
}

func (s *server) getSchematics(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	rawIDs := r.URL.Query().Get("sessionIds")
	if rawIDs == "" {
		ok(w, http.StatusOK, map[string]any{"schematics": []authz.Schematic{}})
		return
	}
	rows, err := authz.GetSchematics(r.Context(), c, strings.Split(rawIDs, ","))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, map[string]any{"schematics": rows})
}

func (s *server) getSchematic(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	row, err := authz.GetSchematic(r.Context(), c, routeparams.Param(r, "sessionId"))
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, row)
}

func (s *server) saveSchematic(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	var body struct {
		Data                    json.RawMessage    `json:"data"`
		ExpectedRevision        *int               `json:"expected_revision"`
		ExpectedSessionRevision *int               `json:"expected_session_revision"`
		Classes                 []authz.ClassInput `json:"classes"`
	}
	if !decodeLimit(w, r, &body, false, maxSchematicBodyBytes) {
		return
	}
	if body.ExpectedRevision == nil {
		fail(w, authz.ErrInvalid)
		return
	}
	row, err := authz.SaveSchematicSchedule(r.Context(), c, routeparams.Param(r, "sessionId"), body.Data, *body.ExpectedRevision, body.Classes, body.ExpectedSessionRevision)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, row)
}

type schematicMakerClassInput struct {
	Code       string `json:"code"`
	Label      string `json:"label"`
	Location   string `json:"location"`
	Start      string `json:"start"`
	End        string `json:"end"`
	Capacity   *int   `json:"capacity"`
	Registered *int   `json:"registered"`
}

func (s *server) schematicMaker(w http.ResponseWriter, r *http.Request) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if strings.HasPrefix(ct, "multipart/") {
		fail(w, authz.ErrInvalid)
		return
	}
	if _, err := authz.RequirePlannerOrMakerAuthority(r.Context(), c); err != nil {
		fail(w, authz.Map(err))
		return
	}

	var body struct {
		Classes []schematicMakerClassInput `json:"classes"`
	}
	if !decodeLimit(w, r, &body, false, maxSchematicBodyBytes) {
		return
	}
	if len(body.Classes) == 0 || len(body.Classes) > maxMakerClasses {
		fail(w, authz.ErrInvalid)
		return
	}

	var csvBuf bytes.Buffer
	cw := csv.NewWriter(&csvBuf)
	if err := cw.Write([]string{"GroupName", "MainFacility", "Day", "Starts", "Ends", "ID", "Max", "RegTotal"}); err != nil {
		fail(w, authz.ErrInvalid)
		return
	}
	for _, cls := range body.Classes {
		code, okCode := cleanMakerField(cls.Code, maxMakerFieldRunes)
		label, okLabel := cleanMakerField(cls.Label, maxMakerFieldRunes)
		location, okLoc := cleanMakerField(cls.Location, maxMakerFieldRunes)
		start, okStart := cleanMakerField(cls.Start, maxMakerTimestampRunes)
		end, okEnd := cleanMakerField(cls.End, maxMakerTimestampRunes)
		if !okCode || !okLabel || !okLoc || !okStart || !okEnd ||
			cls.Capacity == nil || *cls.Capacity < 0 ||
			cls.Registered == nil || *cls.Registered < 0 {
			fail(w, authz.ErrInvalid)
			return
		}
		day, startNorm := normalizeMakerTimestamp(start)
		_, endNorm := normalizeMakerTimestamp(end)
		if err := cw.Write([]string{
			label,
			location,
			day,
			startNorm,
			endNorm,
			code,
			strconv.Itoa(*cls.Capacity),
			strconv.Itoa(*cls.Registered),
		}); err != nil {
			fail(w, authz.ErrInvalid)
			return
		}
	}
	cw.Flush()
	if cw.Error() != nil {
		fail(w, authz.ErrInvalid)
		return
	}

	output, err := schematic.BuildFromCSVReader(bytes.NewReader(csvBuf.Bytes()))
	if err != nil {
		fail(w, authz.ErrInvalid)
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", output.ContentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+output.Filename+`"`)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(output.Data)
}

func cleanMakerField(raw string, maxRunes int) (string, bool) {
	if strings.ContainsAny(raw, "\r\n\x00") {
		return "", false
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || utf8.RuneCountInString(trimmed) > maxRunes {
		return "", false
	}
	return trimmed, true
}

func normalizeMakerTimestamp(raw string) (day string, normalized string) {
	for _, layout := range []string{
		time.RFC3339,
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02 03:04 PM",
		"2006-01-02 3:04 PM",
		"2006-01-02 03:04PM",
		"2006-01-02 3:04PM",
	} {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.Weekday().String(), t.Format("2006-01-02 03:04 PM")
		}
	}
	return "Schedule", raw
}

func (s *server) sessionSetup(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	c, good := s.caller(w, r)
	if !good {
		return
	}
	if r.Method == http.MethodGet && r.URL.Query().Get("include") == "session" {
		result, err := authz.LoadSessionSetup(r.Context(), c, c.User.ID, routeparams.Param(r, "sessionId"))
		if err != nil {
			fail(w, authz.Map(err))
			return
		}
		ok(w, http.StatusOK, result)
		return
	}
	var patch map[string]json.RawMessage
	if r.Method == http.MethodPatch && !decodeLimit(w, r, &patch, false, 1024) {
		return
	}
	progress, err := authz.SessionSetup(r.Context(), c, routeparams.Param(r, "sessionId"), patch)
	if err != nil {
		fail(w, authz.Map(err))
		return
	}
	ok(w, http.StatusOK, progress)
}

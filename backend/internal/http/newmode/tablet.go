package newmode

import (
	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
	"cob-aquatics/internal/services/tabletrendezvous"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/mux"
)

type tabletApproval struct {
	code, secret, recipient string
	expires                 time.Time
}
type tabletSwimmer struct {
	SourceID     string `json:"sourceId"`
	EnrollmentID string `json:"enrollmentId"`
	Active       bool   `json:"active,omitempty"`
}
type tabletCourse struct {
	SourceID     string          `json:"sourceId"`
	ClassID      string          `json:"classId"`
	InstructorID string          `json:"instructorId,omitempty"`
	LessonDates  []string        `json:"lessonDates,omitempty"`
	Swimmers     []tabletSwimmer `json:"swimmers"`
}
type tabletBinding struct {
	SchemaVersion int            `json:"schemaVersion"`
	SessionID     string         `json:"sessionId"`
	DatasetID     string         `json:"datasetId"`
	InstructorID  string         `json:"instructorId"`
	Courses       []tabletCourse `json:"courses"`
}
type tabletEnvelope struct {
	Ref       string        `json:"ref"`
	Recipient string        `json:"recipient"`
	Handoff   string        `json:"handoff"`
	Binding   tabletBinding `json:"binding"`
	Upload    string        `json:"upload"`
	Read      string        `json:"read"`
}

var tabletRef = regexp.MustCompile(`^[a-f0-9]{64}$`)

func (s *server) registerTablet(r *mux.Router) {
	r.HandleFunc("/api/handoffs/{id}/tablet-approval", s.startTablet).Methods("POST")
	r.HandleFunc("/api/handoffs/{id}/tablet-approval", s.tabletStatus).Methods("GET")
	r.HandleFunc("/api/handoffs/{id}/tablet-approval/confirm", s.confirmTablet).Methods("POST")
	r.HandleFunc("/api/tablet/{secret}/api/device-shares/redeem", s.redeemTablet).Methods("POST")
	r.HandleFunc("/api/tablet/{secret}/api/device-results", s.tabletResults).Methods("GET")
	r.HandleFunc("/api/tablet/{secret}/api/device-results/upload", s.tabletResults).Methods("POST")
}
func (s *server) tabletParty(w http.ResponseWriter, r *http.Request) (string, *authz.HandoffStatus, bool) {
	c, ok := s.caller(w, r)
	if !ok {
		return "", nil, false
	}
	id := routeparams.Param(r, "id")
	status, err := authz.GetHandoff(r.Context(), c, id, s.api.Now().UTC())
	if err != nil {
		fail(w, authz.Map(err))
		return "", nil, false
	}
	var rows []struct {
		Recipient string `json:"recipient_account_id"`
		Kind      string `json:"kind"`
	}
	err = c.Get(r.Context(), "/rest/v1/handoffs", url.Values{"id": {"eq." + id}, "select": {"recipient_account_id,kind"}, "limit": {"1"}}, &rows)
	if err != nil || len(rows) != 1 || rows[0].Recipient != c.User.ID || rows[0].Kind != "device_package" || status.Status != "pending" || !status.ContentStored {
		fail(w, authz.ErrNotAllowed)
		return "", nil, false
	}
	return c.User.ID, status, true
}
func (s *server) startTablet(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	recipient, status, ok := s.tabletParty(w, r)
	if !ok {
		return
	}
	var input struct {
		Ref string `json:"ref"`
	}
	if !decode(w, r, &input, false) {
		return
	}
	if !tabletRef.MatchString(input.Ref) {
		fail(w, authz.ErrInvalid)
		return
	}
	c, ok := s.caller(w, r)
	if !ok {
		return
	}
	var ignored json.RawMessage
	if err := c.RPC(r.Context(), "prepare_result_registry", map[string]any{"p_session": status.SessionID}, &ignored); err != nil {
		fail(w, authz.Map(err))
		return
	}
	var registry struct {
		DatasetID string         `json:"datasetId"`
		Courses   []tabletCourse `json:"courses"`
	}
	if err := c.RPC(r.Context(), "result_registry", map[string]any{"p_session": status.SessionID}, &registry); err != nil {
		fail(w, authz.Map(err))
		return
	}
	b := tabletBinding{SchemaVersion: 1, SessionID: status.SessionID, DatasetID: registry.DatasetID, Courses: []tabletCourse{}}
	for _, id := range status.ClassIDs {
		found := false
		for _, course := range registry.Courses {
			if course.ClassID != id {
				continue
			}
			if b.InstructorID != "" && b.InstructorID != course.InstructorID {
				fail(w, authz.ErrInvalid)
				return
			}
			b.InstructorID = course.InstructorID
			course.InstructorID = ""
			filtered := []tabletSwimmer{}
			for _, sw := range course.Swimmers {
				if sw.Active {
					filtered = append(filtered, tabletSwimmer{SourceID: sw.SourceID, EnrollmentID: sw.EnrollmentID})
				}
			}
			course.Swimmers = filtered
			b.Courses = append(b.Courses, course)
			found = true
			break
		}
		if !found {
			fail(w, authz.ErrNotAllowed)
			return
		}
	}
	if b.DatasetID == "" || b.InstructorID == "" || len(b.Courses) == 0 {
		fail(w, authz.ErrInvalid)
		return
	}
	token := func() (string, error) {
		v := make([]byte, 32)
		_, e := io.ReadFull(rand.Reader, v)
		return hex.EncodeToString(v), e
	}
	u, e := token()
	if e != nil {
		fail(w, authz.ErrUnavailable)
		return
	}
	rd, e := token()
	if e != nil {
		fail(w, authz.ErrUnavailable)
		return
	}
	env, _ := json.Marshal(tabletEnvelope{Ref: input.Ref, Recipient: recipient, Handoff: status.ID, Binding: b, Upload: u, Read: rd})
	s.tabletMu.Lock()
	defer s.tabletMu.Unlock()
	for id, old := range s.tabletPending {
		if !s.api.Now().Before(old.expires) {
			delete(s.tabletPending, id)
		}
	}
	if old := s.tabletPending[status.ID]; old.code != "" {
		if _, live := s.tablet.Status(old.code, old.secret); live {
			fail(w, authz.ErrInvalid)
			return
		}
	}
	code, secret, expires, e := s.tablet.Issue(env)
	if e != nil {
		fail(w, authz.ErrUnavailable)
		return
	}
	s.tabletPending[status.ID] = tabletApproval{code, secret, recipient, expires}
	okJSON := map[string]any{"code": code, "expires_at": expires, "server_path": "/api/tablet/" + secret}
	okResponse(w, 201, okJSON)
}

// okResponse avoids shadowing the package response helper with local booleans.
func okResponse(w http.ResponseWriter, status int, v any) { ok(w, status, v) }
func (s *server) tabletStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	recipient, status, good := s.tabletParty(w, r)
	if !good {
		return
	}
	s.tabletMu.Lock()
	defer s.tabletMu.Unlock()
	a, found := s.tabletPending[status.ID]
	if !found || a.recipient != recipient || !s.api.Now().Before(a.expires) {
		fail(w, authz.ErrNotFound)
		return
	}
	id, live := s.tablet.Status(a.code, a.secret)
	if !live {
		delete(s.tabletPending, status.ID)
		fail(w, authz.ErrNotFound)
		return
	}
	ok(w, 200, map[string]any{"pending": id != "", "attempt_id": id})
}
func (s *server) confirmTablet(w http.ResponseWriter, r *http.Request) {
	recipient, status, good := s.tabletParty(w, r)
	if !good {
		return
	}
	var input struct {
		Attempt string `json:"attempt_id"`
	}
	if !decode(w, r, &input, false) {
		return
	}
	s.tabletMu.Lock()
	defer s.tabletMu.Unlock()
	a, found := s.tabletPending[status.ID]
	if !found || a.recipient != recipient || !s.api.Now().Before(a.expires) || s.tablet.Approve(a.code, input.Attempt) != nil {
		fail(w, authz.ErrNotFound)
		return
	}
	delete(s.tabletPending, status.ID)
	noContent(w)
}
func (s *server) redeemTablet(w http.ResponseWriter, r *http.Request) {
	s.redeemTabletWithin(w, r, 20*time.Second)
}

// The random URL secret identifies an issuance even if a six-digit code is reused.
func (s *server) cancelTabletAttempt(code, secret, attempt string) {
	s.tabletMu.Lock()
	defer s.tabletMu.Unlock()
	s.tablet.Cancel(code, attempt)
	for id, approval := range s.tabletPending {
		if approval.code == code && approval.secret == secret {
			delete(s.tabletPending, id)
			break
		}
	}
}

func (s *server) redeemTabletWithin(w http.ResponseWriter, r *http.Request, wait time.Duration) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct {
		Code string `json:"code"`
	}
	if !decode(w, r, &input, false) {
		return
	}
	ip, _, e := net.SplitHostPort(r.RemoteAddr)
	if e != nil {
		ip = r.RemoteAddr
	}
	secret := routeparams.Param(r, "secret")
	attempt, ch, e := s.tablet.Begin(input.Code, secret, ip)
	if e != nil {
		if e == tabletrendezvous.ErrLimited {
			http.Error(w, "Too many attempts", 429)
		} else {
			http.Error(w, "Not found", 404)
		}
		return
	}
	defer s.cancelTabletAttempt(input.Code, secret, attempt)
	timer := time.NewTimer(wait)
	defer timer.Stop()
	var raw []byte
	select {
	case raw = <-ch:
	case <-timer.C:
		http.Error(w, "Not found", 404)
		return
	case <-r.Context().Done():
		return
	}
	if len(raw) == 0 {
		http.Error(w, "Not found", 404)
		return
	}
	var env tabletEnvelope
	if json.Unmarshal(raw, &env) != nil {
		http.Error(w, "Not found", 404)
		return
	}
	payload, _ := json.Marshal(env.Binding)
	var body map[string]any
	_ = json.Unmarshal(payload, &body)
	hash := func(v string) string { x := sha256.Sum256([]byte(v)); return hex.EncodeToString(x[:]) }
	body["uploadHash"] = hash(env.Upload)
	body["readHash"] = hash(env.Read)
	c, e := s.api.Clients().Service()
	if e != nil {
		http.Error(w, "Unavailable", 503)
		return
	}
	var preview struct {
		Handoff    string `json:"handoff_id"`
		Key        string `json:"content_key"`
		Ciphertext string `json:"ciphertext"`
	}
	if e = c.RPC(r.Context(), "preview_tablet_handoff", map[string]any{"p_ref": env.Ref, "p_recipient": env.Recipient, "p_handoff": env.Handoff}, &preview); e != nil || preview.Handoff != env.Handoff {
		http.Error(w, "Not found", 404)
		return
	}
	key, e := base64.StdEncoding.DecodeString(preview.Key)
	if e != nil {
		http.Error(w, "Unavailable", 502)
		return
	}
	ciphertext, e := base64.StdEncoding.DecodeString(preview.Ciphertext)
	if e != nil {
		http.Error(w, "Unavailable", 502)
		return
	}
	block, e := aes.NewCipher(key)
	if e != nil {
		http.Error(w, "Unavailable", 502)
		return
	}
	gcm, e := cipher.NewGCM(block)
	if e != nil || len(ciphertext) <= gcm.NonceSize() {
		http.Error(w, "Unavailable", 502)
		return
	}
	plain, e := gcm.Open(nil, ciphertext[:gcm.NonceSize()], ciphertext[gcm.NonceSize():], []byte(env.Handoff))
	if e != nil {
		http.Error(w, "Unavailable", 502)
		return
	}
	pkg, e := validateTabletPackage(plain, env.Binding)
	if e != nil {
		http.Error(w, "Unavailable", 502)
		return
	}
	var result struct {
		Handoff string `json:"handoff_id"`
		Grant   struct {
			ExpiresAt string `json:"expiresAt"`
		} `json:"grant"`
	}
	if e = c.RPC(r.Context(), "approve_tablet_handoff", map[string]any{"p_ref": env.Ref, "p_body": body, "p_recipient": env.Recipient, "p_handoff": env.Handoff}, &result); e != nil || result.Handoff != env.Handoff {
		http.Error(w, "Not found", 404)
		return
	}
	delete(body, "uploadHash")
	delete(body, "readHash")
	body["uploadToken"] = env.Upload
	body["readToken"] = env.Read
	body["expiresAt"] = result.Grant.ExpiresAt
	ok(w, 200, map[string]any{"package": pkg, "sync": body})
}

func validateTabletPackage(raw []byte, b tabletBinding) (map[string]any, error) {
	var p map[string]any
	if len(raw) > 1<<20 || !utf8.Valid(raw) || json.Unmarshal(raw, &p) != nil || p["schemaVersion"] != float64(1) || p["kind"] != "rec-tablet-classes" || p["datasetId"] != b.DatasetID {
		return nil, authz.ErrInvalid
	}
	if !tabletString(p["instructor"], 1000, true) {
		return nil, authz.ErrInvalid
	}
	allowedTop := map[string]bool{"schemaVersion": true, "kind": true, "datasetId": true, "instructor": true, "courses": true, "sync": true}
	for k := range p {
		if !allowedTop[k] {
			return nil, authz.ErrInvalid
		}
	}
	courses, yes := p["courses"].([]any)
	if !yes || len(courses) == 0 || len(courses) > 50 || len(courses) != len(b.Courses) {
		return nil, authz.ErrInvalid
	}
	seen := map[string]bool{}
	swimmerNames := map[string]string{}
	for _, v := range courses {
		c, yes := v.(map[string]any)
		if !yes {
			return nil, authz.ErrInvalid
		}
		allowed := map[string]bool{"sourceId": true, "name": true, "level": true, "startTime": true, "location": true, "lessonDates": true, "swimmers": true, "lessonPlans": true}
		for k := range c {
			if !allowed[k] {
				return nil, authz.ErrInvalid
			}
		}
		for _, field := range []string{"sourceId", "name", "level", "startTime"} {
			if !tabletString(c[field], 1000, true) {
				return nil, authz.ErrInvalid
			}
		}
		if location, exists := c["location"]; exists && !tabletString(location, 1000, false) {
			return nil, authz.ErrInvalid
		}
		start := c["startTime"].(string)
		parsedTime, err := time.Parse("15:04", start)
		if err != nil || parsedTime.Format("15:04") != start {
			return nil, authz.ErrInvalid
		}
		source, yes := c["sourceId"].(string)
		if !yes || seen[source] {
			return nil, authz.ErrInvalid
		}
		seen[source] = true
		var bound *tabletCourse
		for i := range b.Courses {
			if b.Courses[i].SourceID == source {
				bound = &b.Courses[i]
				break
			}
		}
		if bound == nil {
			return nil, authz.ErrInvalid
		}
		dates, good := c["lessonDates"].([]any)
		if !good || len(dates) == 0 || len(dates) > 366 {
			return nil, authz.ErrInvalid
		}
		parsed := make([]string, 0, len(dates))
		dateSet := map[string]bool{}
		for _, v := range dates {
			d, good := v.(string)
			if !good {
				return nil, authz.ErrInvalid
			}
			dt, err := time.Parse("2006-01-02", d)
			if err != nil || dt.Year() < 1 || dt.Format("2006-01-02") != d {
				return nil, authz.ErrInvalid
			}
			if dateSet[d] {
				return nil, authz.ErrInvalid
			}
			dateSet[d] = true
			parsed = append(parsed, d)
		}
		if !reflect.DeepEqual(parsed, bound.LessonDates) {
			return nil, authz.ErrInvalid
		}
		swimmers, yes := c["swimmers"].([]any)
		if !yes || len(swimmers) > 500 || len(swimmers) != len(bound.Swimmers) {
			return nil, authz.ErrInvalid
		}
		ss := map[string]bool{}
		for _, v := range swimmers {
			x, yes := v.(map[string]any)
			if !yes {
				return nil, authz.ErrInvalid
			}
			for k := range x {
				if k != "sourceId" && k != "name" && k != "level" {
					return nil, authz.ErrInvalid
				}
			}
			if !tabletString(x["name"], 1000, true) || !tabletString(x["sourceId"], 1000, true) {
				return nil, authz.ErrInvalid
			}
			if level, exists := x["level"]; exists {
				classPrivate := tabletNormalizedLevel(c["level"].(string)) == "splashprivate"
				if !tabletString(level, 1000, !classPrivate) {
					return nil, authz.ErrInvalid
				}
				if !classPrivate && tabletNormalizedLevel(level.(string)) == "splashprivate" {
					return nil, authz.ErrInvalid
				}
			}
			id, yes := x["sourceId"].(string)
			if !yes || ss[id] {
				return nil, authz.ErrInvalid
			}
			ss[id] = true
			name := strings.TrimSpace(x["name"].(string))
			if prior, exists := swimmerNames[id]; exists && prior != name {
				return nil, authz.ErrInvalid
			}
			swimmerNames[id] = name
			found := false
			for _, a := range bound.Swimmers {
				if a.SourceID == id {
					found = true
				}
			}
			if !found {
				return nil, authz.ErrInvalid
			}
		}
		if plans, exists := c["lessonPlans"]; exists && !safeTabletPlans(plans, parsed) {
			return nil, authz.ErrInvalid
		}
	}
	p["sync"] = b
	return p, nil
}
func tabletString(v any, max int, required bool) bool {
	s, ok := v.(string)
	return ok && utf8.RuneCountInString(s) <= max && (!required || strings.TrimSpace(s) != "")
}
func tabletNormalizedLevel(value string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, value)
}
func tabletBytes(v any, max int, required bool) bool {
	s, ok := v.(string)
	return ok && len(s) <= max && (!required || strings.TrimSpace(s) != "")
}
func tabletInt(v any, min, max int) bool {
	n, ok := v.(float64)
	return ok && n >= float64(min) && n <= float64(max) && math.Trunc(n) == n
}
func optionalTabletString(m map[string]any, key string, max int) bool {
	v, yes := m[key]
	return !yes || tabletBytes(v, max, false)
}
func safeTabletPlans(v any, dates []string) bool {
	plans, ok := v.([]any)
	if !ok || len(plans) > 366 {
		return false
	}
	allowedDates := map[string]bool{}
	for _, d := range dates {
		allowedDates[d] = true
	}
	seen := map[string]bool{}
	for _, item := range plans {
		p, ok := item.(map[string]any)
		if !ok {
			return false
		}
		for k := range p {
			if k != "date" && k != "curriculumLevel" && k != "rows" {
				return false
			}
		}
		date, ok := p["date"].(string)
		if !ok || !allowedDates[date] || seen[date] || !tabletBytes(p["curriculumLevel"], 100, false) {
			return false
		}
		seen[date] = true
		rows, ok := p["rows"].([]any)
		if !ok || len(rows) > 200 {
			return false
		}
		for _, item := range rows {
			row, ok := item.(map[string]any)
			if !ok {
				return false
			}
			for k := range row {
				switch k {
				case "skill", "skillId", "activity", "activities", "location", "duration", "equipment", "workout":
				default:
					return false
				}
			}
			for k, max := range map[string]int{"skill": 2000, "skillId": 200, "activity": 10000, "location": 100} {
				if !optionalTabletString(row, k, max) {
					return false
				}
			}
			if !tabletInt(row["duration"], 1, 240) {
				return false
			}
			if equipment, yes := row["equipment"]; yes {
				items, ok := equipment.([]any)
				if !ok || len(items) > 50 {
					return false
				}
				seenItems := map[string]bool{}
				for _, item := range items {
					if !tabletString(item, 100, true) {
						return false
					}
					key := strings.ToLower(strings.TrimSpace(item.(string)))
					if seenItems[key] {
						return false
					}
					seenItems[key] = true
				}
			}
			if workout, yes := row["workout"]; yes && !safeTabletWorkout(workout) {
				return false
			}
			if activities, yes := row["activities"]; yes {
				a, ok := activities.([]any)
				if !ok || len(a) > 100 {
					return false
				}
				texts := []string{}
				for _, v := range a {
					x, ok := v.(map[string]any)
					if !ok {
						return false
					}
					for k := range x {
						if k != "kind" && k != "text" {
							return false
						}
					}
					if x["kind"] != "library" && x["kind"] != "custom" || !tabletBytes(x["text"], 10000, true) {
						return false
					}
					texts = append(texts, x["text"].(string))
				}
				if len(texts) > 0 {
					if _, yes := row["workout"]; yes {
						return false
					}
					if row["activity"] != strings.Join(texts, "\n\n") {
						return false
					}
				}
			}
		}
	}
	return true
}
func safeTabletWorkout(v any) bool {
	w, ok := v.(map[string]any)
	if !ok {
		return false
	}
	for k := range w {
		if k != "version" && k != "title" && k != "sections" {
			return false
		}
	}
	if w["version"] != float64(1) || !tabletString(w["title"], 200, true) {
		return false
	}
	sections, ok := w["sections"].(map[string]any)
	if !ok || len(sections) != 3 {
		return false
	}
	total := 0
	for k, v := range sections {
		if k != "warmUp" && k != "mainSet" && k != "coolDown" {
			return false
		}
		sets, ok := v.([]any)
		if !ok || len(sets) == 0 {
			return false
		}
		total += len(sets)
		for _, item := range sets {
			x, ok := item.(map[string]any)
			if !ok {
				return false
			}
			for k := range x {
				if k != "repetitions" && k != "distance" && k != "activity" && k != "notes" && k != "timing" {
					return false
				}
			}
			if !tabletInt(x["repetitions"], 1, 1000) || !tabletInt(x["distance"], 1, 10000) || !tabletString(x["activity"], 200, true) || !tabletString(x["notes"], 1000, false) {
				return false
			}
			if timing, yes := x["timing"]; yes {
				tm, ok := timing.(map[string]any)
				if !ok {
					return false
				}
				for k := range tm {
					if k != "kind" && k != "seconds" {
						return false
					}
				}
				if tm["kind"] != "rest" && tm["kind"] != "interval" || !tabletInt(tm["seconds"], 1, 3600) {
					return false
				}
			}
		}
	}
	return total <= 100
}

// The prefix selects a pairing attempt only. After pairing, bearer grants alone
// authorize Results; the prefix remains routable across API restarts.
func (s *server) tabletResults(w http.ResponseWriter, r *http.Request) {
	if !tabletRef.MatchString(routeparams.Param(r, "secret")) {
		http.Error(w, "Not found", 404)
		return
	}
	clone := r.Clone(r.Context())
	u := *r.URL
	clone.URL = &u
	if r.Method == "GET" {
		clone.URL.Path = "/api/device-results"
	} else {
		clone.URL.Path = "/api/device-results/upload"
	}
	s.api.Results(w, clone)
}
func (s *server) retiredTabletRedeem(w http.ResponseWriter, r *http.Request) {
	http.Error(w, "Not found", 404)
}

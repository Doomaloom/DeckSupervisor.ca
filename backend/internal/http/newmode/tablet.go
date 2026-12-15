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
	"net"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"time"

	"github.com/gorilla/mux"
)

type tabletApproval struct {
	code, recipient string
	expires         time.Time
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
	if old, exists := s.tabletPending[status.ID]; exists && s.api.Now().Before(old.expires) {
		fail(w, authz.ErrInvalid)
		return
	}
	code, secret, expires, e := s.tablet.Issue(env)
	if e != nil {
		fail(w, authz.ErrUnavailable)
		return
	}
	s.tabletPending[status.ID] = tabletApproval{code, recipient, expires}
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
	a, found := s.tabletPending[status.ID]
	s.tabletMu.Unlock()
	if !found || a.recipient != recipient || !s.api.Now().Before(a.expires) {
		fail(w, authz.ErrNotFound)
		return
	}
	id, pending := s.tablet.Pending(a.code)
	ok(w, 200, map[string]any{"pending": pending, "attempt_id": id})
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
	a, found := s.tabletPending[status.ID]
	s.tabletMu.Unlock()
	if !found || a.recipient != recipient || !s.api.Now().Before(a.expires) || s.tablet.Approve(a.code, input.Attempt) != nil {
		fail(w, authz.ErrNotFound)
		return
	}
	s.tabletMu.Lock()
	delete(s.tabletPending, status.ID)
	s.tabletMu.Unlock()
	noContent(w)
}
func (s *server) redeemTablet(w http.ResponseWriter, r *http.Request) {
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
	attempt, ch, e := s.tablet.Begin(input.Code, routeparams.Param(r, "secret"), ip)
	if e != nil {
		if e == tabletrendezvous.ErrLimited {
			http.Error(w, "Too many attempts", 429)
		} else {
			http.Error(w, "Not found", 404)
		}
		return
	}
	defer s.tablet.Cancel(input.Code, attempt)
	timer := time.NewTimer(20 * time.Second)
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
	if json.Unmarshal(raw, &p) != nil || p["schemaVersion"] != float64(1) || p["kind"] != "rec-tablet-classes" || p["datasetId"] != b.DatasetID {
		return nil, authz.ErrInvalid
	}
	if _, yes := p["instructor"].(string); !yes {
		return nil, authz.ErrInvalid
	}
	allowedTop := map[string]bool{"schemaVersion": true, "kind": true, "datasetId": true, "instructor": true, "courses": true, "sync": true}
	for k := range p {
		if !allowedTop[k] {
			return nil, authz.ErrInvalid
		}
	}
	courses, yes := p["courses"].([]any)
	if !yes || len(courses) != len(b.Courses) {
		return nil, authz.ErrInvalid
	}
	seen := map[string]bool{}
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
		if !good {
			return nil, authz.ErrInvalid
		}
		parsed := make([]string, 0, len(dates))
		for _, v := range dates {
			d, good := v.(string)
			if !good {
				return nil, authz.ErrInvalid
			}
			parsed = append(parsed, d)
		}
		if !reflect.DeepEqual(parsed, bound.LessonDates) {
			return nil, authz.ErrInvalid
		}
		swimmers, yes := c["swimmers"].([]any)
		if !yes || len(swimmers) != len(bound.Swimmers) {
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
			id, yes := x["sourceId"].(string)
			if !yes || ss[id] {
				return nil, authz.ErrInvalid
			}
			ss[id] = true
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
		if plans, exists := c["lessonPlans"]; exists && !safeTabletPlans(plans) {
			return nil, authz.ErrInvalid
		}
	}
	p["sync"] = b
	return p, nil
}
func safeTabletPlans(v any) bool {
	plans, ok := v.([]any)
	if !ok {
		return false
	}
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
		rows, ok := p["rows"].([]any)
		if !ok {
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
			if workout, yes := row["workout"]; yes && !safeTabletWorkout(workout) {
				return false
			}
			if activities, yes := row["activities"]; yes {
				a, ok := activities.([]any)
				if !ok {
					return false
				}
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
	sections, ok := w["sections"].(map[string]any)
	if !ok {
		return false
	}
	for k, v := range sections {
		if k != "warmUp" && k != "mainSet" && k != "coolDown" {
			return false
		}
		sets, ok := v.([]any)
		if !ok {
			return false
		}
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
			}
		}
	}
	return true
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

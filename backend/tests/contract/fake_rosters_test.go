package contract

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// Upstream fake specific to the rosters family: Supabase Auth (user lookup and
// refresh) plus a small stateful PostgREST model of sessions, session shares,
// roster level edits, per-swimmer level edits, roster class hashes, roster
// print updates and schematics. It follows the row-level-security policies of
// backend/supabase_rls_reset.sql and the RPCs of
// backend/supabase_roster_print_updates.sql and
// backend/supabase_session_instructors.sql (save_instructor_schematic), so the
// owner / full-time team member / part-time team member / shared with roster
// edits / shared read-only / expired share / assigned instructor / another
// account callers differ the way they do upstream. It is a model, not the
// database: what only a real PostgreSQL can prove is listed in the family report.
//
// Every identifier in this file starts with "rs" so it cannot collide with the
// other families' helpers in the shared package.

var rsUUID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
var rsHash64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

const (
	rsOwnerID    = "00000000-0000-4000-8000-0000000000a1"
	rsOwner2ID   = "00000000-0000-4000-8000-0000000000a2"
	rsTeamerID   = "00000000-0000-4000-8000-0000000000b1"
	rsPartID     = "00000000-0000-4000-8000-0000000000b2"
	rsShareEdID  = "00000000-0000-4000-8000-0000000000c1"
	rsShareROID  = "00000000-0000-4000-8000-0000000000c2"
	rsShareOldID = "00000000-0000-4000-8000-0000000000c3"
	rsInstrID    = "00000000-0000-4000-8000-0000000000d1"
	rsStrangerID = "00000000-0000-4000-8000-0000000000e1"
	rsTeam1      = "00000000-0000-4000-8000-000000001001"
	rsSession1   = "00000000-0000-4000-8000-000000003001" // owner's session, team 1
	rsSession2   = "00000000-0000-4000-8000-000000003002" // another account's session
	rsUnknown    = "00000000-0000-4000-8000-0000000030ff"
	rsAssign1    = "00000000-0000-4000-8000-000000004001"
	rsRemovedIns = "00000000-0000-4000-8000-0000000050ff"
)

type rsUser struct {
	Key, ID, Email, Type string
	Token, Refresh       string
}

func rsUsers() []*rsUser {
	return []*rsUser{
		{Key: "owner", ID: rsOwnerID, Email: "owner@example.test", Type: "full_time"},
		{Key: "owner2", ID: rsOwner2ID, Email: "owner2@example.test", Type: "full_time"},
		{Key: "teamer", ID: rsTeamerID, Email: "teamer@example.test", Type: "full_time"},
		{Key: "parttimer", ID: rsPartID, Email: "parttimer@example.test", Type: "part_time"},
		{Key: "shareed", ID: rsShareEdID, Email: "shareed@example.test", Type: "part_time"},
		{Key: "sharero", ID: rsShareROID, Email: "sharero@example.test", Type: "part_time"},
		{Key: "shareold", ID: rsShareOldID, Email: "shareold@example.test", Type: "part_time"},
		{Key: "instr", ID: rsInstrID, Email: "instr@example.test", Type: "part_time"},
		{Key: "stranger", ID: rsStrangerID, Email: "stranger@example.test", Type: "part_time"},
	}
}

// rsVars are the run values: one access token per user, one refresh token per
// user and an expired access token. None is ever stored in a golden.
func rsVars() map[string]string {
	vars := map[string]string{"EXPIRED": syntheticJWT(1_000_000_000)}
	for i, u := range rsUsers() {
		vars[strings.ToUpper(u.Key)] = syntheticJWT(farFutureExp + int64(i) + 1)
		vars["REFRESH_"+strings.ToUpper(u.Key)] = "refresh-" + u.Key + "-placeholder"
	}
	return vars
}

// rsNameHash is what the web client stores for a swimmer: the unsalted SHA-256
// of the name (frontend/src/lib/rosterEditsApi.ts). Synthetic names only.
func rsNameHash(name string) string {
	sum := sha256.Sum256([]byte(name))
	return hex.EncodeToString(sum[:])
}

type rsFail struct {
	Status int // -1 drops the connection without a response
	Body   string
}

type rsShare struct {
	Session, With string
	AllowEdits    bool
	Stale         bool // share_date is not today (Toronto)
}

type rsWorld struct {
	mu          sync.Mutex
	users       []*rsUser
	sessions    []map[string]any
	shares      []rsShare
	levelEdits  []map[string]any
	studentEdit []map[string]any
	hashes      []map[string]any
	updates     []map[string]any
	schematics  []map[string]any
	fails       map[string]rsFail
	tick, revN  int
}

func rsNewWorld(vars map[string]string) *rsWorld {
	w := &rsWorld{fails: map[string]rsFail{}}
	for _, u := range rsUsers() {
		u.Token = vars[strings.ToUpper(u.Key)]
		u.Refresh = vars["REFRESH_"+strings.ToUpper(u.Key)]
		w.users = append(w.users, u)
	}
	w.sessions = []map[string]any{
		{"id": rsSession1, "created_by": rsOwnerID, "team_id": rsTeam1},
		{"id": rsSession2, "created_by": rsOwner2ID, "team_id": nil},
	}
	w.shares = []rsShare{
		{Session: rsSession1, With: rsShareEdID, AllowEdits: true},
		{Session: rsSession1, With: rsShareROID},
		{Session: rsSession1, With: rsShareOldID, AllowEdits: true, Stale: true},
	}
	lvl := func(session, code, level, by string) {
		w.levelEdits = append(w.levelEdits, map[string]any{"session_id": session, "code": code, "level": level, "created_by": by})
	}
	stu := func(session, code, hash, level, by string) {
		w.studentEdit = append(w.studentEdit, map[string]any{"session_id": session, "code": code, "student_name_hash": hash, "level": level, "created_by": by})
	}
	lvl(rsSession1, "C100", "Level 3", rsOwnerID)
	lvl(rsSession1, "C200", "Level 5", rsOwnerID)
	lvl(rsSession2, "C900", "Level 1", rsOwner2ID)
	stu(rsSession1, "C100", rsNameHash("Swimmer One"), "Level 4", rsOwnerID)
	stu(rsSession1, "C100", rsNameHash("Swimmer Two"), "Level 2", rsOwnerID)
	stu(rsSession1, "C200", rsNameHash("Swimmer Three"), "Level 6", rsShareEdID)
	stu(rsSession2, "C900", rsNameHash("Swimmer Nine"), "Level 2", rsOwner2ID)
	// Print tracking for session 1: two classes were re-uploaded with changed rosters.
	w.seedHash(rsSession1, "C100", rsNameHash("class C100 roster"), "Monday")
	w.seedHash(rsSession1, "C200", rsNameHash("class C200 roster"), "Tuesday")
	w.seedHash(rsSession1, "C300", rsNameHash("class C300 roster"), "Wednesday")
	w.seedUpdate(rsSession1, "C100", rsNameHash("class C100 roster"))
	w.seedUpdate(rsSession1, "C200", rsNameHash("class C200 roster"))
	w.seedHash(rsSession2, "C900", rsNameHash("class C900 roster"), "Friday")
	w.seedUpdate(rsSession2, "C900", rsNameHash("class C900 roster"))
	w.schematics = []map[string]any{
		{"session_id": rsSession1, "created_by": rsOwnerID, "data": map[string]any{
			"instructors": []any{"Inez Instructor"},
			"assignments": []any{map[string]any{"id": rsAssign1, "name": "Inez Instructor",
				"classes": []any{map[string]any{"code": "C100", "level": "Level 3", "start_time": "18:00", "end_time": "18:30"}}}},
		}},
		{"session_id": rsSession2, "created_by": rsOwner2ID, "data": map[string]any{}},
	}
	return w
}

func (w *rsWorld) nextStamp() string {
	w.tick++
	return fmt.Sprintf("2026-03-05T10:%02d:00+00:00", w.tick)
}

func (w *rsWorld) nextRevision() string {
	w.revN++
	return fmt.Sprintf("00000000-0000-4000-8000-%012d", 900000+w.revN)
}

func (w *rsWorld) seedHash(session, code, hash, day string) {
	w.hashes = append(w.hashes, map[string]any{"session_id": session, "code": code, "roster_hash": hash,
		"class_details": map[string]any{"code": code, "serviceName": "Swim Kids", "day": day, "time": "6:00 PM", "location": "Lakeview Pool", "schedule": "Jan 5 - Mar 30", "instructor": "Inez Instructor"}})
}

func (w *rsWorld) seedUpdate(session, code, hash string) {
	w.updates = append(w.updates, map[string]any{"session_id": session, "code": code, "roster_hash": hash, "revision": w.nextRevision(), "changed_at": w.nextStamp()})
}

// failOn makes "METHOD /path" answer a fixed response (status -1: drop the
// connection) instead of running the model.
func (w *rsWorld) failOn(method, path string, status int, body string) {
	w.fails[method+" "+path] = rsFail{Status: status, Body: body}
}

// ---- predicates (the app_private functions) ----

func (w *rsWorld) user(id string) *rsUser {
	for _, u := range w.users {
		if u.ID == id {
			return u
		}
	}
	return nil
}

func (w *rsWorld) session(id string) map[string]any {
	for _, s := range w.sessions {
		if s["id"] == id {
			return s
		}
	}
	return nil
}

func (w *rsWorld) isOwner(session, uid string) bool {
	s := w.session(session)
	return s != nil && s["created_by"] == uid
}

func (w *rsWorld) validShare(session, uid string) (rsShare, bool) {
	for _, sh := range w.shares {
		if sh.Session == session && sh.With == uid && !sh.Stale {
			return sh, true
		}
	}
	return rsShare{}, false
}

func (w *rsWorld) isFullTime(uid string) bool {
	u := w.user(uid)
	return u != nil && u.Type == "full_time"
}

func (w *rsWorld) inTeam(session, uid string) bool {
	s := w.session(session)
	if s == nil || s["team_id"] == nil {
		return false
	}
	// team 1 is owned by the owner; the full-time teamer and part-time parttimer are members.
	return uid == rsOwnerID || uid == rsTeamerID || uid == rsPartID
}

func (w *rsWorld) canRead(session, uid string) bool {
	if w.isOwner(session, uid) {
		return true
	}
	if _, ok := w.validShare(session, uid); ok {
		return true
	}
	return w.isFullTime(uid) && w.inTeam(session, uid)
}

func (w *rsWorld) canEditRoster(session, uid string) bool {
	if w.isOwner(session, uid) {
		return true
	}
	sh, ok := w.validShare(session, uid)
	return ok && sh.AllowEdits
}

// canEditSession is public.can_edit_session: the session owner only.
func (w *rsWorld) canEditSession(session, uid string) bool { return w.isOwner(session, uid) }

// ---- HTTP plumbing ----

func rsWrite(rw http.ResponseWriter, status int, body string) {
	if body != "" {
		rw.Header().Set("Content-Type", "application/json; charset=utf-8")
	}
	rw.WriteHeader(status)
	_, _ = rw.Write([]byte(body))
}

func rsJSON(rw http.ResponseWriter, status int, v any) {
	raw, _ := json.Marshal(v)
	rsWrite(rw, status, string(raw))
}

func rsPgError(rw http.ResponseWriter, status int, code, message string) {
	rsJSON(rw, status, map[string]any{"code": code, "details": nil, "hint": nil, "message": message})
}

func rsDrop(rw http.ResponseWriter) {
	if hj, ok := rw.(http.Hijacker); ok {
		if conn, _, err := hj.Hijack(); err == nil {
			conn.Close()
		}
	}
}

// on registers a handler that first honours failOn. Every response closes its
// connection, so a dropped connection is never retried on a reused one.
func (w *rsWorld) on(f *Fake, method, path string, h http.HandlerFunc) {
	f.On(method, path, func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Connection", "close")
		w.mu.Lock()
		fail, failing := w.fails[method+" "+path]
		w.mu.Unlock()
		if failing {
			if fail.Status == -1 {
				rsDrop(rw)
				return
			}
			rsWrite(rw, fail.Status, fail.Body)
			return
		}
		w.mu.Lock()
		defer w.mu.Unlock()
		h(rw, r)
	})
}

func (w *rsWorld) caller(r *http.Request) *rsUser {
	token := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	for _, u := range w.users {
		if u.Token == token && token != "" {
			return u
		}
	}
	return nil
}

func (w *rsWorld) rest(f *Fake, method, path string, h func(rw http.ResponseWriter, r *http.Request, me *rsUser)) {
	w.on(f, method, path, func(rw http.ResponseWriter, r *http.Request) {
		me := w.caller(r)
		if me == nil {
			rsPgError(rw, 401, "PGRST301", "JWT expired")
			return
		}
		h(rw, r, me)
	})
}

func (w *rsWorld) install(f *Fake) {
	f.On("GET", "/auth/v1/user", func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Connection", "close")
		w.mu.Lock()
		u := w.caller(r)
		w.mu.Unlock()
		if u == nil {
			rsWrite(rw, 401, `{"msg":"invalid JWT"}`)
			return
		}
		rsJSON(rw, 200, map[string]any{"id": u.ID, "email": u.Email})
	})
	f.On("POST", "/auth/v1/token", func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Connection", "close")
		raw, _ := io.ReadAll(r.Body)
		var body struct {
			Refresh string `json:"refresh_token"`
		}
		_ = json.Unmarshal(raw, &body)
		w.mu.Lock()
		defer w.mu.Unlock()
		for _, u := range w.users {
			if u.Refresh == body.Refresh && body.Refresh != "" {
				rsJSON(rw, 200, map[string]any{
					"access_token": u.Token, "token_type": "bearer", "expires_in": 3600, "expires_at": farFutureExp + 1,
					"refresh_token": "rotated-" + u.Key + "-placeholder", "user": map[string]any{"id": u.ID, "email": u.Email},
				})
				return
			}
		}
		rsWrite(rw, 400, `{"error":"invalid_grant","error_description":"Invalid Refresh Token"}`)
	})
	w.rest(f, "GET", "/rest/v1/roster_level_edits", func(rw http.ResponseWriter, r *http.Request, me *rsUser) {
		w.getRows(rw, r, me, w.levelEdits)
	})
	w.rest(f, "GET", "/rest/v1/roster_student_level_edits", func(rw http.ResponseWriter, r *http.Request, me *rsUser) {
		w.getRows(rw, r, me, w.studentEdit)
	})
	w.rest(f, "POST", "/rest/v1/roster_level_edits", func(rw http.ResponseWriter, r *http.Request, me *rsUser) {
		w.upsertEdit(rw, r, me, "roster_level_edits", &w.levelEdits, []string{"session_id", "code"}, []string{"id", "session_id", "code", "level", "created_by", "created_at", "updated_at"})
	})
	w.rest(f, "POST", "/rest/v1/roster_student_level_edits", func(rw http.ResponseWriter, r *http.Request, me *rsUser) {
		w.upsertEdit(rw, r, me, "roster_student_level_edits", &w.studentEdit, []string{"session_id", "code", "student_name_hash"}, []string{"id", "session_id", "code", "student_name_hash", "level", "created_by", "created_at", "updated_at"})
	})
	w.rest(f, "DELETE", "/rest/v1/roster_level_edits", func(rw http.ResponseWriter, r *http.Request, me *rsUser) {
		w.deleteRows(rw, r, me, &w.levelEdits)
	})
	w.rest(f, "DELETE", "/rest/v1/roster_student_level_edits", func(rw http.ResponseWriter, r *http.Request, me *rsUser) {
		w.deleteRows(rw, r, me, &w.studentEdit)
	})
	w.rest(f, "GET", "/rest/v1/roster_print_updates", w.getPrintUpdates)
	w.rest(f, "GET", "/rest/v1/schematics", w.getSchematics)
	w.rest(f, "POST", "/rest/v1/rpc/can_read_session", w.rpcCanRead)
	w.rest(f, "POST", "/rest/v1/rpc/sync_roster_class_hashes", w.rpcSync)
	w.rest(f, "POST", "/rest/v1/rpc/resolve_roster_print_updates", w.rpcResolve)
	w.rest(f, "POST", "/rest/v1/rpc/save_instructor_schematic", w.rpcSaveSchematic)
}

// ---- PostgREST filter / projection helpers ----

type rsFilterSpec struct {
	col string
	ids []string
}

// rsFilters parses the eq./in. filters of a query for the given columns. A bad
// uuid in a uuid column is PostgreSQL's 22P02.
func rsFilters(q url.Values, uuidCols map[string]bool) ([]rsFilterSpec, string) {
	var specs []rsFilterSpec
	cols := make([]string, 0, len(q))
	for col := range q {
		cols = append(cols, col)
	}
	sort.Strings(cols)
	for _, col := range cols {
		switch col {
		case "select", "order", "limit", "on_conflict":
			continue
		}
		v := q.Get(col)
		var ids []string
		switch {
		case strings.HasPrefix(v, "eq."):
			ids = []string{strings.TrimPrefix(v, "eq.")}
		case strings.HasPrefix(v, "in.(") && strings.HasSuffix(v, ")"):
			ids = strings.Split(strings.TrimSuffix(strings.TrimPrefix(v, "in.("), ")"), ",")
		default:
			return nil, fmt.Sprintf("failed to parse filter (%s)", v)
		}
		if uuidCols[col] {
			for _, id := range ids {
				if !rsUUID.MatchString(id) {
					return nil, fmt.Sprintf("invalid input syntax for type uuid: %q", id)
				}
			}
		}
		specs = append(specs, rsFilterSpec{col, ids})
	}
	return specs, ""
}

func rsMatches(row map[string]any, specs []rsFilterSpec) bool {
	for _, s := range specs {
		got, _ := row[s.col].(string)
		ok := false
		for _, id := range s.ids {
			if got == id {
				ok = true
			}
		}
		if !ok {
			return false
		}
	}
	return true
}

func rsProject(row map[string]any, sel string) map[string]any {
	if sel == "" || sel == "*" {
		return row
	}
	out := map[string]any{}
	for _, c := range strings.Split(sel, ",") {
		if v, ok := row[strings.TrimSpace(c)]; ok {
			out[strings.TrimSpace(c)] = v
		}
	}
	return out
}

var rsSessionUUID = map[string]bool{"session_id": true}

func (w *rsWorld) getRows(rw http.ResponseWriter, r *http.Request, me *rsUser, table []map[string]any) {
	q := r.URL.Query()
	specs, bad := rsFilters(q, rsSessionUUID)
	if bad != "" {
		rsPgError(rw, 400, "22P02", bad)
		return
	}
	out := []map[string]any{}
	for _, row := range table {
		if rsMatches(row, specs) && w.canRead(row["session_id"].(string), me.ID) {
			out = append(out, rsProject(row, q.Get("select")))
		}
	}
	rsJSON(rw, 200, out)
}

func (w *rsWorld) upsertEdit(rw http.ResponseWriter, r *http.Request, me *rsUser, table string, rows *[]map[string]any, key, columns []string) {
	raw, _ := io.ReadAll(r.Body)
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil || body == nil {
		rsPgError(rw, 400, "PGRST102", "Empty or invalid json")
		return
	}
	known := map[string]bool{}
	for _, c := range columns {
		known[c] = true
	}
	names := make([]string, 0, len(body))
	for k := range body {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		if !known[k] {
			rsPgError(rw, 400, "PGRST204", fmt.Sprintf("Could not find the '%s' column of '%s' in the schema cache", k, table))
			return
		}
	}
	row := map[string]any{}
	for k, v := range body {
		switch val := v.(type) {
		case nil:
			row[k] = nil
		case string:
			row[k] = val
		case float64, bool:
			row[k] = fmt.Sprint(val)
		default:
			enc, _ := json.Marshal(val)
			row[k] = string(enc)
		}
	}
	for _, col := range []string{"session_id", "id", "created_by"} {
		if s, ok := row[col].(string); ok && !rsUUID.MatchString(s) {
			rsPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %q", s))
			return
		}
	}
	session, _ := row["session_id"].(string)
	if !w.canEditRoster(session, me.ID) || row["created_by"] != me.ID {
		rsPgError(rw, 403, "42501", fmt.Sprintf("new row violates row-level security policy for table %q", table))
		return
	}
	for _, col := range key[1:] {
		if s, ok := row[col].(string); !ok || s == "" {
			rsPgError(rw, 400, "23502", fmt.Sprintf("null value in column %q of relation %q violates not-null constraint", col, table))
			return
		}
	}
	if _, ok := row["level"].(string); !ok {
		rsPgError(rw, 400, "23502", fmt.Sprintf("null value in column %q of relation %q violates not-null constraint", "level", table))
		return
	}
	for _, existing := range *rows {
		same := true
		for _, col := range key {
			same = same && existing[col] == row[col]
		}
		if same {
			for k, v := range row {
				existing[k] = v
			}
			rsWrite(rw, 201, "")
			return
		}
	}
	*rows = append(*rows, row)
	rsWrite(rw, 201, "")
}

func (w *rsWorld) deleteRows(rw http.ResponseWriter, r *http.Request, me *rsUser, rows *[]map[string]any) {
	q := r.URL.Query()
	specs, bad := rsFilters(q, rsSessionUUID)
	if bad != "" {
		rsPgError(rw, 400, "22P02", bad)
		return
	}
	var kept []map[string]any
	removed := []map[string]any{}
	for _, row := range *rows {
		// Row-level security hides rows the caller may not delete: nothing is
		// deleted and no error is raised.
		if rsMatches(row, specs) && w.canRead(row["session_id"].(string), me.ID) && w.canEditRoster(row["session_id"].(string), me.ID) {
			removed = append(removed, rsProject(row, q.Get("select")))
			continue
		}
		kept = append(kept, row)
	}
	*rows = kept
	rsJSON(rw, 200, removed)
}

func (w *rsWorld) getPrintUpdates(rw http.ResponseWriter, r *http.Request, me *rsUser) {
	q := r.URL.Query()
	specs, bad := rsFilters(q, rsSessionUUID)
	if bad != "" {
		rsPgError(rw, 400, "22P02", bad)
		return
	}
	var rows []map[string]any
	for _, row := range w.updates {
		if rsMatches(row, specs) && w.canRead(row["session_id"].(string), me.ID) {
			rows = append(rows, row)
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if a["changed_at"] != b["changed_at"] {
			return a["changed_at"].(string) < b["changed_at"].(string)
		}
		return a["code"].(string) < b["code"].(string)
	})
	out := []map[string]any{}
	for _, row := range rows {
		out = append(out, rsProject(row, q.Get("select")))
	}
	rsJSON(rw, 200, out)
}

func (w *rsWorld) getSchematics(rw http.ResponseWriter, r *http.Request, me *rsUser) {
	q := r.URL.Query()
	specs, bad := rsFilters(q, rsSessionUUID)
	if bad != "" {
		rsPgError(rw, 400, "22P02", bad)
		return
	}
	out := []map[string]any{}
	for _, row := range w.schematics {
		if rsMatches(row, specs) && w.canRead(row["session_id"].(string), me.ID) {
			out = append(out, rsProject(row, q.Get("select")))
		}
	}
	if q.Get("limit") == "1" && len(out) > 1 {
		out = out[:1]
	}
	rsJSON(rw, 200, out)
}

// ---- RPCs ----

func (w *rsWorld) rpcBody(rw http.ResponseWriter, r *http.Request) (map[string]json.RawMessage, bool) {
	raw, _ := io.ReadAll(r.Body)
	var body map[string]json.RawMessage
	if err := json.Unmarshal(raw, &body); err != nil {
		rsPgError(rw, 400, "PGRST102", "Empty or invalid json")
		return nil, false
	}
	return body, true
}

func rsUUIDArg(rw http.ResponseWriter, raw json.RawMessage) (string, bool) {
	var s string
	if json.Unmarshal(raw, &s) != nil || !rsUUID.MatchString(s) {
		rsPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %s", string(raw)))
		return "", false
	}
	return s, true
}

func (w *rsWorld) rpcCanRead(rw http.ResponseWriter, r *http.Request, me *rsUser) {
	body, ok := w.rpcBody(rw, r)
	if !ok {
		return
	}
	session, ok := rsUUIDArg(rw, body["p_session_id"])
	if !ok {
		return
	}
	uid, ok := rsUUIDArg(rw, body["p_uid"])
	if !ok {
		return
	}
	rsJSON(rw, 200, uid == me.ID && w.canRead(session, me.ID))
}

func (w *rsWorld) rpcSync(rw http.ResponseWriter, r *http.Request, me *rsUser) {
	body, ok := w.rpcBody(rw, r)
	if !ok {
		return
	}
	session, ok := rsUUIDArg(rw, body["p_session"])
	if !ok {
		return
	}
	if !(w.canEditRoster(session, me.ID) || (w.isFullTime(me.ID) && w.canRead(session, me.ID))) {
		rsPgError(rw, 403, "42501", "Roster upload denied")
		return
	}
	var classes []map[string]any
	var emptyHash string
	_ = json.Unmarshal(body["p_empty_hash"], &emptyHash)
	if json.Unmarshal(body["p_classes"], &classes) != nil || !rsHash64.MatchString(emptyHash) {
		rsPgError(rw, 400, "23514", "Invalid roster hashes")
		return
	}
	seen := map[string]bool{}
	for _, c := range classes {
		code, _ := c["code"].(string)
		hash, _ := c["roster_hash"].(string)
		details, isObj := c["class_details"].(map[string]any)
		_, hasStudents := details["students"]
		if code == "" || code != strings.TrimSpace(code) || !rsHash64.MatchString(hash) || !isObj || hasStudents || seen[code] {
			rsPgError(rw, 400, "23514", "Invalid or duplicate course codes")
			return
		}
		seen[code] = true
	}
	initialized := false
	for _, h := range w.hashes {
		if h["session_id"] == session {
			initialized = true
		}
	}
	incoming := append([]map[string]any(nil), classes...)
	for _, h := range w.hashes {
		if h["session_id"] == session && !seen[h["code"].(string)] {
			incoming = append(incoming, map[string]any{"code": h["code"], "roster_hash": emptyHash, "class_details": h["class_details"]})
		}
	}
	for _, entry := range incoming {
		code := entry["code"].(string)
		var previous any
		var existing map[string]any
		for _, h := range w.hashes {
			if h["session_id"] == session && h["code"] == code {
				existing = h
				previous = h["roster_hash"]
			}
		}
		if existing == nil {
			w.hashes = append(w.hashes, map[string]any{"session_id": session, "code": code, "roster_hash": entry["roster_hash"], "class_details": entry["class_details"]})
		} else {
			existing["roster_hash"], existing["class_details"] = entry["roster_hash"], entry["class_details"]
		}
		if initialized && previous != entry["roster_hash"] {
			var update map[string]any
			for _, u := range w.updates {
				if u["session_id"] == session && u["code"] == code {
					update = u
				}
			}
			if update == nil {
				w.updates = append(w.updates, map[string]any{"session_id": session, "code": code})
				update = w.updates[len(w.updates)-1]
			}
			update["roster_hash"], update["revision"], update["changed_at"] = entry["roster_hash"], w.nextRevision(), w.nextStamp()
		}
	}
	out := []map[string]any{}
	for _, h := range w.hashes {
		if h["session_id"] == session {
			out = append(out, map[string]any{"code": h["code"], "roster_hash": h["roster_hash"], "class_details": h["class_details"]})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i]["code"].(string) < out[j]["code"].(string) })
	rsJSON(rw, 200, out)
}

func (w *rsWorld) rpcResolve(rw http.ResponseWriter, r *http.Request, me *rsUser) {
	body, ok := w.rpcBody(rw, r)
	if !ok {
		return
	}
	session, ok := rsUUIDArg(rw, body["p_session"])
	if !ok {
		return
	}
	if !w.canRead(session, me.ID) {
		rsPgError(rw, 403, "42501", "Session printing denied")
		return
	}
	var wanted []map[string]any
	if json.Unmarshal(body["p_updates"], &wanted) != nil {
		rsPgError(rw, 400, "23514", "Invalid print updates")
		return
	}
	var kept []map[string]any
	removed := []string{}
	for _, u := range w.updates {
		hit := false
		if u["session_id"] == session {
			for _, e := range wanted {
				if e["code"] == u["code"] && e["revision"] == u["revision"] {
					hit = true
				}
			}
		}
		if hit {
			removed = append(removed, u["code"].(string))
		} else {
			kept = append(kept, u)
		}
	}
	w.updates = kept
	rsJSON(rw, 200, removed)
}

func (w *rsWorld) rpcSaveSchematic(rw http.ResponseWriter, r *http.Request, me *rsUser) {
	body, ok := w.rpcBody(rw, r)
	if !ok {
		return
	}
	session, ok := rsUUIDArg(rw, body["p_session"])
	if !ok {
		return
	}
	if !w.canEditSession(session, me.ID) {
		rsPgError(rw, 403, "42501", "Session editing denied")
		return
	}
	var data any
	_ = json.Unmarshal(body["p_data"], &data)
	if obj, ok := data.(map[string]any); ok {
		if list, ok := obj["assignments"].([]any); ok {
			for _, a := range list {
				entry, _ := a.(map[string]any)
				id, _ := entry["id"].(string)
				if !rsUUID.MatchString(id) {
					rsPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %q", id))
					return
				}
				if entry["instructor_id"] == rsRemovedIns {
					rsPgError(rw, 400, "23514", "Instructor was removed. Reload the session.")
					return
				}
			}
		}
	}
	if data == nil {
		// schematics.data is NOT NULL: the insert inside the function fails.
		rsPgError(rw, 400, "23502", `null value in column "data" of relation "schematics" violates not-null constraint`)
		return
	}
	for _, s := range w.schematics {
		if s["session_id"] == session {
			s["data"] = data
			rsWrite(rw, 204, "")
			return
		}
	}
	w.schematics = append(w.schematics, map[string]any{"session_id": session, "created_by": me.ID, "data": data})
	rsWrite(rw, 204, "")
}

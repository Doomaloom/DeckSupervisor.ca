package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// Upstream fake specific to the teams family: Supabase Auth (user lookup and
// refresh) plus a small stateful PostgREST model of profiles, teams,
// team_members, team_invites and sessions. It follows the row-level-security
// policies of backend/supabase_rls_reset.sql and the RPCs of
// backend/supabase_invite_rpc.sql, so owner / member / non-member / another
// account differ the way they do upstream. It is a model, not the database:
// what only a real PostgreSQL can prove is listed in the family report.
//
// Every identifier in this file starts with "tm" so it cannot collide with the
// other families' helpers in the shared package.

var tmUUID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type tmUser struct {
	Key     string
	ID      string
	Email   string
	First   string
	Last    string
	Type    string
	Token   string // access token the user presents (run value, never stored)
	Refresh string // refresh token that maps to this user
}

type tmFail struct {
	Status int // -1 drops the connection without a response
	Body   string
}

type tmWorld struct {
	mu       sync.Mutex
	users    []*tmUser
	profiles []map[string]any
	teams    []map[string]any
	members  []map[string]any
	invites  []map[string]any
	sessions []map[string]any
	fails    map[string]tmFail
	nextID   int
	// hideProfiles makes every profile read answer an empty list (the row
	// "never appears" even after the insert).
	hideProfiles bool
}

func tmID(prefix, n string) string { return "00000000-0000-4000-8000-" + prefix + n }

const (
	tmOwnerID    = "00000000-0000-4000-8000-0000000000a1"
	tmOwner2ID   = "00000000-0000-4000-8000-0000000000a2"
	tmMemberID   = "00000000-0000-4000-8000-0000000000b1"
	tmMember2ID  = "00000000-0000-4000-8000-0000000000b2"
	tmStrangerID = "00000000-0000-4000-8000-0000000000c1"
	tmInviteeID  = "00000000-0000-4000-8000-0000000000d1"
	tmCandID     = "00000000-0000-4000-8000-0000000000d2"
	tmCand2ID    = "00000000-0000-4000-8000-0000000000d3"
	tmFullID     = "00000000-0000-4000-8000-0000000000d4"
	tmTeam1      = "00000000-0000-4000-8000-000000001001"
	tmTeam2      = "00000000-0000-4000-8000-000000001002"
	tmTeam3      = "00000000-0000-4000-8000-000000001003"
	tmInvite1    = "00000000-0000-4000-8000-000000002001"
	tmInvite2    = "00000000-0000-4000-8000-000000002002"
	tmInvite3    = "00000000-0000-4000-8000-000000002003"
	tmInvite4    = "00000000-0000-4000-8000-000000002004"
	tmSession1   = "00000000-0000-4000-8000-000000003001"
	tmSession2   = "00000000-0000-4000-8000-000000003002"
	tmSession3   = "00000000-0000-4000-8000-000000003003"
	tmUnknownID  = "00000000-0000-4000-8000-0000000000ff"
)

// tmTokens are the run values for the scenarios: one access token per user,
// one refresh token per user and an expired access token. None is ever stored
// in a golden.
func tmVars() map[string]string {
	vars := map[string]string{"EXPIRED": syntheticJWT(1_000_000_000)}
	for i, u := range tmUsers() {
		vars[strings.ToUpper(u.Key)] = syntheticJWT(farFutureExp + int64(i) + 1)
		vars["REFRESH_"+strings.ToUpper(u.Key)] = "refresh-" + u.Key + "-placeholder"
	}
	return vars
}

func tmUsers() []*tmUser {
	return []*tmUser{
		{Key: "owner", ID: tmOwnerID, Email: "owner@example.test", First: "Olive", Last: "Ownerton", Type: "full_time"},
		{Key: "owner2", ID: tmOwner2ID, Email: "owner2@example.test", First: "Omar", Last: "Otherowner", Type: "full_time"},
		{Key: "member", ID: tmMemberID, Email: "member@example.test", First: "Mia", Last: "Member", Type: "part_time"},
		{Key: "member2", ID: tmMember2ID, Email: "member2@example.test", First: "Max", Last: "Memberson", Type: "part_time"},
		{Key: "stranger", ID: tmStrangerID, Email: "stranger@example.test", First: "Sam", Last: "Stranger", Type: "part_time"},
		{Key: "invitee", ID: tmInviteeID, Email: "invitee@example.test", First: "Ivy", Last: "Invitee", Type: "part_time"},
		{Key: "cand", ID: tmCandID, Email: "ivan.candidate@example.test", First: "Ivan", Last: "Candidate", Type: "part_time"},
		{Key: "cand2", ID: tmCand2ID, Email: "ida.candidate@example.test", First: "Ida", Last: "Candidate", Type: "part_time"},
		{Key: "fulltimer", ID: tmFullID, Email: "fay.fulltimer@example.test", First: "Fay", Last: "Fulltimer", Type: "full_time"},
	}
}

func tmNewWorld(vars map[string]string) *tmWorld {
	w := &tmWorld{fails: map[string]tmFail{}}
	for _, u := range tmUsers() {
		u.Token = vars[strings.ToUpper(u.Key)]
		u.Refresh = vars["REFRESH_"+strings.ToUpper(u.Key)]
		w.users = append(w.users, u)
		var location any
		if u.Key == "owner" {
			location = "Lakeview Pool"
		}
		w.profiles = append(w.profiles, map[string]any{
			"id": u.ID, "email": u.Email, "first_name": u.First, "last_name": u.Last,
			"location": location, "account_type": u.Type, "created_at": "2026-01-01T00:00:00+00:00",
		})
	}
	team := func(id, name, owner, created string, locations []any) {
		w.teams = append(w.teams, map[string]any{"id": id, "name": name, "owner_id": owner, "available_locations": locations, "created_at": created})
	}
	team(tmTeam1, "Lakeview Dolphins", tmOwnerID, "2026-02-01T00:00:00+00:00", []any{"Lakeview Pool", "Harbour Pool"})
	team(tmTeam2, "Harbour Rays", tmOwner2ID, "2026-02-02T00:00:00+00:00", []any{"Harbour Pool"})
	team(tmTeam3, "Lakeview Juniors", tmOwnerID, "2026-02-03T00:00:00+00:00", []any{})
	member := func(team, user, role string) {
		w.members = append(w.members, map[string]any{"team_id": team, "user_id": user, "role": role, "created_at": "2026-03-01T00:00:00+00:00"})
	}
	member(tmTeam1, tmMemberID, "member")
	member(tmTeam1, tmMember2ID, "member")
	member(tmTeam2, tmMemberID, "member")
	member(tmTeam2, tmOwnerID, "member")
	invite := func(id, team, invitee, status string) {
		w.invites = append(w.invites, map[string]any{"id": id, "team_id": team, "invitee_id": invitee, "status": status, "created_at": "2026-03-02T00:00:00+00:00"})
	}
	invite(tmInvite1, tmTeam1, tmInviteeID, "pending")
	invite(tmInvite2, tmTeam2, tmInviteeID, "pending")
	invite(tmInvite3, tmTeam1, tmCandID, "declined")
	invite(tmInvite4, tmTeam1, tmStrangerID, "pending")
	session := func(id, team, by, day string) {
		w.sessions = append(w.sessions, map[string]any{
			"id": id, "team_id": team, "created_by": by, "session_day": day, "session_season": "Winter",
			"session_year": 2026, "start_date": "2026-01-05", "end_date": "2026-03-30", "location": "Lakeview Pool",
			"source_locations": []any{"Lakeview Pool"}, "session_start_time24": "18:00", "session_end_time24": "19:00",
			"instructors": []any{}, "updated_at": "2026-03-03T00:00:00+00:00",
		})
	}
	session(tmSession1, tmTeam1, tmOwnerID, "Monday")
	session(tmSession2, tmTeam1, tmMemberID, "Tuesday")
	session(tmSession3, tmTeam2, tmOwner2ID, "Wednesday")
	return w
}

// failOn makes "METHOD /path" answer a fixed response (status -1: drop the
// connection) instead of running the model.
func (w *tmWorld) failOn(method, path string, status int, body string) {
	w.fails[method+" "+path] = tmFail{Status: status, Body: body}
}

func (w *tmWorld) userByToken(token string) *tmUser {
	for _, u := range w.users {
		if u.Token == token {
			return u
		}
	}
	return nil
}

func (w *tmWorld) profile(id string) map[string]any {
	for _, p := range w.profiles {
		if p["id"] == id {
			return p
		}
	}
	return nil
}

func (w *tmWorld) team(id string) map[string]any {
	for _, t := range w.teams {
		if t["id"] == id {
			return t
		}
	}
	return nil
}

func (w *tmWorld) isOwner(team, uid string) bool {
	t := w.team(team)
	return t != nil && t["owner_id"] == uid
}

func (w *tmWorld) isMember(team, uid string) bool {
	for _, m := range w.members {
		if m["team_id"] == team && m["user_id"] == uid {
			return true
		}
	}
	return false
}

func (w *tmWorld) isInvitee(team, uid string) bool {
	for _, i := range w.invites {
		if i["team_id"] == team && i["invitee_id"] == uid && i["status"] == "pending" {
			return true
		}
	}
	return false
}

func (w *tmWorld) teamVisible(t map[string]any, uid string) bool {
	id, _ := t["id"].(string)
	return t["owner_id"] == uid || w.isMember(id, uid) || w.isInvitee(id, uid)
}

func (w *tmWorld) canReadProfile(pid, uid string) bool {
	if pid == uid {
		return true
	}
	for _, m := range w.members {
		if m["user_id"] != uid {
			continue
		}
		team, _ := m["team_id"].(string)
		if w.isMember(team, pid) || w.isOwner(team, pid) {
			return true
		}
	}
	for _, t := range w.teams {
		id, _ := t["id"].(string)
		if t["owner_id"] == uid && (w.isMember(id, pid) || w.isInvitee(id, pid)) {
			return true
		}
		if t["owner_id"] == pid && (w.isMember(id, uid) || w.isInvitee(id, uid)) {
			return true
		}
	}
	return false
}

func (w *tmWorld) sessionReadable(s map[string]any, uid string) bool {
	if s["created_by"] == uid {
		return true
	}
	team, _ := s["team_id"].(string)
	return team != "" && (w.isOwner(team, uid) || w.isMember(team, uid))
}

// ---- HTTP plumbing ----

func tmWrite(rw http.ResponseWriter, status int, body string) {
	if body != "" {
		rw.Header().Set("Content-Type", "application/json; charset=utf-8")
	}
	rw.WriteHeader(status)
	_, _ = rw.Write([]byte(body))
}

func tmPgError(rw http.ResponseWriter, status int, code, message string) {
	raw, _ := json.Marshal(map[string]any{"code": code, "details": nil, "hint": nil, "message": message})
	tmWrite(rw, status, string(raw))
}

func tmDrop(rw http.ResponseWriter) {
	if hj, ok := rw.(http.Hijacker); ok {
		if conn, _, err := hj.Hijack(); err == nil {
			conn.Close()
		}
	}
}

func tmJSON(rw http.ResponseWriter, status int, v any) {
	raw, _ := json.Marshal(v)
	tmWrite(rw, status, string(raw))
}

// on registers a handler that first honours failOn. Every response closes its
// connection, so a dropped connection is never retried on a reused one and the
// recorded upstream calls stay deterministic.
func (w *tmWorld) on(f *Fake, method, path string, h http.HandlerFunc) {
	f.On(method, path, func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Connection", "close")
		w.mu.Lock()
		fail, failing := w.fails[method+" "+path]
		w.mu.Unlock()
		if failing {
			if fail.Status == -1 {
				tmDrop(rw)
				return
			}
			tmWrite(rw, fail.Status, fail.Body)
			return
		}
		w.mu.Lock()
		defer w.mu.Unlock()
		h(rw, r)
	})
}

func (w *tmWorld) caller(r *http.Request) *tmUser {
	token := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	return w.userByToken(token)
}

func (w *tmWorld) rest(f *Fake, method, path string, h func(rw http.ResponseWriter, r *http.Request, me *tmUser)) {
	w.on(f, method, path, func(rw http.ResponseWriter, r *http.Request) {
		me := w.caller(r)
		if me == nil {
			tmPgError(rw, 401, "PGRST301", "JWT expired")
			return
		}
		h(rw, r, me)
	})
}

// install registers every upstream route the family's handlers use.
func (w *tmWorld) install(f *Fake) {
	f.On("GET", "/auth/v1/user", func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Connection", "close")
		w.mu.Lock()
		u := w.caller(r)
		w.mu.Unlock()
		if u == nil {
			tmWrite(rw, 401, `{"msg":"invalid JWT"}`)
			return
		}
		tmJSON(rw, 200, map[string]any{"id": u.ID, "email": u.Email})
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
				tmJSON(rw, 200, map[string]any{
					"access_token": u.Token, "token_type": "bearer", "expires_in": 3600, "expires_at": farFutureExp + 1,
					"refresh_token": "rotated-" + u.Key + "-placeholder", "user": map[string]any{"id": u.ID, "email": u.Email},
				})
				return
			}
		}
		tmWrite(rw, 400, `{"error":"invalid_grant","error_description":"Invalid Refresh Token"}`)
	})
	w.rest(f, "GET", "/rest/v1/profiles", w.getProfiles)
	w.rest(f, "POST", "/rest/v1/profiles", w.postProfiles)
	w.rest(f, "GET", "/rest/v1/teams", w.getTeams)
	w.rest(f, "POST", "/rest/v1/teams", w.postTeams)
	w.rest(f, "PATCH", "/rest/v1/teams", w.patchTeams)
	w.rest(f, "GET", "/rest/v1/team_members", w.getMembers)
	w.rest(f, "DELETE", "/rest/v1/team_members", w.deleteMembers)
	w.rest(f, "GET", "/rest/v1/team_invites", w.getInvites)
	w.rest(f, "POST", "/rest/v1/team_invites", w.postInvites)
	w.rest(f, "GET", "/rest/v1/sessions", w.getSessions)
	w.rest(f, "POST", "/rest/v1/rpc/accept_team_invite", func(rw http.ResponseWriter, r *http.Request, me *tmUser) { w.inviteRPC(rw, r, me, "accept") })
	w.rest(f, "POST", "/rest/v1/rpc/decline_team_invite", func(rw http.ResponseWriter, r *http.Request, me *tmUser) { w.inviteRPC(rw, r, me, "decline") })
	w.rest(f, "POST", "/rest/v1/rpc/revoke_team_invite", func(rw http.ResponseWriter, r *http.Request, me *tmUser) { w.inviteRPC(rw, r, me, "revoke") })
	w.rest(f, "POST", "/rest/v1/rpc/search_invitable_part_time_profiles", w.searchInvitable)
}

// ---- select / filter helpers ----

var tmColumns = map[string][]string{
	"profiles":     {"id", "email", "first_name", "last_name", "location", "account_type", "created_at"},
	"teams":        {"id", "name", "owner_id", "available_locations", "created_at"},
	"team_members": {"team_id", "user_id", "role", "created_at"},
	"team_invites": {"id", "team_id", "invitee_id", "status", "created_at"},
	"sessions": {"id", "team_id", "created_by", "session_day", "session_season", "session_year", "start_date", "end_date",
		"location", "source_locations", "session_start_time24", "session_end_time24", "instructors", "updated_at"},
}

func tmHasColumn(table, col string) bool {
	for _, c := range tmColumns[table] {
		if c == col {
			return true
		}
	}
	return false
}

func tmIsUUIDColumn(col string) bool {
	return col == "id" || strings.HasSuffix(col, "_id") || col == "user_id" || col == "created_by"
}

type tmSelItem struct {
	name   string
	sub    []string
	hasSub bool
}

func tmParseSelect(s string) ([]tmSelItem, bool) {
	var parts []string
	depth, start := 0, 0
	for i, c := range s {
		switch c {
		case '(':
			depth++
		case ')':
			depth--
			if depth < 0 {
				return nil, false
			}
		case ',':
			if depth == 0 {
				parts = append(parts, s[start:i])
				start = i + 1
			}
		}
	}
	if depth != 0 {
		return nil, false
	}
	parts = append(parts, s[start:])
	var items []tmSelItem
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			return nil, false
		}
		if i := strings.Index(p, "("); i >= 0 {
			if !strings.HasSuffix(p, ")") {
				return nil, false
			}
			inner := strings.Split(p[i+1:len(p)-1], ",")
			for j := range inner {
				inner[j] = strings.TrimSpace(inner[j])
				if inner[j] == "" {
					return nil, false
				}
			}
			items = append(items, tmSelItem{name: strings.TrimSpace(p[:i]), sub: inner, hasSub: true})
			continue
		}
		items = append(items, tmSelItem{name: p})
	}
	return items, true
}

// project applies a PostgREST select list to one row. ok is false after it has
// written an error response.
func (w *tmWorld) project(rw http.ResponseWriter, table string, row map[string]any, selectParam string, me *tmUser) (map[string]any, bool) {
	if selectParam == "" {
		selectParam = "*"
	}
	items, ok := tmParseSelect(selectParam)
	if !ok {
		tmPgError(rw, 400, "PGRST100", `"failed to parse select parameter (`+selectParam+`)"`)
		return nil, false
	}
	out := map[string]any{}
	for _, it := range items {
		switch {
		case it.hasSub:
			related, relTable, ok := w.embed(table, it.name, row)
			if !ok {
				tmPgError(rw, 400, "PGRST200", fmt.Sprintf("Could not find a relationship between '%s' and '%s' in the schema cache", table, it.name))
				return nil, false
			}
			if related == nil || !w.relatedVisible(relTable, related, me) {
				out[it.name] = nil
				break
			}
			sub, ok := w.project(rw, relTable, related, strings.Join(it.sub, ","), me)
			if !ok {
				return nil, false
			}
			out[it.name] = sub
		case it.name == "*":
			for _, c := range tmColumns[table] {
				out[c] = row[c]
			}
		case tmHasColumn(table, it.name):
			out[it.name] = row[it.name]
		default:
			tmPgError(rw, 400, "42703", fmt.Sprintf("column %s.%s does not exist", table, it.name))
			return nil, false
		}
	}
	return out, true
}

func (w *tmWorld) embed(table, name string, row map[string]any) (map[string]any, string, bool) {
	switch {
	case name == "teams" && (table == "team_members" || table == "team_invites" || table == "sessions"):
		id, _ := row["team_id"].(string)
		return w.team(id), "teams", true
	case name == "profiles" && table == "team_members":
		id, _ := row["user_id"].(string)
		return w.profile(id), "profiles", true
	case name == "profiles" && table == "team_invites":
		id, _ := row["invitee_id"].(string)
		return w.profile(id), "profiles", true
	}
	return nil, "", false
}

func (w *tmWorld) relatedVisible(table string, row map[string]any, me *tmUser) bool {
	id, _ := row["id"].(string)
	switch table {
	case "teams":
		return w.teamVisible(row, me.ID)
	case "profiles":
		return w.canReadProfile(id, me.ID)
	}
	return true
}

// filter applies the eq. and in. filters of the query. ok is false after it
// has written an error response.
func (w *tmWorld) filter(rw http.ResponseWriter, table string, rows []map[string]any, r *http.Request) ([]map[string]any, bool) {
	query := r.URL.Query()
	keys := make([]string, 0, len(query))
	for k := range query {
		if k != "select" && k != "order" && k != "limit" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	for _, key := range keys {
		if !tmHasColumn(table, key) {
			tmPgError(rw, 400, "42703", fmt.Sprintf("column %s.%s does not exist", table, key))
			return nil, false
		}
		raw := query.Get(key)
		var allowed []string
		switch {
		case strings.HasPrefix(raw, "eq."):
			allowed = []string{strings.TrimPrefix(raw, "eq.")}
		case strings.HasPrefix(raw, "in.(") && strings.HasSuffix(raw, ")"):
			allowed = strings.Split(raw[len("in."):][1:len(raw)-len("in.")-1], ",")
		default:
			tmPgError(rw, 400, "PGRST100", `"failed to parse filter (`+raw+`)"`)
			return nil, false
		}
		if tmIsUUIDColumn(key) {
			for _, v := range allowed {
				if !tmUUID.MatchString(v) {
					tmPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %q", v))
					return nil, false
				}
			}
		}
		var kept []map[string]any
		for _, row := range rows {
			value := fmt.Sprint(row[key])
			for _, a := range allowed {
				if value == a {
					kept = append(kept, row)
					break
				}
			}
		}
		rows = kept
	}
	if order := query.Get("order"); order == "created_at.asc" {
		sorted := append([]map[string]any(nil), rows...)
		sort.SliceStable(sorted, func(i, j int) bool { return fmt.Sprint(sorted[i]["created_at"]) < fmt.Sprint(sorted[j]["created_at"]) })
		rows = sorted
	}
	if limit := query.Get("limit"); limit != "" {
		if n, err := strconv.Atoi(limit); err == nil && n < len(rows) {
			rows = rows[:n]
		}
	}
	return rows, true
}

func (w *tmWorld) respondRows(rw http.ResponseWriter, table string, rows []map[string]any, r *http.Request, me *tmUser) {
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		p, ok := w.project(rw, table, row, r.URL.Query().Get("select"), me)
		if !ok {
			return
		}
		out = append(out, p)
	}
	tmJSON(rw, 200, out)
}

func tmReadBody(r *http.Request) (map[string]any, bool) {
	raw, _ := io.ReadAll(r.Body)
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil || body == nil {
		return nil, false
	}
	return body, true
}

// tmShrink keeps goldens small: a string longer than 4096 bytes is stored as
// its length, which also shows the upstream received every byte.
func tmShrink(v any) any {
	if s, ok := v.(string); ok && len(s) > 4096 {
		return fmt.Sprintf("received-%d-bytes", len(s))
	}
	return v
}

func (w *tmWorld) newID(prefix int) string {
	w.nextID++
	return fmt.Sprintf("00000000-0000-4000-8000-%012d", prefix+w.nextID)
}

// ---- tables ----

func (w *tmWorld) getProfiles(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	if w.hideProfiles {
		tmJSON(rw, 200, []any{})
		return
	}
	var visible []map[string]any
	for _, p := range w.profiles {
		if id, _ := p["id"].(string); w.canReadProfile(id, me.ID) {
			visible = append(visible, p)
		}
	}
	rows, ok := w.filter(rw, "profiles", visible, r)
	if ok {
		w.respondRows(rw, "profiles", rows, r, me)
	}
}

func (w *tmWorld) postProfiles(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	body, ok := tmReadBody(r)
	if !ok {
		tmPgError(rw, 400, "PGRST102", "Empty or invalid json")
		return
	}
	for col := range body {
		if !tmHasColumn("profiles", col) {
			tmPgError(rw, 400, "PGRST204", fmt.Sprintf("Could not find the '%s' column of 'profiles' in the schema cache", col))
			return
		}
	}
	if id, _ := body["id"].(string); id != me.ID {
		tmPgError(rw, 403, "42501", `new row violates row-level security policy for table "profiles"`)
		return
	}
	existing := w.profile(me.ID)
	if email, _ := body["email"].(string); email != "" {
		for _, p := range w.profiles {
			if p["email"] == email && p["id"] != me.ID {
				tmPgError(rw, 409, "23505", `duplicate key value violates unique constraint "profiles_email_key"`)
				return
			}
		}
	}
	merge := strings.Contains(r.Header.Get("Prefer"), "resolution=merge-duplicates")
	if existing != nil && !merge {
		tmPgError(rw, 409, "23505", `duplicate key value violates unique constraint "profiles_pkey"`)
		return
	}
	if existing == nil {
		existing = map[string]any{"id": me.ID, "email": body["email"], "first_name": nil, "last_name": nil, "location": nil,
			"account_type": "part_time", "created_at": "2026-04-01T00:00:00+00:00"}
		w.profiles = append(w.profiles, existing)
	}
	for col, v := range body {
		if col != "id" {
			existing[col] = tmShrink(v)
		}
	}
	if strings.Contains(r.Header.Get("Prefer"), "return=representation") {
		row, _ := w.project(rw, "profiles", existing, "*", me)
		tmJSON(rw, 201, []any{row})
		return
	}
	rw.WriteHeader(201)
}

func (w *tmWorld) getTeams(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	var visible []map[string]any
	for _, t := range w.teams {
		if w.teamVisible(t, me.ID) {
			visible = append(visible, t)
		}
	}
	rows, ok := w.filter(rw, "teams", visible, r)
	if ok {
		w.respondRows(rw, "teams", rows, r, me)
	}
}

func (w *tmWorld) postTeams(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	body, ok := tmReadBody(r)
	if !ok {
		tmPgError(rw, 400, "PGRST102", "Empty or invalid json")
		return
	}
	for col := range body {
		if !tmHasColumn("teams", col) {
			tmPgError(rw, 400, "PGRST204", fmt.Sprintf("Could not find the '%s' column of 'teams' in the schema cache", col))
			return
		}
	}
	profile := w.profile(me.ID)
	if body["owner_id"] != me.ID || profile == nil || profile["account_type"] != "full_time" {
		tmPgError(rw, 403, "42501", `new row violates row-level security policy for table "teams"`)
		return
	}
	if body["name"] == nil {
		tmPgError(rw, 400, "23502", `null value in column "name" of relation "teams" violates not-null constraint`)
		return
	}
	if id, present := body["id"]; present {
		if w.team(fmt.Sprint(id)) != nil {
			tmPgError(rw, 409, "23505", `duplicate key value violates unique constraint "teams_pkey"`)
			return
		}
	}
	row := map[string]any{"id": w.newID(5000), "name": nil, "owner_id": me.ID, "available_locations": []any{}, "created_at": "2026-04-02T00:00:00+00:00"}
	for col, v := range body {
		row[col] = tmShrink(v)
	}
	w.teams = append(w.teams, row)
	out, _ := w.project(rw, "teams", row, "*", me)
	tmJSON(rw, 201, []any{out})
}

func (w *tmWorld) patchTeams(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	body, ok := tmReadBody(r)
	if !ok {
		tmPgError(rw, 400, "PGRST102", "Empty or invalid json")
		return
	}
	for col := range body {
		if !tmHasColumn("teams", col) {
			tmPgError(rw, 400, "PGRST204", fmt.Sprintf("Could not find the '%s' column of 'teams' in the schema cache", col))
			return
		}
	}
	var owned []map[string]any
	for _, t := range w.teams {
		if t["owner_id"] == me.ID {
			owned = append(owned, t)
		}
	}
	rows, ok := w.filter(rw, "teams", owned, r)
	if !ok {
		return
	}
	if owner, present := body["owner_id"]; present && owner != me.ID && len(rows) > 0 {
		tmPgError(rw, 403, "42501", `new row violates row-level security policy for table "teams"`)
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		for col, v := range body {
			row[col] = tmShrink(v)
		}
		p, _ := w.project(rw, "teams", row, "*", me)
		out = append(out, p)
	}
	tmJSON(rw, 200, out)
}

func (w *tmWorld) getMembers(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	var visible []map[string]any
	for _, m := range w.members {
		team, _ := m["team_id"].(string)
		if m["user_id"] == me.ID || w.isOwner(team, me.ID) || w.isMember(team, me.ID) {
			visible = append(visible, m)
		}
	}
	rows, ok := w.filter(rw, "team_members", visible, r)
	if ok {
		w.respondRows(rw, "team_members", rows, r, me)
	}
}

func (w *tmWorld) deleteMembers(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	rows, ok := w.filter(rw, "team_members", w.members, r)
	if !ok {
		return
	}
	drop := map[string]bool{}
	for _, m := range rows {
		if team, _ := m["team_id"].(string); w.isOwner(team, me.ID) {
			drop[fmt.Sprint(m["team_id"])+"/"+fmt.Sprint(m["user_id"])] = true
		}
	}
	var kept []map[string]any
	for _, m := range w.members {
		if !drop[fmt.Sprint(m["team_id"])+"/"+fmt.Sprint(m["user_id"])] {
			kept = append(kept, m)
		}
	}
	w.members = kept
	rw.WriteHeader(204)
}

func (w *tmWorld) getInvites(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	var visible []map[string]any
	for _, i := range w.invites {
		team, _ := i["team_id"].(string)
		if i["invitee_id"] == me.ID || w.isOwner(team, me.ID) {
			visible = append(visible, i)
		}
	}
	rows, ok := w.filter(rw, "team_invites", visible, r)
	if ok {
		w.respondRows(rw, "team_invites", rows, r, me)
	}
}

func (w *tmWorld) postInvites(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	body, ok := tmReadBody(r)
	if !ok {
		tmPgError(rw, 400, "PGRST102", "Empty or invalid json")
		return
	}
	team, _ := body["team_id"].(string)
	invitee, _ := body["invitee_id"].(string)
	for _, v := range []string{team, invitee} {
		if !tmUUID.MatchString(v) {
			tmPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %q", v))
			return
		}
	}
	if !w.isOwner(team, me.ID) || body["status"] != "pending" {
		tmPgError(rw, 403, "42501", `new row violates row-level security policy for table "team_invites"`)
		return
	}
	if w.profile(invitee) == nil {
		tmPgError(rw, 409, "23503", `insert or update on table "team_invites" violates foreign key constraint "team_invites_invitee_id_fkey"`)
		return
	}
	for _, i := range w.invites {
		if i["team_id"] == team && i["invitee_id"] == invitee {
			tmPgError(rw, 409, "23505", `duplicate key value violates unique constraint "team_invites_team_id_invitee_id_key"`)
			return
		}
	}
	row := map[string]any{"id": w.newID(6000), "team_id": team, "invitee_id": invitee, "status": "pending", "created_at": "2026-04-03T00:00:00+00:00"}
	w.invites = append(w.invites, row)
	tmJSON(rw, 201, []any{row})
}

func (w *tmWorld) getSessions(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	var visible []map[string]any
	for _, s := range w.sessions {
		if w.sessionReadable(s, me.ID) {
			visible = append(visible, s)
		}
	}
	rows, ok := w.filter(rw, "sessions", visible, r)
	if ok {
		w.respondRows(rw, "sessions", rows, r, me)
	}
}

// ---- RPCs (backend/supabase_invite_rpc.sql) ----

func (w *tmWorld) inviteRPC(rw http.ResponseWriter, r *http.Request, me *tmUser, action string) {
	body, _ := tmReadBody(r)
	id, _ := body["invite_id"].(string)
	if !tmUUID.MatchString(id) {
		tmPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %q", id))
		return
	}
	var invite map[string]any
	for _, i := range w.invites {
		if i["id"] == id && i["status"] == "pending" {
			invite = i
		}
	}
	if invite == nil {
		tmPgError(rw, 400, "P0001", "Invite not found or not pending")
		return
	}
	team, _ := invite["team_id"].(string)
	switch action {
	case "accept", "decline":
		if invite["invitee_id"] != me.ID {
			tmPgError(rw, 400, "P0001", "Not authorized to "+action+" this invite")
			return
		}
		if action == "accept" {
			if !w.isMember(team, me.ID) {
				w.members = append(w.members, map[string]any{"team_id": team, "user_id": me.ID, "role": "member", "created_at": "2026-04-04T00:00:00+00:00"})
			}
			invite["status"] = "accepted"
		} else {
			invite["status"] = "declined"
		}
	case "revoke":
		if !w.isOwner(team, me.ID) {
			tmPgError(rw, 400, "P0001", "Not authorized to revoke this invite")
			return
		}
		invite["status"] = "revoked"
	}
	rw.WriteHeader(204)
}

func (w *tmWorld) searchInvitable(rw http.ResponseWriter, r *http.Request, me *tmUser) {
	body, _ := tmReadBody(r)
	team, _ := body["p_team_id"].(string)
	if !tmUUID.MatchString(team) {
		tmPgError(rw, 400, "22P02", fmt.Sprintf("invalid input syntax for type uuid: %q", team))
		return
	}
	query := strings.ToLower(strings.TrimSpace(fmt.Sprint(body["p_query"])))
	if body["p_query"] == nil {
		query = ""
	}
	limit := 25
	if n, ok := body["p_limit"].(float64); ok {
		limit = int(n)
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 50 {
		limit = 50
	}
	var found []map[string]any
	if w.isOwner(team, me.ID) {
		for _, p := range w.profiles {
			id, _ := p["id"].(string)
			if p["account_type"] != "part_time" || w.isMember(team, id) || w.isInvitee(team, id) {
				continue
			}
			haystack := strings.ToLower(fmt.Sprint(p["first_name"], "|", p["last_name"], "|", p["email"]))
			if query != "" && !strings.Contains(haystack, query) {
				continue
			}
			found = append(found, map[string]any{"id": p["id"], "first_name": p["first_name"], "last_name": p["last_name"], "email": p["email"]})
		}
	}
	sort.SliceStable(found, func(i, j int) bool {
		a := fmt.Sprint(found[i]["first_name"], found[i]["last_name"], found[i]["email"])
		b := fmt.Sprint(found[j]["first_name"], found[j]["last_name"], found[j]["email"])
		return a < b
	})
	if len(found) > limit {
		found = found[:limit]
	}
	if found == nil {
		found = []map[string]any{}
	}
	tmJSON(rw, 200, found)
}

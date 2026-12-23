package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

const (
	plannerPath     = "/api/planner-shares"
	plannerOwner    = "00000000-0000-4000-8000-000000000061"
	plannerEditor   = "00000000-0000-4000-8000-000000000062"
	plannerOutsider = "00000000-0000-4000-8000-000000000063"
	plannerBody     = `{"displayName":"Host","allowedAccountIds":["` + plannerEditor + `"],"dataset":{
		"classes":[{"classKey":"K1","participantIds":["swimmer-a1"]}],
		"participants":[{"id":"swimmer-a1","name":"Synthetic Swimmer","classKey":"K1"}]}}`
)

// The two browsers use the same target, each with its own signed session.
// Changing the editor's designation must affect the very next room operation.
type plannerClients struct {
	host, editor *guardedClient
	revokeEditor atomic.Bool
}

func plannerBrowsers(t *testing.T, tg targetSpec) *plannerClients {
	t.Helper()
	p := new(plannerClients)
	fake := NewFake(t)
	fake.On("POST", "/rest/v1/rpc/my_capabilities", func(w http.ResponseWriter, r *http.Request) {
		id, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "+guardedToken(""))
		if !ok || (id != plannerOwner && id != plannerEditor && id != plannerOutsider) {
			t.Error("planner capability check missing its account bearer")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		designations := `[{"programId":"00000000-0000-4000-8000-000000000064"}]`
		if id == plannerEditor && p.revokeEditor.Load() {
			designations = "[]"
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"accountId":%q,"emailConfirmed":true,"roles":[{"role":"instructor","scopes":[]}],"designations":%s}`, id, designations)
	})
	p.host = newGuardedClient(t, tg, fake, plannerOwner)
	p.editor = p.host.signInAs(t, plannerEditor)
	return p
}

type plannerView struct {
	Code, ParticipantID, HostParticipantID, Error string
	Version                                       int
	OK, Unchanged                                 bool
	Participants                                  []struct{ IsHost bool }
	LocationOverrides                             map[string]string
	Dataset                                       *struct {
		Classes []struct {
			PlanningStatus, PlannedMoveTime, BarcodeCancelledAt string
			LaneIndex                                           int
		}
		CallRecords map[string]struct{ Notes string }
	}
}

func plannerResponse(t *testing.T, reply probeResult, status int) plannerView {
	t.Helper()
	if reply.Status != status {
		t.Fatalf("%s returned %d, want %d", reply.Pair, reply.Status, status)
	}
	var view plannerView
	if status < 400 || status == 409 {
		if err := json.Unmarshal([]byte(reply.Body), &view); err != nil {
			t.Fatalf("%s returned invalid JSON: %v", reply.Pair, err)
		}
	} else if strings.Contains(reply.Body, "Synthetic Swimmer") {
		t.Fatalf("%s exposed roster data on rejection", reply.Pair)
	}
	return view
}

func (p *plannerClients) create(t *testing.T) (path, host string) {
	t.Helper()
	room := plannerResponse(t, p.host.json(t, "POST", plannerPath, plannerBody), 201)
	if len(room.Code) != 6 || room.ParticipantID == "" || room.HostParticipantID != room.ParticipantID || room.Version != 1 {
		t.Fatal("invalid planner creation response")
	}
	return plannerPath + "/" + room.Code, room.ParticipantID
}

func (p *plannerClients) join(t *testing.T, path, host string) string {
	t.Helper()
	result := p.editor.json(t, "POST", path+"/join", `{"displayName":"Editor"}`)
	joined := plannerResponse(t, result, 200)
	if joined.ParticipantID == "" || joined.Version != 1 || strings.Contains(result.Body, host) {
		t.Fatal("join should grant a distinct participant ID and preserve the room version")
	}
	return joined.ParticipantID
}

// Release all prepared requests together, even when go test uses -parallel=1.
// Use the signed-in clients directly because provider calls can interleave.
func plannerRace(t *testing.T, path string, n int, request func(int) (*guardedClient, string)) []probeResult {
	t.Helper()
	replies := make([]probeResult, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range replies {
		c, body := request(i)
		req, err := http.NewRequest("POST", c.target.BaseURL()+path, strings.NewReader(body))
		if err != nil {
			t.Errorf("prepare planner request: %v", err)
			continue
		}
		req.Header.Set("Origin", contractOrigin)
		req.Header.Set("Content-Type", "application/json")
		wg.Go(func() {
			<-start
			resp, err := c.client.Do(req)
			if err != nil {
				t.Error(err)
				return
			}
			defer resp.Body.Close()
			data, err := io.ReadAll(resp.Body)
			if err != nil {
				t.Error(err)
				return
			}
			replies[i] = probeResult{Pair: "POST " + path, Status: resp.StatusCode, Body: string(data)}
		})
	}
	close(start)
	wg.Wait()
	return replies
}

type plannerEdit struct {
	route, fields string
	values        [2]string
	read          func(plannerView) string
}

func (e plannerEdit) body(id string, version, writer int) string {
	return fmt.Sprintf(`{"participantId":%q,"version":%d,%s}`, id, version, fmt.Sprintf(e.fields, e.values[writer]))
}

var plannerEdits = []plannerEdit{
	{"class-status", `"classKey":"K1","status":"%s"`, [2]string{"active", "cancelled"},
		func(v plannerView) string { return v.Dataset.Classes[0].PlanningStatus }},
	{"class-lanes", `"classLaneIndexes":{"K1":%s}`, [2]string{"2", "3"},
		func(v plannerView) string { return strconv.Itoa(v.Dataset.Classes[0].LaneIndex) }},
	{"class-metadata", `"classKey":"K1","barcodeCancelledAt":"%s"`, [2]string{"2026-09-12T10:00:00Z", "2026-09-12T11:00:00Z"},
		func(v plannerView) string { return v.Dataset.Classes[0].BarcodeCancelledAt }},
	{"class-move", `"classKey":"K1","plannedMoveType":"new_time","plannedMoveTime":"%s"`, [2]string{"9:00 AM", "10:00 AM"},
		func(v plannerView) string { return v.Dataset.Classes[0].PlannedMoveTime }},
	{"details", `"locationOverrides":{"Cedar":"%s"}`, [2]string{"North Pool", "South Pool"},
		func(v plannerView) string { return v.LocationOverrides["Cedar"] }},
	{"call-record", `"participantRecordId":"swimmer-a1","update":{"notes":"%s"}`, [2]string{"Called", "Left message"},
		func(v plannerView) string { return v.Dataset.CallRecords["swimmer-a1"].Notes }},
	{"save-state", `"classStatuses":{"K1":"%s"}`, [2]string{"saved A", "saved B"},
		func(v plannerView) string { return v.Dataset.Classes[0].PlanningStatus }},
}

func (e plannerEdit) check(t *testing.T, v plannerView, version, writer int) {
	t.Helper()
	if v.Version != version || v.Dataset == nil || len(v.Dataset.Classes) != 1 || e.read(v) != e.values[writer] {
		t.Fatalf("%s should contain writer %d's change at version %d", e.route, writer, version)
	}
}

func TestPlannerConcurrentWritersOnSameClass(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := plannerBrowsers(t, tg)
		path, host := p.create(t)
		clients := []*guardedClient{p.host, p.editor}
		ids := []string{host, p.join(t, path, host)}
		version := 1
		var committed plannerView
		for _, edit := range plannerEdits {
			route := path + "/" + edit.route
			results := plannerRace(t, route, 2, func(i int) (*guardedClient, string) {
				return clients[i], edit.body(ids[i], version, i)
			})
			winner := 0
			if results[1].Status == 200 {
				winner = 1
			}
			loser := 1 - winner
			version++
			edit.check(t, plannerResponse(t, results[winner], 200), version, winner)
			conflict := plannerResponse(t, results[loser], 409)
			if conflict.Error != "conflict" || conflict.Version != version || conflict.Dataset != nil {
				t.Fatalf("%s should report the committed version %d without a dataset", edit.route, version)
			}

			// The second writer must see the winning edit before submitting a
			// new edit against that version. Both commits advance exactly once.
			fresh := clients[loser].json(t, "GET", path+"?participantId="+ids[loser], "")
			edit.check(t, plannerResponse(t, fresh, 200), version, winner)
			revised := clients[loser].json(t, "POST", route, edit.body(ids[loser], version, loser))
			committed = plannerResponse(t, revised, 200)
			edit.check(t, committed, version+1, loser)
			version++
		}
		final := plannerResponse(t, p.host.json(t, "GET", path+"?participantId="+host, ""), 200)
		if final.Version != 1+2*len(plannerEdits) {
			t.Fatalf("final version %d includes missing or duplicate writes", final.Version)
		}
		if !reflect.DeepEqual(final.Dataset, committed.Dataset) || !reflect.DeepEqual(final.LocationOverrides, committed.LocationOverrides) {
			t.Fatal("the final room differs from the last acknowledged save")
		}
	})
}

func TestPlannerConcurrentJoinLeaveAndClose(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := plannerBrowsers(t, tg)
		path, host := p.create(t)
		const tabs = 8
		joins := plannerRace(t, path+"/join", tabs, func(i int) (*guardedClient, string) {
			return p.editor, fmt.Sprintf(`{"displayName":"Editor %d"}`, i)
		})
		participants := make([]string, tabs)
		seen := map[string]bool{host: true}
		for i, result := range joins {
			joined := plannerResponse(t, result, 200)
			id := joined.ParticipantID
			if id == "" || seen[id] || strings.Contains(result.Body, host) {
				t.Fatal("join reused or exposed a private participant ID")
			}
			seen[id] = true
			participants[i] = id
		}
		poll := func(count int) {
			t.Helper()
			r := p.host.json(t, "GET", path+"?participantId="+host+"&sinceVersion=1", "")
			view := plannerResponse(t, r, 200)
			if !view.Unchanged || view.Dataset != nil || view.Version != 1 || view.HostParticipantID != host ||
				len(view.Participants) != count || !view.Participants[0].IsHost {
				t.Fatalf("expected an unchanged dataset and %d participants including the host", count)
			}
			for _, id := range participants {
				if strings.Contains(r.Body, id) {
					t.Fatal("poll exposed another participant's private ID")
				}
			}
		}
		poll(tabs + 1)
		for _, route := range []string{"heartbeat", "leave"} {
			results := plannerRace(t, path+"/"+route, tabs, func(i int) (*guardedClient, string) {
				return p.editor, fmt.Sprintf(`{"participantId":%q}`, participants[i])
			})
			for _, result := range results {
				if !plannerResponse(t, result, 200).OK {
					t.Fatalf("%s was not acknowledged", route)
				}
			}
		}
		poll(1)
		plannerResponse(t, p.editor.json(t, "GET", path+"?participantId="+participants[0], ""), 403)
		plannerResponse(t, p.host.json(t, "POST", path+"/close", fmt.Sprintf(`{"participantId":%q}`, host)), 200)
		plannerResponse(t, p.host.json(t, "GET", path+"?participantId="+host, ""), 404)
	})
}

func TestPlannerRejectsPaddedParticipantIDsWithoutMutation(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := plannerBrowsers(t, tg)
		path, host := p.create(t)
		padded := " " + host + " "
		for _, edit := range plannerEdits {
			plannerResponse(t, p.host.json(t, "POST", path+"/"+edit.route, edit.body(padded, 1, 0)), 400)
		}
		for _, route := range []string{"heartbeat", "leave", "close"} {
			plannerResponse(t, p.host.json(t, "POST", path+"/"+route, fmt.Sprintf(`{"participantId":%q}`, padded)), 400)
		}
		plannerResponse(t, p.host.json(t, "GET", path+"?participantId=%20"+host+"%20", ""), 400)
		view := plannerResponse(t, p.host.json(t, "GET", path+"?participantId="+host, ""), 200)
		if view.Version != 1 || len(view.Participants) != 1 || view.HostParticipantID != host {
			t.Fatal("malformed participant IDs changed the room")
		}
	})
}

func TestPlannerChecksAccountAndCurrentAuthority(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := plannerBrowsers(t, tg)
		path, host := p.create(t)
		outsider := p.host.signInAs(t, plannerOutsider)
		plannerResponse(t, outsider.json(t, "POST", path+"/join", "{}"), 403)
		id := p.join(t, path, host)
		plannerResponse(t, p.editor.json(t, "GET", path+"?participantId="+host, ""), 403)
		plannerResponse(t, p.editor.json(t, "POST", path+"/class-status", plannerEdits[0].body(host, 1, 0)), 403)
		plannerResponse(t, p.editor.json(t, "POST", path+"/close", fmt.Sprintf(`{"participantId":%q}`, id)), 403)

		// A plain instructor can still use a clean room. Adding a call
		// record restricts the whole snapshot, including unchanged polls.
		p.revokeEditor.Store(true)
		plannerResponse(t, p.editor.json(t, "GET", path+"?participantId="+id, ""), 200)
		call := func(participant string) string {
			return fmt.Sprintf(`{"participantId":%q,"version":1,"participantRecordId":"swimmer-a1","update":{"notes":"Called"}}`, participant)
		}
		plannerResponse(t, p.editor.json(t, "POST", path+"/call-record", call(id)), 403)
		updated := plannerResponse(t, p.host.json(t, "POST", path+"/call-record", call(host)), 200)
		if updated.Version != 2 {
			t.Fatalf("authorized call recorded at version %d, want 2", updated.Version)
		}
		for _, suffix := range []string{"", "&sinceVersion=2"} {
			plannerResponse(t, p.editor.json(t, "GET", path+"?participantId="+id+suffix, ""), 403)
		}
		plannerResponse(t, p.editor.json(t, "POST", path+"/class-status", plannerEdits[0].body(id, 2, 0)), 403)
		plannerResponse(t, p.editor.json(t, "POST", path+"/join", "{}"), 403)
	})
}

func TestPlannerAccountLimits(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := plannerBrowsers(t, tg)
		rooms := plannerRace(t, plannerPath, 8, func(int) (*guardedClient, string) {
			return p.host, plannerBody
		})
		open := make(map[string]string)
		for _, result := range rooms {
			if result.Status == 429 {
				continue
			}
			created := plannerResponse(t, result, 201)
			if created.ParticipantID == "" || created.Code == "" || open[created.Code] != "" {
				t.Fatal("create failed to allocate a distinct room")
			}
			open[created.Code] = created.ParticipantID
		}
		if len(open) != 5 {
			t.Fatalf("created %d rooms under contention, want 5", len(open))
		}
		plannerResponse(t, p.host.json(t, "POST", plannerPath, plannerBody), 429)
		plannerResponse(t, p.editor.json(t, "POST", plannerPath, plannerBody), 201)
		for code, id := range open {
			plannerResponse(t, p.host.json(t, "POST", plannerPath+"/"+code+"/close", fmt.Sprintf(`{"participantId":%q}`, id)), 200)
			break
		}
		p.create(t)

		// Zero is outside the room code alphabet, so this miss is deterministic.
		const missing = plannerPath + "/000000/join"
		for range 20 {
			plannerResponse(t, p.editor.json(t, "POST", missing, "{}"), 404)
		}
		limited := p.editor.json(t, "POST", missing, "{}")
		plannerResponse(t, limited, 429)
		if retry, err := strconv.Atoi(limited.Headers.Get("Retry-After")); err != nil || retry < 1 {
			t.Fatal("missing retry interval after the join limit")
		}
		plannerResponse(t, p.host.json(t, "POST", missing, "{}"), 404)
	})
}

func TestPlannerRequestSizeLimits(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := plannerBrowsers(t, tg)
		// Trailing JSON whitespace changes only the request size. A rejection
		// one byte above each cap must leave the same version available.
		atLimit := func(path, body string, size, status int) plannerView {
			t.Helper()
			body += strings.Repeat(" ", size-len(body))
			plannerResponse(t, p.host.json(t, "POST", path, body+" "), 400)
			return plannerResponse(t, p.host.json(t, "POST", path, body), status)
		}
		classes := make([]string, 3000)
		for i := range classes {
			classes[i] = fmt.Sprintf(`{"classKey":"K%d","serviceName":"Synthetic Class %d"}`, i+1, i+1)
		}
		create := `{"dataset":{"classes":[` + strings.Join(classes, ",") + `]}}`
		room := atLimit(plannerPath, create, 512<<10, 201)
		if room.Dataset == nil || len(room.Dataset.Classes) != len(classes) {
			t.Fatal("created snapshot lost classes")
		}
		path := plannerPath + "/" + room.Code
		status := fmt.Sprintf(`{"participantId":%q,"version":1,"classKey":"K1","status":"active"}`, room.ParticipantID)
		atLimit(path+"/class-status", status, 32<<10, 200)
		save := fmt.Sprintf(`{"participantId":%q,"version":2,"classStatuses":{"K1":"cancelled"}}`, room.ParticipantID)
		atLimit(path+"/save-state", save, 256<<10, 200)
		final := plannerResponse(t, p.host.json(t, "GET", path+"?participantId="+room.ParticipantID, ""), 200)
		if final.Version != 3 || final.Dataset == nil || len(final.Dataset.Classes) != len(classes) || final.Dataset.Classes[0].PlanningStatus != "cancelled" {
			t.Fatal("unexpected planner snapshot after boundary writes")
		}
	})
}

package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"testing"
)

// These tests need real concurrency, many requests or a failed connection, which
// a single golden request cannot show. They use the real random source and read
// codes and ids from responses at run time; nothing generated is stored.

type plClient struct {
	t    *testing.T
	c    *http.Client
	base string
}

func newPlClient(t *testing.T, tg targetSpec) *plClient {
	t.Helper()
	fake := NewFake(t)
	target := tg.Factory(t, fake)
	return &plClient{t: t, c: newClient(nil), base: target.BaseURL()}
}

func (p *plClient) do(method, path, body string) (int, []byte, error) {
	req, err := http.NewRequest(method, p.base+path, strings.NewReader(body))
	if err != nil {
		p.t.Fatal(err)
	}
	req.Header.Set("Origin", plOrigin)
	resp, err := p.c.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, raw, nil
}

type plSession struct {
	ParticipantID string `json:"participantId"`
	Session       struct {
		Code    string `json:"code"`
		Version int    `json:"version"`
		Dataset struct {
			Classes     []map[string]any          `json:"classes"`
			CallRecords map[string]map[string]any `json:"callRecords"`
		} `json:"dataset"`
	} `json:"session"`
}

func (p *plClient) must(method, path, body string, want int) plSession {
	p.t.Helper()
	status, raw, err := p.do(method, path, body)
	if err != nil {
		p.t.Fatalf("%s %s: %v", method, path, err)
	}
	if status != want {
		p.t.Fatalf("%s %s: status %d, want %d (%s)", method, path, status, want, raw)
	}
	var out plSession
	if status == 200 {
		if err := json.Unmarshal(raw, &out); err != nil {
			p.t.Fatalf("%s %s: %v", method, path, err)
		}
	}
	return out
}

// room creates a share and joins one more participant.
func (p *plClient) room() (code, host, guest string, version int) {
	p.t.Helper()
	created := p.must("POST", "/api/planner-shares", plCreateBody, 200)
	code, host = created.Session.Code, created.ParticipantID
	joined := p.must("POST", "/api/planner-shares/"+code+"/join", `{"displayName":"Guest Two"}`, 200)
	return code, host, joined.ParticipantID, joined.Session.Version
}

// Two participants hammer the same class through every mutation route. There is
// no version check or conflict response: every write succeeds, the version goes
// up by exactly one per write (so all returned versions are distinct and dense)
// and the last write to be applied wins. Run under -race.
func TestPlannerConcurrentWritersOnSameClass(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := newPlClient(t, tg)
		code, host, guest, v0 := p.room()
		const perWriter = 20
		type write struct{ route, body string }
		writes := func(id, tag string, i int) []write {
			return []write{
				{"class-status", fmt.Sprintf(`{"participantId":%q,"classKey":"K1","status":"%s-%d"}`, id, tag, i)},
				{"class-lanes", fmt.Sprintf(`{"participantId":%q,"classLaneIndexes":{"K1":%d}}`, id, i)},
				{"class-metadata", fmt.Sprintf(`{"participantId":%q,"classKey":"K1","barcodeCancelledAt":"%s-%d"}`, id, tag, i)},
				{"class-move", fmt.Sprintf(`{"participantId":%q,"classKey":"K1","plannedMoveType":"new_time","plannedMoveTime":"%s-%d"}`, id, tag, i)},
				{"call-record", fmt.Sprintf(`{"participantId":%q,"participantRecordId":"REC-1","update":{"notes":"%s-%d"}}`, id, tag, i)},
				{"save-state", fmt.Sprintf(`{"participantId":%q,"classStatuses":{"K1":"%s-save-%d"}}`, id, tag, i)},
			}
		}
		var mu sync.Mutex
		var versions []int
		var wg sync.WaitGroup
		for _, who := range []struct{ id, tag string }{{host, "host"}, {guest, "guest"}} {
			who := who
			wg.Add(1)
			go func() {
				defer wg.Done()
				last := 0
				for i := 0; i < perWriter; i++ {
					for _, w := range writes(who.id, who.tag, i) {
						status, raw, err := p.do("POST", "/api/planner-shares/"+code+"/"+w.route, w.body)
						if err != nil || status != 200 {
							t.Errorf("%s: status %d err %v body %s", w.route, status, err, raw)
							return
						}
						var out plSession
						if err := json.Unmarshal(raw, &out); err != nil {
							t.Error(err)
							return
						}
						if out.Session.Version <= last {
							t.Errorf("%s: version %d did not increase past %d for the same writer", who.tag, out.Session.Version, last)
						}
						last = out.Session.Version
						mu.Lock()
						versions = append(versions, last)
						mu.Unlock()
					}
				}
			}()
		}
		wg.Wait()
		total := 2 * perWriter * 6
		if len(versions) != total {
			t.Fatalf("got %d successful writes, want %d", len(versions), total)
		}
		sort.Ints(versions)
		for i, v := range versions {
			if v != v0+1+i {
				t.Fatalf("versions are not dense and distinct: position %d is %d, want %d", i, v, v0+1+i)
			}
		}
		final := p.must("GET", "/api/planner-shares/"+code+"?participantId="+host, "", 200)
		if final.Session.Version != v0+total {
			t.Fatalf("final version %d, want %d", final.Session.Version, v0+total)
		}
		// Last writer wins, whichever it was: the stored values are one writer's last values.
		k1 := final.Session.Dataset.Classes[0]
		status, _ := k1["planningStatus"].(string)
		if !strings.HasSuffix(status, fmt.Sprintf("save-%d", perWriter-1)) {
			t.Errorf("planningStatus %q is not a final save-state write", status)
		}
	})
}

// A concurrent create/join/leave/close storm must leave no deadlock and a
// consistent room: the host id always names a listed participant.
func TestPlannerConcurrentJoinLeaveAndClose(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := newPlClient(t, tg)
		created := p.must("POST", "/api/planner-shares", plCreateBody, 200)
		code, host := created.Session.Code, created.ParticipantID
		var wg sync.WaitGroup
		for i := 0; i < 8; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				joined := p.must("POST", "/api/planner-shares/"+code+"/join", `{"displayName":"Guest"}`, 200)
				id := joined.ParticipantID
				p.must("POST", "/api/planner-shares/"+code+"/heartbeat", `{"participantId":"`+id+`"}`, 200)
				p.must("POST", "/api/planner-shares/"+code+"/leave", `{"participantId":"`+id+`"}`, 204)
			}()
		}
		wg.Wait()
		room := p.must("GET", "/api/planner-shares/"+code+"?participantId="+host, "", 200)
		if got := len(room.Session.Dataset.Classes); got != 3 {
			t.Fatalf("classes %d", got)
		}
		p.must("POST", "/api/planner-shares/"+code+"/close", `{"participantId":"`+host+`"}`, 204)
		p.must("GET", "/api/planner-shares/"+code+"?participantId="+host, "", 404)
	})
}

// A participant id with surrounding spaces passes the lookup (which trims) and
// then indexes the participant map with the raw text. The handler panics, the
// server drops the connection (the client sees an error, not a status), and the
// room stays usable because the lock is released by defer.
func TestPlannerPaddedParticipantIDDropsConnection(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := newPlClient(t, tg)
		code, host, _, _ := p.room()
		padded := " " + host + " "
		cases := []struct{ route, body string }{
			{"heartbeat", `{"participantId":"` + padded + `"}`},
			{"class-status", `{"participantId":"` + padded + `","classKey":"K1","status":"x"}`},
			{"class-lanes", `{"participantId":"` + padded + `","classLaneIndexes":{"K1":1}}`},
			{"class-move", `{"participantId":"` + padded + `","classKey":"K1"}`},
			{"class-metadata", `{"participantId":"` + padded + `","classKey":"K1"}`},
			{"call-record", `{"participantId":"` + padded + `","participantRecordId":"REC-1","update":{}}`},
			{"save-state", `{"participantId":"` + padded + `"}`},
		}
		version := 1 // joining does not change the version
		for _, tc := range cases {
			status, _, err := p.do("POST", "/api/planner-shares/"+code+"/"+tc.route, tc.body)
			if err == nil {
				if globalFrozen.nonfatal(t, "TestPlannerPaddedParticipantIDDropsConnection", tg.Name, "%s: got status %d, want a dropped connection (handler panics)", tc.route, status) {
					continue // the checks below describe the defective flow
				}
			}
			// The write is applied before the handler panics: the version moves.
			room := p.must("GET", "/api/planner-shares/"+code+"?participantId="+host, "", 200)
			want := version + 1
			if tc.route == "heartbeat" {
				want = version // the panic comes before anything is written
			}
			if room.Session.Version != want {
				t.Errorf("%s: version %d, want %d", tc.route, room.Session.Version, want)
			}
			version = room.Session.Version
		}
		status, _, err := p.do("GET", "/api/planner-shares/"+code+"?participantId="+strings.ReplaceAll(padded, " ", "%20"), "")
		if err == nil {
			globalFrozen.nonfatal(t, "TestPlannerPaddedParticipantIDDropsConnection", tg.Name, "GET: got status %d, want a dropped connection", status)
		}
	})
}

// There is no rate limit, no creation limit per caller and no limit on guessing
// codes: everything below is answered normally.
func TestPlannerNoRateLimitsOrCreationLimits(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := newPlClient(t, tg)
		for i := 0; i < 60; i++ {
			p.must("POST", "/api/planner-shares", `{"dataset":{"classes":[{"classKey":"K1"}]}}`, 200)
		}
		for i := 0; i < 300; i++ {
			code := fmt.Sprintf("NOSU%02d", i%100)
			p.must("POST", "/api/planner-shares/"+code+"/join", `{}`, 404)
			p.must("GET", "/api/planner-shares/"+code+"?participantId=x", "", 404)
		}
	})
}

// Large payloads are accepted and echoed: the snapshot is not capped on create
// and every later response repeats the whole dataset.
func TestPlannerLargeSnapshotIsAcceptedAndEchoed(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		p := newPlClient(t, tg)
		var classes, participants []string
		for i := 0; i < 3000; i++ {
			classes = append(classes, fmt.Sprintf(`{"classKey":"C%04d","serviceName":"Synthetic Class %04d","participantIds":["P%04d"]}`, i, i, i))
			participants = append(participants, fmt.Sprintf(`{"id":"P%04d","classKey":"C%04d","name":"Test Swimmer %04d","phone":"555-0100","email":"s%04d@example.test"}`, i, i, i, i))
		}
		body := `{"dataset":{"sourceFileName":"` + strings.Repeat("x", 1<<20) + `","classes":[` + strings.Join(classes, ",") + `],"participants":[` + strings.Join(participants, ",") + `]}}`
		status, raw, err := p.do("POST", "/api/planner-shares", body)
		if err != nil || status != 200 {
			t.Fatalf("status %d err %v", status, err)
		}
		if len(body) < 1<<20 || len(raw) < 1<<20 {
			t.Fatalf("request %d bytes, response %d bytes: expected both above 1 MiB", len(body), len(raw))
		}
		var created plSession
		if err := json.Unmarshal(raw, &created); err != nil {
			t.Fatal(err)
		}
		if got := len(created.Session.Dataset.Classes); got != 3000 {
			t.Fatalf("echoed %d classes, want 3000", got)
		}
		again := p.must("GET", "/api/planner-shares/"+created.Session.Code+"?participantId="+created.ParticipantID, "", 200)
		if len(again.Session.Dataset.Classes) != 3000 {
			t.Fatal("read back lost classes")
		}
	})
}

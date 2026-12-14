package contract

import (
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// Upstream fakes and helpers specific to the results family: PostgREST RPCs
// of supabase_results_sync.sql / supabase_results_outcomes.sql plus the
// instructor tables read by the device lesson plans route. Every identifier in
// the results files starts with "res" so merged families never collide.

const (
	resSession  = "20000000-0000-4000-8000-0000000000a1"
	resClass    = "30000000-0000-4000-8000-0000000000c1"
	resConflict = "40000000-0000-4000-8000-0000000000d1"
	resGrant    = "50000000-0000-4000-8000-0000000000e1"
	resDataset  = "decksupervisor:80000000-0000-4000-8000-000000000001"
	// resSecretText is what a refused upstream call carries. Handlers must
	// never repeat database exception text (it may hold rejected PII).
	resSecretText = "DO-NOT-RETURN-DB-TEXT"
)

// resRPC answers POST /rest/v1/rpc/<name> with a fixed JSON response.
func resRPC(name string, status int, body string) func(*Fake) {
	return func(f *Fake) { f.JSON("POST", "/rest/v1/rpc/"+name, status, body) }
}

// resRPCDrop answers the RPC by closing the connection without a response.
func resRPCDrop(name string) func(*Fake) {
	return func(f *Fake) { f.On("POST", "/rest/v1/rpc/"+name, resDrop) }
}

func resDrop(w http.ResponseWriter, _ *http.Request) {
	if hj, ok := w.(http.Hijacker); ok {
		if conn, _, err := hj.Hijack(); err == nil {
			conn.Close()
		}
	}
}

// resUp runs several upstream setups in order.
func resUp(parts ...func(*Fake)) func(*Fake) {
	return func(f *Fake) {
		for _, p := range parts {
			p(f)
		}
	}
}

// resUser is a signed-in caller whose provider check passes, then the parts.
func resUser(parts ...func(*Fake)) func(*Fake) {
	return resUp(append([]func(*Fake){providerUserOK}, parts...)...)
}

// resRefused is a PostgREST refusal body that carries database text.
const resRefused = `{"code":"42501","details":null,"hint":null,"message":"` + resSecretText + `"}`

// resNewToken is a refreshed provider session (internal refresh test).
func resTokenOK(access, refresh string) func(*Fake) {
	return func(f *Fake) {
		f.JSON("POST", "/auth/v1/token", 200, tokenBody(access, refresh, farFutureExp+1, 3600))
	}
}

// resSnapshot is a realistic synthetic snapshot as the database returns it:
// no names, only opaque identifiers.
const resSnapshot = `{"schemaVersion":1,"records":[{"operationId":"op-0001","sessionId":"` + resSession + `","datasetId":"` + resDataset + `","classId":"` + resClass + `","enrollmentId":"enrollment-a","recordId":"attendance:enrollment-a:2026-10-05","kind":"attendance","action":"upsert","baseRevision":0,"lessonDate":"2026-10-05","curriculumVersion":"v1","payload":{"status":"present"},"revision":1,"deleted":false,"success":false,"updatedAt":"2026-10-05T14:00:00Z"}],"conflicts":[{"id":"` + resConflict + `","operation":{"operationId":"op-0002","recordId":"attendance:enrollment-a:2026-10-05"},"current":{"revision":1},"resolved":false}],"history":[{"recordId":"attendance:enrollment-a:2026-10-05","revision":1,"record":{"status":"present"}}]}`

const resEmptySnapshot = `{"schemaVersion":1,"records":[],"conflicts":[],"history":[]}`

// resRegistry is a realistic result_registry document (opaque IDs and hashes).
const resRegistry = `{"schemaVersion":1,"sessionId":"` + resSession + `","datasetId":"` + resDataset + `","courses":[{"sourceId":"course-a","classId":"` + resClass + `","instructorId":"instructor-a","lessonDates":["2026-10-05","2026-10-12"],"swimmers":[{"sourceId":"swimmer-a","enrollmentId":"enrollment-a","matchKey":"0000000000000000000000000000000000000000000000000000000000000001","active":true}]},{"sourceId":"course-b","classId":"30000000-0000-4000-8000-0000000000c2","instructorId":"instructor-b","lessonDates":["2026-10-05"],"swimmers":[{"sourceId":"swimmer-b","enrollmentId":"enrollment-b","matchKey":"0000000000000000000000000000000000000000000000000000000000000002","active":true}]}]}`

const resRoster = `[{"id":"instructor-a","name":"Alex Example"},{"id":"instructor-b","name":"Sam Example"}]`

// resBindingUpstream models the three caller-credentialed RPCs a bound device
// share makes for EACH package (plus one provider check each).
func resBindingUpstream() func(*Fake) {
	return resUp(
		resRPC("result_admin", 200, `{"classes":[]}`),
		resRPC("result_registry", 200, resRegistry),
		resRPC("session_instructor_roster", 200, resRoster),
	)
}

// resMint answers the service-credentialed grant mint.
func resMint(expires string) func(*Fake) {
	return resRPC("result_mint", 200, `{"id":"grant-0001","expiresAt":"`+expires+`"}`)
}

// resApplyReplay models result_apply idempotency: the first time an operation
// id is seen it is accepted at revision 1, a replay answers already_accepted.
func resApplyReplay() func(*Fake) {
	var mu sync.Mutex
	seen := map[string]bool{}
	return func(f *Fake) {
		f.On("POST", "/rest/v1/rpc/result_apply", func(w http.ResponseWriter, r *http.Request) {
			op, _ := jsonBody(r)["op"].(map[string]any)
			id, _ := op["operationId"].(string)
			mu.Lock()
			replay := seen[id]
			seen[id] = true
			mu.Unlock()
			status := "accepted"
			if replay {
				status = "already_accepted"
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"operationId":"` + id + `","status":"` + status + `","revision":1}`))
		})
	}
}

// resApplyByID answers result_apply per operation id from a table of
// "status|body" (status "drop" closes the connection); unknown ids are accepted.
func resApplyByID(table map[string]string) func(*Fake) {
	return func(f *Fake) {
		f.On("POST", "/rest/v1/rpc/result_apply", func(w http.ResponseWriter, r *http.Request) {
			op, _ := jsonBody(r)["op"].(map[string]any)
			id, _ := op["operationId"].(string)
			w.Header().Set("Content-Type", "application/json")
			entry, ok := table[id]
			if !ok {
				_, _ = w.Write([]byte(`{"operationId":"` + id + `","status":"accepted","revision":1}`))
				return
			}
			code, body, _ := strings.Cut(entry, "|")
			if code == "drop" {
				resDrop(w, r)
				return
			}
			status, _ := strconv.Atoi(code)
			w.WriteHeader(status)
			_, _ = w.Write([]byte(body))
		})
	}
}

// resEcho answers 200 with exactly the JSON body it received, so a golden
// freezes every argument VALUE the handler sent (session, class, token, ids,
// flags), which UpstreamFields (names only) cannot. Values here are synthetic.
func resEcho(name string) func(*Fake) {
	return func(f *Fake) {
		f.On("POST", "/rest/v1/rpc/"+name, func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(raw)
		})
	}
}

// resRawRPC answers an RPC with a status and an exact (possibly invalid) body.
func resRawRPC(name string, status int, contentType, body string) func(*Fake) {
	return func(f *Fake) {
		f.On("POST", "/rest/v1/rpc/"+name, func(w http.ResponseWriter, _ *http.Request) {
			if contentType != "" {
				w.Header().Set("Content-Type", contentType)
			}
			w.WriteHeader(status)
			_, _ = w.Write([]byte(body))
		})
	}
}

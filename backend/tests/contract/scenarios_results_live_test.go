package contract

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// Stateful device share cases (see resCase). They create real rooms in the
// process-global share service and close them again, so nothing leaks between
// cases or between -count=N runs.

func TestResultsLive(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		for _, c := range resLiveCases() {
			c := c
			t.Run(c.Name, func(t *testing.T) { runResultsCase(t, tg.Factory, c) })
		}
	})
}

const (
	resCapID   = `"id":"([0-9a-f]{48})"`
	resCapHost = `"hostToken":"([0-9a-f]{64})"`
	resCreated = `{"id":"{{GEN:id}}","hostToken":"{{GEN:host}}","codes":[%s],"expiresAt":"{{GEN:expires}}"}`
)

func resCodeRow(instructor string) string {
	return `{"instructor":"` + instructor + `","code":"{{GEN:code}}"}`
}

func resLiveVars() map[string]string { return resVars() }

// resLiveCases are the cases that stay stateful: they need many requests
// (limits, rate limits, 64 MiB bodies) or compare values across requests. The
// device share lifecycle, forged keys, create variants and mint failures are
// ordinary golden scenarios now (scenarios_results_share_test.go).
func resLiveCases() []resCase {
	return []resCase{
		resLiveBoundTokensIndependent(),
		resLiveRateLimit(),
		resLiveRoomLimit(),
		resLiveSizes(),
		resLiveTotalBytes(),
		resLiveRequestCap(),
	}
}

var resCreateAuthOnly = []UpstreamOp{{Method: "GET", Path: "/auth/v1/user", APIKey: "anon", Bearer: "user"}}

func resLiveUnbound() resCase {
	alex, sam := resPackage("Alex Example"), resPackage("Sam Example", `{"sourceId":"course-b","name":"Synthetic Course B","swimmers":[]}`)
	create := resBrowser("POST", "/api/device-shares", resCreateBody("", alex, sam))
	pkgBody := func(instructor, course string) string {
		return `{"package":{"courses":[` + course + `],"datasetId":"` + resDataset + `","instructor":"` + instructor + `","kind":"rec-tablet-classes","schemaVersion":1}}`
	}
	courseA := `{"sourceId":"course-a","name":"Synthetic Course A","swimmers":[{"sourceId":"swimmer-a","name":"Swimmer Example One"}]}`
	courseB := `{"sourceId":"course-b","name":"Synthetic Course B","swimmers":[]}`
	redeem := func(code string) Request { return resGuest("POST", "/api/device-shares/redeem", `{"code":"`+code+`"}`) }
	host := func(path, token string) Request {
		return resGuest("POST", "/api/device-shares/{{VAR:ID}}/"+path, `{"hostToken":"`+token+`"}`)
	}
	return resCase{
		Name: "res_live_unbound_lifecycle", Vars: resLiveVars(), Fields: true, Upstream: providerUserOK, Rules: resRules(),
		Steps: []resStep{
			{Name: "create", Req: create, Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")+","+resCodeRow("Sam Example")), resCreateAuthOnly...),
				Capture: map[string]string{"ID": resCapID, "HOST": resCapHost, "ALEX": `"instructor":"Alex Example","code":"(\d{6})"`, "SAM": `"instructor":"Sam Example","code":"(\d{6})"`}},
			{Name: "redeem_alex", Req: redeem("{{VAR:ALEX}}"), Want: resJSON(200, pkgBody("Alex Example", courseA))},
			{Name: "redeem_sam", Req: redeem("{{VAR:SAM}}"), Want: resJSON(200, pkgBody("Sam Example", courseB))},
			{Name: "redeem_alex_again_not_consumed", Req: redeem("{{VAR:ALEX}}"), Want: resJSON(200, pkgBody("Alex Example", courseA))},
			{Name: "redeem_code_with_surrounding_spaces", Req: redeem(" {{VAR:ALEX}} "), Want: resJSON(200, pkgBody("Alex Example", courseA))},
			{Name: "heartbeat_wrong_token", Req: host("heartbeat", strings.Repeat("0", 64)), Want: resText(403, "host token is invalid")},
			{Name: "heartbeat_empty_token", Req: host("heartbeat", ""), Want: resText(403, "host token is invalid")},
			{Name: "close_wrong_token", Req: host("close", strings.Repeat("0", 64)), Want: resText(403, "host token is invalid")},
			{Name: "heartbeat", Req: host("heartbeat", "{{VAR:HOST}}"), Want: resJSON(200, `{"expiresAt":"{{GEN:expires}}"}`)},
			{Name: "close", Req: host("close", "{{VAR:HOST}}"), Want: resWant{Status: 204, Headers: resHeadersBare}},
			{Name: "heartbeat_after_close", Req: host("heartbeat", "{{VAR:HOST}}"), Want: resText(404, "shared device session not found")},
			{Name: "close_again", Req: host("close", "{{VAR:HOST}}"), Want: resText(404, "shared device session not found")},
			{Name: "redeem_after_close", Req: redeem("{{VAR:ALEX}}"), Want: resText(404, "shared device session not found")},
		},
	}
}

// resBoundUpstream is the caller-credentialed binding plus the service mint.
func resBoundUpstream(mint func(*Fake)) func(*Fake) {
	return resUser(resBindingUpstream(), mint)
}

// resBindOps are the upstream calls one package binding makes.
func resBindOps() []UpstreamOp {
	return []UpstreamOp{
		resUserOp(),
		resRPCOp("result_admin", "user", "anon", "p_action,p_session"),
		resRPCOp("result_registry", "user", "anon", "p_session"),
		resRPCOp("session_instructor_roster", "user", "anon", "p_session"),
	}
}

func resBoundCreate() Request {
	alex := resPackage("Alex Example")
	sam := resPackage("Sam Example", `{"sourceId":"course-b","name":"Synthetic Course B","swimmers":[{"sourceId":"swimmer-b","name":"Swimmer Example Two"}]}`)
	return resBrowser("POST", "/api/device-shares", resCreateBody(resSession, alex, sam))
}

func resLiveBound() resCase {
	create := resBoundCreate()
	ops := append([]UpstreamOp{resUserOp()}, resBindOps()...)
	ops = append(ops, resBindOps()...)
	redeem := func(code string) Request { return resGuest("POST", "/api/device-shares/redeem", `{"code":"`+code+`"}`) }
	mintOp := resRPCOp("result_mint", "none", "service", "p_body,p_creator,p_session")
	syncA := `{"courses":[{"classId":"` + resClass + `","sourceId":"course-a","swimmers":[{"enrollmentId":"enrollment-a","sourceId":"swimmer-a"}]}],"datasetId":"` + resDataset + `","expiresAt":"2026-12-20T00:00:00Z","instructorId":"instructor-a","readToken":"{{GEN:token}}","schemaVersion":1,"sessionId":"` + resSession + `","uploadToken":"{{GEN:token}}"}`
	pkgA := `{"courses":[{"sourceId":"course-a","name":"Synthetic Course A","swimmers":[{"sourceId":"swimmer-a","name":"Swimmer Example One"}]}],"datasetId":"` + resDataset + `","instructor":"Alex Example","kind":"rec-tablet-classes","schemaVersion":1,"sync":{"schemaVersion":1,"sessionId":"` + resSession + `","datasetId":"` + resDataset + `","instructorId":"instructor-a","courses":[{"sourceId":"course-a","classId":"` + resClass + `","swimmers":[{"sourceId":"swimmer-a","enrollmentId":"enrollment-a"}]}]}}`
	body := `{"package":` + pkgA + `,"sync":` + syncA + `}`
	tokens := `"uploadToken":"([0-9a-f]{64})"`
	readTokens := `"readToken":"([0-9a-f]{64})"`
	host := func(path string) Request {
		return resGuest("POST", "/api/device-shares/{{VAR:ID}}/"+path, `{"hostToken":"{{VAR:HOST}}"}`)
	}
	return resCase{
		Name: "res_live_bound_lifecycle", Vars: resLiveVars(), Fields: true, Rules: resRules(),
		Upstream: resBoundUpstream(resMint("2026-12-20T00:00:00Z")),
		Steps: []resStep{
			{Name: "create_bound", Req: create,
				Want:    resJSON(201, fmt.Sprintf(resCreated, `{"instructorId":"instructor-a","instructor":"Alex Example","code":"{{GEN:code}}"},{"instructorId":"instructor-b","instructor":"Sam Example","code":"{{GEN:code}}"}`), ops...),
				Capture: map[string]string{"ID": resCapID, "HOST": resCapHost, "ALEX": `"instructor":"Alex Example","code":"(\d{6})"`}},
			{Name: "redeem_mints_grant", Req: redeem("{{VAR:ALEX}}"), Want: resJSON(200, body, mintOp),
				Capture: map[string]string{"UP1": tokens, "READ1": readTokens}},
			{Name: "redeem_again_mints_independent_grant", Req: redeem("{{VAR:ALEX}}"), Want: resJSON(200, body, mintOp),
				Capture: map[string]string{"UP2": tokens, "READ2": readTokens},
				Check: func(v map[string]string) error {
					if v["UP1"] == v["UP2"] || v["READ1"] == v["READ2"] || v["UP1"] == v["READ1"] || v["UP2"] == v["READ2"] {
						return fmt.Errorf("redemptions must issue independent upload and read tokens")
					}
					return nil
				}},
			{Name: "close", Req: host("close"), Want: resWant{Status: 204, Headers: resHeadersBare}},
			{Name: "redeem_after_close_mints_nothing", Req: redeem("{{VAR:ALEX}}"), Want: resText(404, "shared device session not found")},
		},
	}
}

// resLiveBoundTokensIndependent keeps the one cross-request check of the bound
// lifecycle: two redemptions of the same code issue different upload and read
// tokens. A golden cannot say "different from the other response".
func resLiveBoundTokensIndependent() resCase {
	c := resLiveBound()
	c.Name = "res_live_bound_redeem_tokens_independent"
	c.Steps = c.Steps[:3]
	return c
}

func resLiveMintFailure(name string, status int) resCase {
	create := resBoundCreate()
	ops := append([]UpstreamOp{resUserOp()}, resBindOps()...)
	ops = append(ops, resBindOps()...)
	mint := resRPC("result_mint", status, `{"message":"`+resSecretText+`"}`)
	if status < 0 {
		mint = resRPCDrop("result_mint")
	}
	return resCase{
		Name: name, Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: resBoundUpstream(mint),
		Steps: []resStep{
			{Name: "create_bound", Req: create,
				Want:    resJSON(201, fmt.Sprintf(resCreated, `{"instructorId":"instructor-a","instructor":"Alex Example","code":"{{GEN:code}}"},{"instructorId":"instructor-b","instructor":"Sam Example","code":"{{GEN:code}}"}`), ops...),
				Capture: map[string]string{"ALEX": `"instructor":"Alex Example","code":"(\d{6})"`}},
			{Name: "redeem_mint_fails", Req: resGuest("POST", "/api/device-shares/redeem", `{"code":"{{VAR:ALEX}}"}`),
				Want: resText(403, "Binding no longer authorized", resRPCOp("result_mint", "none", "service", "p_body,p_creator,p_session"))},
		},
	}
}

func resLiveForgedKeys() resCase {
	forged := `{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"` + resDataset + `","instructor":"Alex Example","courses":[{"sourceId":"course-a"}],"sync":{"instructorId":"forged"},"_sync":{"instructorId":"forged"},"_Sync":{"x":1},"_RESULTPACKAGE":{"x":1},"_creatorid":"forged","_creatorId":"forged","Sync":{"x":1}}`
	return resCase{
		Name: "res_live_forged_reserved_keys_stripped", Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK,
		Steps: []resStep{
			{Name: "create_with_reserved_keys", Req: resBrowser("POST", "/api/device-shares", resCreateBody("", forged)),
				Want:    resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...),
				Capture: map[string]string{"CODE": `"code":"(\d{6})"`}},
			{Name: "redeem_is_import_only", Req: resGuest("POST", "/api/device-shares/redeem", `{"code":"{{VAR:CODE}}"}`),
				Want: resJSON(200, `{"package":{"courses":[{"sourceId":"course-a"}],"datasetId":"`+resDataset+`","instructor":"Alex Example","kind":"rec-tablet-classes","schemaVersion":1}}`)},
		},
	}
}

func resLiveRateLimit() resCase {
	create := resBrowser("POST", "/api/device-shares", resCreateBody("", resPackage("Alex Example")))
	steps := []resStep{}
	for i := 1; i <= 10; i++ {
		steps = append(steps, resStep{Name: fmt.Sprintf("create_%02d", i), Req: create, Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...)})
	}
	steps = append(steps, resStep{Name: "create_11_rate_limited", Req: create, Want: resText(429, "too many code attempts; try again shortly", resCreateAuthOnly...)})
	steps = append(steps, resStep{Name: "create_12_still_limited", Req: create, Want: resText(429, "too many code attempts; try again shortly", resCreateAuthOnly...)})
	steps = append(steps, resStep{Name: "create_from_another_address_allowed", NewIP: true, Req: create, Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...)})
	return resCase{Name: "res_live_create_rate_limit", Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK, Steps: steps}
}

func resLiveRoomLimit() resCase {
	many := make([]string, 0, 64)
	for i := 1; i <= 64; i++ {
		many = append(many, resPackage(fmt.Sprintf("Instructor %02d", i)))
	}
	rows := make([]string, 0, 64)
	for i := 1; i <= 64; i++ {
		rows = append(rows, resCodeRow(fmt.Sprintf("Instructor %02d", i)))
	}
	sortedRows := strings.Join(rows, ",")
	steps := []resStep{{Name: "create_with_64_packages", NewIP: true, Req: resBrowser("POST", "/api/device-shares", resCreateBody("", many...)),
		Want: resJSON(201, fmt.Sprintf(resCreated, sortedRows), resCreateAuthOnly...)}}
	small := resBrowser("POST", "/api/device-shares", resCreateBody("", resPackage("Alex Example")))
	for i := 2; i <= 64; i++ {
		steps = append(steps, resStep{Name: fmt.Sprintf("create_room_%02d", i), NewIP: true, Req: small, Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...)})
	}
	steps = append(steps, resStep{Name: "create_room_65_refused", NewIP: true, Req: small, Want: resText(400, "too many active device shares", resCreateAuthOnly...)})
	return resCase{Name: "res_live_room_limit_64", Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK, Steps: steps}
}

// resBigStepTimeout is the client limit for the two 64 MiB create steps (see
// resStep.Timeout): generous, because it only has to exceed the slowest honest
// run (race detector, loaded machine), not detect a slow server.
const resBigStepTimeout = 3 * time.Minute

const (
	resMiB       = 1024 * 1024
	resPackageMB = 10 * resMiB
)

func resLiveSizes() resCase {
	create := func(n int) Request {
		return resBrowser("POST", "/api/device-shares", resCreateBody("", resPackageOfSize("Alex Example", n)))
	}
	prefix := `{"package":`
	checkLen := func(n int) func([]byte) error {
		want := len(prefix) + n + len("}\n")
		return func(b []byte) error {
			if len(b) != want || !strings.HasPrefix(string(b[:len(prefix)+30]), prefix+`{"courses":[`) {
				return fmt.Errorf("redeem body is %d bytes, want %d (package %d plus wrapper)", len(b), want, n)
			}
			return nil
		}
	}
	redeem := resGuest("POST", "/api/device-shares/redeem", `{"code":"{{VAR:CODE}}"}`)
	return resCase{
		Name: "res_live_package_size_boundary", Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK,
		Steps: []resStep{
			{Name: "package_one_byte_below_10MiB", Req: create(resPackageMB - 1), Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...),
				Capture: map[string]string{"CODE": `"code":"(\d{6})"`}},
			{Name: "redeem_below", Req: redeem, Want: resWant{Status: 200, Headers: resHeadersJSON, BodyCheck: checkLen(resPackageMB - 1)}},
			{Name: "package_exactly_10MiB", Req: create(resPackageMB), Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...),
				Capture: map[string]string{"CODE": `"code":"(\d{6})"`}},
			{Name: "redeem_at_limit_returns_whole_package", Req: redeem, Want: resWant{Status: 200, Headers: resHeadersJSON, BodyCheck: checkLen(resPackageMB)}},
		},
	}
}

func resLiveTotalBytes() resCase {
	build := func(extra int) string {
		pkgs := []string{}
		for i := 1; i <= 6; i++ {
			pkgs = append(pkgs, resPackageOfSize(fmt.Sprintf("Instructor %d", i), resPackageMB))
		}
		last := 64*resMiB - 6*resPackageMB + extra
		pkgs = append(pkgs, resPackageOfSize("Instructor 7", last))
		return resCreateBody("", pkgs...)
	}
	rows := make([]string, 0, 7)
	for i := 1; i <= 7; i++ {
		rows = append(rows, resCodeRow(fmt.Sprintf("Instructor %d", i)))
	}
	return resCase{
		Name: "res_live_session_bytes_boundary", Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK,
		Steps: []resStep{
			{Name: "total_one_byte_over_64MiB", Timeout: resBigStepTimeout, Req: resBrowser("POST", "/api/device-shares", build(1)), Want: resText(400, "active device shares exceed the 64 MB storage limit", resCreateAuthOnly...)},
			{Name: "total_exactly_64MiB", Timeout: resBigStepTimeout, Req: resBrowser("POST", "/api/device-shares", build(0)), Want: resJSON(201, fmt.Sprintf(resCreated, strings.Join(rows, ",")), resCreateAuthOnly...)},
			{Name: "store_full_refuses_even_a_tiny_share", Req: resBrowser("POST", "/api/device-shares", resCreateBody("", resPackage("Alex Example"))), Want: resText(400, "active device shares exceed the 64 MB storage limit", resCreateAuthOnly...)},
		},
	}
}

func resLiveRequestCap() resCase {
	const capBytes = 64*resMiB + resMiB // MaxSessionBytes + 1 MiB
	small := resCreateBody("", resPackage("Alex Example"))
	trailing := small + strings.Repeat(" ", capBytes-len(small))
	overTrailing := small + strings.Repeat(" ", capBytes+1-len(small))
	overLeading := strings.Repeat(" ", capBytes+1-len(small)) + small
	withLen := func(body string, n int) Request {
		r := resBrowser("POST", "/api/device-shares", body)
		r.WantBodyLen = n
		return r
	}
	return resCase{
		Name: "res_live_request_size_boundary", Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK,
		Steps: []resStep{
			{Name: "request_exactly_65MiB", Req: withLen(trailing, capBytes), Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...)},
			{Name: "request_one_byte_over_trailing_whitespace", Req: withLen(overTrailing, capBytes+1), Want: resText(400, "Invalid request body", resCreateAuthOnly...)},
			{Name: "request_one_byte_over_leading_whitespace", Req: withLen(overLeading, capBytes+1), Want: resText(400, "Invalid or oversized request body", resCreateAuthOnly...)},
		},
	}
}

// resLiveCreateVariants holds creates that succeed, so their generated values
// need shapes and their rooms need closing: they cannot be static goldens.
func resLiveCreateVariants(name string) resCase {
	c := resCase{Name: name, Vars: resLiveVars(), Fields: true, Rules: resRules(), Upstream: providerUserOK}
	switch name {
	case "res_live_create_instructor_name_is_trimmed":
		c.Steps = []resStep{{Name: "create", Req: resBrowser("POST", "/api/device-shares", `{"packages":[{"instructor":"  Alex Example ","package":`+resPackage("Alex Example")+`}]}`),
			Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), resCreateAuthOnly...)}}
	case "res_live_create_refresh_only_cookie_sets_no_cookies":
		rotated := syntheticJWT(farFutureExp + 1)
		c.Vars["NEWACCESS"] = rotated
		c.Upstream = resTokenOK(rotated, "refresh-rotated-placeholder")
		req := resBrowser("POST", "/api/device-shares", resCreateBody("", resPackage("Alex Example")))
		req.Header["Cookie"] = "decksupervisor_refresh_token=" + resVars()["REFRESH"]
		c.Steps = []resStep{{Name: "create", Req: req,
			Want: resJSON(201, fmt.Sprintf(resCreated, resCodeRow("Alex Example")), UpstreamOp{Method: "POST", Path: "/auth/v1/token", Query: "grant_type=refresh_token", APIKey: "anon", Bearer: "none", Fields: "refresh_token"})}}
	case "res_live_create_bound_roster_name_is_trimmed":
		c.Upstream = resUser(resRPC("result_admin", 200, `{"classes":[]}`), resRPC("result_registry", 200, resRegistry), resRPC("session_instructor_roster", 200, `[{"id":"instructor-a","name":"  Alex Example  "}]`))
		req := resBrowser("POST", "/api/device-shares", resCreateBody(resSession, resPackage("Alex Example")))
		c.Steps = []resStep{{Name: "create", Req: req,
			Want: resJSON(201, fmt.Sprintf(resCreated, `{"instructorId":"instructor-a","instructor":"Alex Example","code":"{{GEN:code}}"}`), append([]UpstreamOp{resUserOp()}, resBindOps()...)...)}}
	}
	return c
}

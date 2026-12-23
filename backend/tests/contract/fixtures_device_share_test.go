package contract

import (
	"fmt"
	"strings"
)

// Original request bodies for the recorded share scenarios. The current
// server refuses these routes and uses handoff approval for tablet access.
const (
	resPackageMB = 10 << 20
	resCapID     = `"id":"([0-9a-f]{48})"`
	resCapHost   = `"hostToken":"([0-9a-f]{64})"`
	resCreated   = `{"id":"{{GEN:id}}","hostToken":"{{GEN:host}}","codes":[%s],"expiresAt":"{{GEN:expires}}"}`
)

func resCodeRow(instructor string) string {
	return `{"instructor":"` + instructor + `","code":"{{GEN:code}}"}`
}

func resLiveVars() map[string]string { return resVars() }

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
				Capture: map[string]string{"UP2": tokens, "READ2": readTokens}},
			{Name: "close", Req: host("close"), Want: resWant{Status: 204, Headers: resHeadersBare}},
			{Name: "redeem_after_close_mints_nothing", Req: redeem("{{VAR:ALEX}}"), Want: resText(404, "shared device session not found")},
		},
	}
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

package contract

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// ---- request builders ----

// resVars are the run values every browser (cookie) scenario of this family uses.
func resVars() map[string]string {
	v := sessionVars()
	v["DEVTOKEN"] = strings.Repeat("d", 64) // placeholder only; never stored in a golden
	return v
}

// resBrowser is a signed-in browser request (both session cookies).
func resBrowser(method, path, body string) Request {
	h := cookieHeader(resVars())
	if body != "" {
		h["Content-Type"] = "application/json"
	}
	return Request{Method: method, Path: path, Header: h, Body: body}
}

// resDevice is a tablet request carrying a 64 character bearer.
func resDevice(method, path, body string) Request {
	h := map[string]string{"Authorization": "Bearer {{VAR:DEVTOKEN}}"}
	if body != "" {
		h["Content-Type"] = "application/json"
	}
	return Request{Method: method, Path: path, Header: h, Body: body}
}

// resGuest has no credentials at all.
func resGuest(method, path, body string) Request {
	r := Request{Method: method, Path: path, Body: body}
	if body != "" {
		r.Header = map[string]string{"Content-Type": "application/json"}
	}
	return r
}

// resSc builds a scenario that records upstream JSON field names.
func resSc(name string, up func(*Fake), req Request) Scenario {
	if up == nil {
		up = noUpstream
	}
	return Scenario{Name: name, Upstream: up, Request: req, Vars: resVars(), UpstreamFields: true}
}

// resIso is resSc for routes that keep process-global per-client state.
func resIso(name string, up func(*Fake), req Request) Scenario {
	s := resSc(name, up, req)
	s.IsolateClientIP = true
	return s
}

func resEnv(s Scenario, kv ...string) Scenario {
	s.Env = map[string]string{}
	for i := 0; i+1 < len(kv); i += 2 {
		s.Env[kv[i]] = kv[i+1]
	}
	return s
}

func resPath(format string, args ...any) string { return fmt.Sprintf(format, args...) }

// resPadTo returns text whose length is exactly n, built from prefix + filler + suffix.
func resPadTo(n int, prefix, suffix string) string {
	fill := n - len(prefix) - len(suffix)
	if fill < 0 {
		panic("resPadTo: target smaller than fixed parts")
	}
	return prefix + strings.Repeat("a", fill) + suffix
}

// ---- tablet packages ----

// resPackage is a synthetic class package of the "rec-tablet-classes" kind.
func resPackage(instructor string, courses ...string) string {
	if len(courses) == 0 {
		courses = []string{`{"sourceId":"course-a","name":"Synthetic Course A","swimmers":[{"sourceId":"swimmer-a","name":"Swimmer Example One"}]}`}
	}
	return `{"schemaVersion":1,"kind":"rec-tablet-classes","datasetId":"` + resDataset + `","instructor":"` + instructor + `","courses":[` + strings.Join(courses, ",") + `]}`
}

// resPackageOfSize builds an unbound package whose stored (re-marshalled,
// key-sorted) form is exactly n bytes: the length the service limits check.
func resPackageOfSize(instructor string, n int) string {
	base := resPackage(instructor)
	stored := resStoredLen(strings.TrimSuffix(base, "}") + `,"pad":""}`)
	pad := n - stored
	if pad < 0 {
		panic("resPackageOfSize: too small")
	}
	return strings.TrimSuffix(base, "}") + `,"pad":"` + strings.Repeat("a", pad) + `"}`
}

// resStoredLen is the length of the package as bindResultPackage stores it for
// an unbound share: a map re-marshalled with sorted keys.
func resStoredLen(raw string) int {
	var m map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		panic(err)
	}
	out, err := json.Marshal(m)
	if err != nil {
		panic(err)
	}
	return len(out)
}

func resCreateBody(session string, packages ...string) string {
	items := make([]string, 0, len(packages))
	for _, p := range packages {
		var head struct {
			Instructor string `json:"instructor"`
		}
		_ = json.Unmarshal([]byte(p), &head)
		items = append(items, `{"instructor":`+resJSONString(head.Instructor)+`,"package":`+p+`}`)
	}
	sid := ""
	if session != "" {
		sid = `"sessionId":"` + session + `",`
	}
	return `{` + sid + `"packages":[` + strings.Join(items, ",") + `]}`
}

func resJSONString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// A recorded share scenario keeps its original steps and expected statuses.
// The guarded response is checked at the first denied request.
type resWant struct {
	Status   int
	Headers  map[string][]string
	Body     string
	Upstream []UpstreamOp
}

type resStep struct {
	Name string
	Req  Request
	Want resWant
	// Capture maps a run value name to a regexp (one group) over the body.
	Capture map[string]string
}

type resCase struct {
	Name     string
	Vars     map[string]string
	Env      map[string]string
	Fields   bool
	Upstream func(*Fake)
	Rules    map[string]GenRule
	Steps    []resStep
}

var (
	resHeadersJSON = map[string][]string{"Content-Type": {"application/json"}, "Cache-Control": {"no-store, private"}, "Vary": {"Origin"}}
	resHeadersText = map[string][]string{"Content-Type": {"text/plain; charset=utf-8"}, "Vary": {"Origin"}, "X-Content-Type-Options": {"nosniff"}}
	resHeadersBare = map[string][]string{"Vary": {"Origin"}}
)

func resText(status int, text string, ops ...UpstreamOp) resWant {
	return resWant{Status: status, Headers: resHeadersText, Body: text + "\n", Upstream: ops}
}

func resJSON(status int, body string, ops ...UpstreamOp) resWant {
	return resWant{Status: status, Headers: resHeadersJSON, Body: body + "\n", Upstream: ops}
}

func resOp(method, path, bearer, apikey, fields string) UpstreamOp {
	return UpstreamOp{Method: method, Path: path, APIKey: apikey, Bearer: bearer, Fields: fields}
}

// resUserOp is the provider check made for a signed-in caller.
func resUserOp() UpstreamOp { return resOp("GET", "/auth/v1/user", "user", "anon", "") }

func resRPCOp(name, bearer, apikey, fields string) UpstreamOp {
	return resOp("POST", "/rest/v1/rpc/"+name, bearer, apikey, fields)
}

// resRules are the generated shapes the live cases allow.
func resRules() map[string]GenRule {
	return map[string]GenRule{
		"id":      {Pattern: `[0-9a-f]{48}`},
		"host":    {Pattern: `[0-9a-f]{64}`},
		"code":    {Pattern: `[0-9]{6}`},
		"token":   {Pattern: `[0-9a-f]{64}`},
		"expires": {Pattern: `\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z`, Check: resExpiresIn(time.Minute)},
	}
}

// resExpiresIn checks an RFC 3339 instant lies d after the request (idle lifetime).
func resExpiresIn(d time.Duration) func(string, Window) error {
	return func(value string, w Window) error {
		at, err := time.Parse(time.RFC3339Nano, value)
		if err != nil {
			return err
		}
		lo, hi := w.Start.Add(d).Add(-2*time.Second), w.End.Add(d).Add(2*time.Second)
		if at.Before(lo) || at.After(hi) {
			return fmt.Errorf("%s outside [%s, %s]", value, lo.UTC().Format(time.RFC3339Nano), hi.UTC().Format(time.RFC3339Nano))
		}
		return nil
	}
}

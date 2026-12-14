package contract

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"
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

// ---- live (stateful) cases ----
//
// The device share lifecycle needs values the server generates (room id, host
// token, six digit codes) in LATER requests. The shared runner can only carry
// Set-Cookie values between requests, so these cases run through a small
// family-local runner that captures values from response bodies. It uses the
// same fake, the same target and the same Compare as the golden scenarios;
// only the expectation is written as Go values (with {{GEN:...}} shapes)
// instead of a golden file. See the report for the proposed shared change.

type resWant struct {
	Status  int
	Headers map[string][]string
	Body    string
	// BodyCheck replaces the body comparison (huge bodies); it gets the bytes.
	BodyCheck func(body []byte) error
	Upstream  []UpstreamOp
}

type resStep struct {
	Name string
	Req  Request
	// NewIP sends this step from a loopback address no earlier step used.
	NewIP bool
	// Timeout replaces the client's 20 second limit for this step. The limit
	// covers the whole exchange (writing the request, the server's work, reading
	// the response); the 64 MiB create steps need about 15 s under the race
	// detector on an idle machine, so on a loaded one they overran 20 s while
	// the server was still working correctly.
	Timeout time.Duration
	Want    resWant
	// Capture maps a run value name to a regexp (one group) over the body.
	Capture map[string]string
	// Check runs after the captures with every run value in force.
	Check func(vars map[string]string) error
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

var resRoomPattern = regexp.MustCompile(`^\{"id":"([0-9a-f]{48})","hostToken":"([0-9a-f]{64})"`)

// resExpandHost lets a step name a captured room: {{VAR:name}} is substituted by expand().
func runResultsCase(t *testing.T, factory TargetFactory, c resCase) {
	t.Helper()
	n := runCounter.Add(1)
	run := fmt.Sprintf("%06d", n)
	ipFor := func(id uint32) net.IP { return net.IPv4(127, byte(id>>16), byte(id>>8), byte(id)) }
	own := ipFor(n + 1)
	fake := NewFake(t)
	fake.Overrides = c.Env
	fake.RecordFields = c.Fields
	if c.Upstream != nil {
		c.Upstream(fake)
	}
	target := factory(t, fake)
	vars := map[string]string{}
	for k, v := range c.Vars {
		vars[k] = v
	}
	type room struct{ id, host string }
	var rooms []room
	// Close every share this case created, so process-global state (the 64 MB
	// and 64 room limits) never leaks into another case or a -count=N rerun.
	t.Cleanup(func() {
		cl := newClient(nil)
		for _, r := range rooms {
			req, _ := http.NewRequest("POST", target.BaseURL()+"/api/device-shares/"+r.id+"/close", strings.NewReader(`{"hostToken":"`+r.host+`"}`))
			if resp, err := cl.Do(req); err == nil {
				_, _ = io.Copy(io.Discard, resp.Body)
				resp.Body.Close()
			}
		}
	})
	seen := 0
	for i, step := range c.Steps {
		client := newClient(own)
		if step.NewIP {
			client = newClient(ipFor(runCounter.Add(1) + 1))
		}
		if step.Timeout > 0 {
			client.Timeout = step.Timeout
		}
		start := time.Now()
		resp := send(t, client, target.BaseURL(), step.Req, run, vars)
		body, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			t.Fatalf("step %d %s: %v", i+1, step.Name, err)
		}
		window := Window{Start: start, End: time.Now()}
		if took := window.End.Sub(start); took > time.Second {
			t.Logf("step %d %s took %s (%d request bytes, %d response bytes)", i+1, step.Name, took.Round(time.Millisecond), len(step.Req.Body), len(body))
		}
		ops := fake.Ops()
		delta := append([]UpstreamOp(nil), ops[seen:]...)
		seen = len(ops)
		if m := resRoomPattern.FindStringSubmatch(string(body)); m != nil && resp.StatusCode == 201 {
			rooms = append(rooms, room{m[1], m[2]})
		}
		want := Golden{Scenario: c.Name + "/" + step.Name, Status: step.Want.Status, Headers: step.Want.Headers, SetCookies: []string{}, Body: step.Want.Body, BodyEncoding: "text", Upstream: step.Want.Upstream}
		if want.Headers == nil {
			want.Headers = map[string][]string{}
		}
		got := Observed{Status: resp.StatusCode, Header: resp.Header, Body: body, Upstream: delta}
		if step.Want.BodyCheck != nil {
			if err := step.Want.BodyCheck(body); err != nil {
				t.Errorf("step %d %s: body check: %v", i+1, step.Name, err)
			}
			want.Body, got.Body = "<checked>", []byte("<checked>")
		}
		if os.Getenv("RESULTS_LIVE_PRINT") == "1" && step.Want.BodyCheck == nil {
			shown := string(body)
			if len(shown) > 1500 {
				shown = shown[:1500] + "..."
			}
			t.Logf("step %d %s: status %d header %v\n body %q\n ops %v", i+1, step.Name, resp.StatusCode, resp.Header, shown, delta)
		}
		for _, diff := range Compare(want, Ctx{Vars: vars, Rules: c.Rules, Window: window}, got) {
			t.Errorf("step %d %s: %s", i+1, step.Name, diff)
		}
		for name, pattern := range step.Capture {
			m := regexp.MustCompile(pattern).FindStringSubmatch(string(body))
			if m == nil {
				t.Fatalf("step %d %s: nothing to capture as %s with %s in %q", i+1, step.Name, name, pattern, string(body))
			}
			vars[name] = m[1]
		}
		if step.Check != nil {
			if err := step.Check(vars); err != nil {
				t.Errorf("step %d %s: %v", i+1, step.Name, err)
			}
		}
		if t.Failed() && os.Getenv("RESULTS_LIVE_PRINT") != "1" {
			t.Fatalf("stopping after the first failing step (%d %s): later steps depend on it", i+1, step.Name)
		}
	}
}

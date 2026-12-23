package contract

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Request is one HTTP call. Path is sent verbatim, so probes such as
// "//api/health" reach the server unchanged. Path, header values and body may
// hold {{VAR:name}} (a scenario or captured run value) and {{RUN}} (a six-digit
// number unique to this run in this process, for per-run emails).
type Request struct {
	Method string
	Path   string
	Header map[string]string
	Body   string
	// WantBodyLen, when non-zero, fails the scenario unless the expanded body has
	// exactly this many bytes. Size-limit scenarios use it to prove their padding.
	WantBodyLen int
}

// Step is a request that runs before the scenario's compared request. Its
// status is asserted (not frozen in a golden); Capture copies the value of a
// Set-Cookie of that name into a run value usable as {{VAR:name}} later.
type Step struct {
	Request
	WantStatus int
	// Capture maps a run value name to the cookie name whose value to keep.
	Capture map[string]string
	// CaptureBody maps a run value name to a capture from the JSON response
	// body (see capture_test.go). A missing or malformed value fails the scenario.
	CaptureBody map[string]BodyCapture
}

// Scenario is one named case. Its expectation lives in testdata/golden/<Family>/<Name>.json.
// Names are unique across all families. Which manifest pairs a scenario covers is
// declared in testdata/covered/<family>.json, not here.
type Scenario struct {
	Name string
	// Family is set by the registry from the registered family name; scenarios
	// do not set it. The golden is testdata/golden/<Family>/<Name>.json.
	Family string
	// Vars are run values (tokens) that must never appear in a golden: the
	// writer replaces them with {{VAR:name}} and the comparer substitutes them back.
	Vars map[string]string
	// Env overrides process environment for this scenario only, after the
	// standard Supabase variables (for example AUTH_RECOVERY_KEY, or an empty
	// SUPABASE_URL to model missing configuration).
	Env map[string]string
	// Upstream registers the fake Auth/PostgREST responses this scenario expects.
	Upstream func(f *Fake)
	// Before are requests sent first, in order, over the same fake and target.
	// Upstream operations of every step and of Request are recorded together.
	Before  []Step
	Request Request
	// IsolateClientIP sends this scenario's requests from a loopback address
	// unique to the run (127.x.y.z, Linux). Use it when the handler keeps
	// process-global per-IP state such as the recovery rate limiter, so scenarios
	// never share counters; combine with {{RUN}} in per-email keys.
	IsolateClientIP bool
	// UpstreamFields records the JSON field names of every upstream request body
	// (UpstreamOp.Fields). Off by default so goldens written before it still match.
	UpstreamFields bool
	// Gen and Rules form the per-scenario allowlist of generated values.
	Gen   []Gen
	Rules map[string]GenRule
	// CaptureFinal captures run values from the response to Request itself
	// (for example the code and ids a create call generates), validated by
	// shape, so the golden can name them as {{VAR:name}}. A value the response
	// does not hold is simply not captured and the golden then fails on the
	// unsubstituted placeholder; a value of the wrong shape is reported.
	CaptureFinal map[string]BodyCapture
	// Derive computes run values from captured ones (for example a lower-case
	// copy of a code), after every capture.
	Derive map[string]Derive
}

// newClient never follows redirects, keeps no cookies and does not
// decompress, so scenarios see exactly what the server sent.
func newClient(localIP net.IP) *http.Client {
	transport := &http.Transport{ExpectContinueTimeout: time.Second, DisableCompression: true, DisableKeepAlives: true}
	if localIP != nil {
		dialer := &net.Dialer{LocalAddr: &net.TCPAddr{IP: localIP}}
		transport.DialContext = dialer.DialContext
	}
	return &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport:     transport,
		Timeout:       20 * time.Second,
	}
}

var runCounter atomic.Uint32

// expand substitutes {{RUN}} and {{VAR:name}}.
func expand(s, run string, vars map[string]string) string {
	return substituteVars(strings.ReplaceAll(s, "{{RUN}}", run), vars)
}

func send(t *testing.T, c *http.Client, baseURL string, r Request, run string, vars map[string]string) *http.Response {
	t.Helper()
	body := expand(r.Body, run, vars)
	if r.WantBodyLen != 0 && len(body) != r.WantBodyLen {
		t.Fatalf("scenario bug: request body is %d bytes, want %d", len(body), r.WantBodyLen)
	}
	req, err := http.NewRequest(r.Method, baseURL+expand(r.Path, run, vars), strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for name, value := range r.Header {
		req.Header.Set(name, expand(value, run, vars))
	}
	// A guard can reject multipart headers before reading any part. Waiting
	// here lets the test see that response even when the server closes early.
	if len(body) >= 32<<10 || strings.HasPrefix(req.Header.Get("Content-Type"), "multipart/") {
		req.Header.Set("Expect", "100-continue")
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func cookieValue(h http.Header, name string) (string, bool) {
	value, found := "", false
	for _, ck := range (&http.Response{Header: h}).Cookies() {
		if ck.Name == name && ck.Value != "" {
			value, found = ck.Value, true
		}
	}
	return value, found
}

// runScenario starts a fresh fake and target, performs the Before steps and the
// request and returns what was observed for the request, plus the run values
// (scenario Vars, captured cookies, values the fake recorded) in force.
func runScenario(t *testing.T, factory TargetFactory, s Scenario) (Observed, Window, map[string]string) {
	t.Helper()
	return runScenarioSoft(t, factory, s, nil)
}

// softErrors collects failures instead of failing the test, so a test can run a
// scenario against a deliberately wrong target and inspect what was reported.
type softErrors struct{ list []string }

func (e *softErrors) Errorf(format string, args ...any) {
	e.list = append(e.list, fmt.Sprintf(format, args...))
}

// runScenarioSoft is runScenario; with soft set, an unexpected upstream call
// and a failed before step are recorded in soft instead of failing t.
func runScenarioSoft(t *testing.T, factory TargetFactory, s Scenario, soft *softErrors) (Observed, Window, map[string]string) {
	t.Helper()
	n := runCounter.Add(1)
	run := fmt.Sprintf("%06d", n)
	var localIP net.IP
	if s.IsolateClientIP {
		id := n + 1 // never 127.0.0.1
		localIP = net.IPv4(127, byte(id>>16), byte(id>>8), byte(id))
	}
	c := newClient(localIP)

	fake := NewFake(t)
	if soft != nil {
		fake.t = soft
	}
	fake.Overrides = s.Env
	fake.RecordFields = s.UpstreamFields
	// A request with stale cookies ends only that browser session.
	logoutOK(fake)
	if s.Upstream != nil {
		s.Upstream(fake)
	}
	target := factory(t, fake)

	vars := map[string]string{}
	for k, v := range s.Vars {
		vars[k] = v
	}
	for i, step := range s.Before {
		resp := send(t, c, target.BaseURL(), step.Request, run, vars)
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != step.WantStatus && soft != nil {
			soft.Errorf("before step %d (%s %s): status %d, want %d", i+1, step.Method, step.Path, resp.StatusCode, step.WantStatus)
			return Observed{}, Window{}, vars
		}
		if resp.StatusCode != step.WantStatus {
			t.Fatalf("before step %d (%s %s): status %d, want %d", i+1, step.Method, step.Path, resp.StatusCode, step.WantStatus)
		}
		for name, cookie := range step.Capture {
			value, ok := cookieValue(resp.Header, cookie)
			if !ok {
				t.Fatalf("before step %d: no Set-Cookie %q to capture as %s", i+1, cookie, name)
			}
			vars[name] = value
		}
		for _, problem := range applyCaptures(step.CaptureBody, raw, vars, false) {
			t.Fatalf("before step %d (%s %s): %s", i+1, step.Method, step.Path, problem)
		}
		applyDerived(s.Derive, vars)
	}
	window := Window{Start: time.Now()}
	resp := send(t, c, target.BaseURL(), s.Request, run, vars)
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	window.End = time.Now()
	for k, v := range fake.Vars() {
		vars[k] = v
	}
	problems := applyCaptures(s.CaptureFinal, body, vars, true)
	applyDerived(s.Derive, vars)
	return Observed{Status: resp.StatusCode, Header: resp.Header, Body: body, Upstream: fake.Ops(), Problems: problems}, window, vars
}

func TestScenarios(t *testing.T) {
	forEachTarget(t, func(t *testing.T, tg targetSpec) {
		for _, s := range scenarios() {
			s := s
			t.Run(s.Name, func(t *testing.T) {
				for _, diff := range scenarioDiffs(t, tg.Factory, s) {
					t.Error(diff)
				}
			})
		}
	})
}

// scenarioDiffs runs one scenario against a target and returns every difference
// from its golden, without failing t. An empty result means the target matches.
// TestScenarios reports the same differences; this form lets a test prove that
// a deliberately different target is caught.
func scenarioDiffs(t *testing.T, factory TargetFactory, s Scenario) []string {
	t.Helper()
	s, want := currentContract(t, s)
	soft := &softErrors{}
	got, window, vars := runScenarioSoft(t, factory, s, soft)
	if len(soft.list) > 0 && got.Status == 0 {
		return soft.list
	}
	diffs := Compare(want, Ctx{Vars: vars, Rules: s.Rules, Window: window}, got)
	return append(soft.list, diffs...)
}

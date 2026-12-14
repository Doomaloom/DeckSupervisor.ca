package contract

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Request is a scenario's one HTTP call. Path is sent verbatim, so probes such
// as "//api/health" reach the server unchanged.
type Request struct {
	Method string
	Path   string
	Header map[string]string
	Body   string
}

// Scenario is one named case. Its expectation lives in testdata/golden/<Family>/<Name>.json.
// Names are unique across all families. Which manifest pairs a scenario covers is
// declared in testdata/coverage/<family>.json, not here.
type Scenario struct {
	Name string
	// Family is set by the registry from the registered family name; scenarios
	// do not set it. The golden is testdata/golden/<Family>/<Name>.json.
	Family string
	// Vars are run values (tokens) that must never appear in a golden: the
	// writer replaces them with {{VAR:name}} and the comparer substitutes them back.
	Vars map[string]string
	// Upstream registers the fake Auth/PostgREST responses this scenario expects.
	Upstream func(f *Fake)
	Request  Request
	// Gen and Rules form the per-scenario allowlist of generated values.
	Gen   []Gen
	Rules map[string]GenRule
}

// client never follows redirects, keeps no cookies and does not decompress, so
// scenarios see exactly what the server sent.
var client = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport:     &http.Transport{DisableCompression: true, DisableKeepAlives: true},
	Timeout:       20 * time.Second,
}

// runScenario starts a fresh fake and target, performs the request and returns
// what was observed.
func runScenario(t *testing.T, factory TargetFactory, s Scenario) (Observed, Window) {
	t.Helper()
	fake := NewFake(t)
	if s.Upstream != nil {
		s.Upstream(fake)
	}
	target := factory(t, fake)

	req, err := http.NewRequest(s.Request.Method, target.BaseURL()+s.Request.Path, strings.NewReader(s.Request.Body))
	if err != nil {
		t.Fatal(err)
	}
	for name, value := range s.Request.Header {
		req.Header.Set(name, value)
	}
	window := Window{Start: time.Now()}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	window.End = time.Now()
	return Observed{Status: resp.StatusCode, Header: resp.Header, Body: body, Upstream: fake.Ops()}, window
}

func TestScenarios(t *testing.T) {
	for _, factory := range targetFactories() {
		for _, s := range scenarios() {
			s := s
			name := s.Name
			t.Run(name, func(t *testing.T) {
				want, err := loadGolden(s)
				if err != nil {
					t.Fatal(err)
				}
				got, window := runScenario(t, factory, s)
				for _, diff := range Compare(want, Ctx{Vars: s.Vars, Rules: s.Rules, Window: window}, got) {
					t.Errorf("%s", diff)
				}
			})
		}
	}
}

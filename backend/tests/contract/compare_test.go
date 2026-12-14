package contract

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// Observed is everything the comparer looks at for one request.
type Observed struct {
	Status   int
	Header   http.Header
	Body     []byte
	Upstream []UpstreamOp
	// Problems are failures found while observing (for example a captured
	// value of the wrong shape); Compare reports each as a difference.
	Problems []string
}

// Golden is the checked-in expectation for one scenario. Strings may hold
// placeholders:
//
//	{{VAR:name}}  replaced by the scenario's run value (tokens, ids) before comparing
//	{{GEN:name}}  a generated value, checked by the scenario's GenRule of that name
//
// Everything outside placeholders is compared byte for byte.
type Golden struct {
	Scenario string `json:"scenario"`
	Status   int    `json:"status"`
	// Headers holds every response header except Set-Cookie and the ignore set
	// (see ignoredHeaders). A header absent here must be absent in the response.
	Headers      map[string][]string `json:"headers"`
	SetCookies   []string            `json:"setCookies"`
	Body         string              `json:"body"`
	BodyEncoding string              `json:"bodyEncoding"` // "text" or "base64"
	Upstream     []UpstreamOp        `json:"upstream"`
}

// ignoredHeaders is the whole ignore set: every other response header is
// compared (Set-Cookie separately, all values in order). A header the golden
// does not hold must be absent from the response, and a header the golden holds
// must be present with the same values in the same order. A value that is
// inherently variable is handled by a {{GEN:name}} placeholder with a rule in
// the scenario's allowlist, never by ignoring the header.
//
//	Date            wall clock; carries no contract.
//	Content-Length  framing; the body is compared byte for byte, so its length is.
//	Connection,     hop-by-hop connection management (RFC 9110 section 7.6.1),
//	Keep-Alive      owned by the transport, not by the application. The Go client
//	                already drops "Connection: close"; another server may send
//	                keep-alive hints.
//
// Transfer-Encoding never reaches the header map (the Go client consumes it).
var ignoredHeaders = map[string]bool{
	"Date":           true,
	"Content-Length": true,
	"Connection":     true,
	"Keep-Alive":     true,
}

// comparedHeaders returns the response headers that take part in the
// comparison: every name except Set-Cookie and the ignore set, sorted.
func comparedHeaders(h http.Header) []string {
	var names []string
	for name := range h {
		if name != "Set-Cookie" && !ignoredHeaders[name] {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names
}

// GenRule is the allowlist entry for one generated value: Pattern says what
// shape it must have (it is matched in place, so type and length are enforced),
// Check can add a semantic test such as an expiry window.
type GenRule struct {
	Pattern string
	Check   func(value string, w Window) error
}

// Window brackets the request so expiry-style values can be range-checked.
type Window struct{ Start, End time.Time }

// ExpiresBetween accepts an HTTP date (cookie Expires) between min and max
// after the request. One second of slack covers one-second date resolution.
func ExpiresBetween(min, max time.Duration) GenRule {
	return GenRule{
		Pattern: `[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT`,
		Check: func(value string, w Window) error {
			at, err := time.Parse(http.TimeFormat, value)
			if err != nil {
				return err
			}
			lo := w.Start.Add(min).Add(-time.Second)
			hi := w.End.Add(max).Add(time.Second)
			if at.Before(lo) || at.After(hi) {
				return fmt.Errorf("%s outside [%s, %s]", value, lo.UTC().Format(http.TimeFormat), hi.UTC().Format(http.TimeFormat))
			}
			return nil
		},
	}
}

// HexString accepts exactly n lowercase hex characters.
func HexString(n int) GenRule {
	return GenRule{Pattern: fmt.Sprintf(`[0-9a-f]{%d}`, n)}
}

// Ctx carries the per-run values used while comparing.
type Ctx struct {
	Vars   map[string]string
	Rules  map[string]GenRule
	Window Window
}

var genPlaceholder = regexp.MustCompile(`\{\{GEN:(\w+)\}\}`)

func substituteVars(s string, vars map[string]string) string {
	for name, value := range vars {
		s = strings.ReplaceAll(s, "{{VAR:"+name+"}}", value)
	}
	return s
}

// matchTemplate reports differences between a golden string and an actual one.
func matchTemplate(label, want, got string, c Ctx) []string {
	want = substituteVars(want, c.Vars)
	parts := genPlaceholder.Split(want, -1)
	names := genPlaceholder.FindAllStringSubmatch(want, -1)
	var pattern strings.Builder
	pattern.WriteString(`^`)
	for i, literal := range parts {
		pattern.WriteString(regexp.QuoteMeta(literal))
		if i < len(names) {
			rule, ok := c.Rules[names[i][1]]
			if !ok {
				return []string{fmt.Sprintf("%s: golden uses {{GEN:%s}} but the scenario allowlists no such generated field", label, names[i][1])}
			}
			fmt.Fprintf(&pattern, `(?P<g%d>%s)`, i, rule.Pattern)
		}
	}
	pattern.WriteString(`$`)
	re, err := regexp.Compile(`(?s)` + pattern.String())
	if err != nil {
		return []string{fmt.Sprintf("%s: bad generated-field pattern: %v", label, err)}
	}
	match := re.FindStringSubmatch(got)
	if match == nil {
		return []string{fmt.Sprintf("%s: want %s, got %s%s", label, quote(want), quote(got), firstDifference(want, got, len(names) == 0))}
	}
	var diffs []string
	for i := range names {
		value := match[re.SubexpIndex(fmt.Sprintf("g%d", i))]
		if check := c.Rules[names[i][1]].Check; check != nil {
			if err := check(value, c.Window); err != nil {
				diffs = append(diffs, fmt.Sprintf("%s: generated field %q failed its check: %v", label, names[i][1], err))
			}
		}
	}
	return diffs
}

func quote(s string) string {
	if len(s) > 400 {
		return fmt.Sprintf("%q...(%d bytes)", s[:400], len(s))
	}
	return fmt.Sprintf("%q", s)
}

func firstDifference(want, got string, exact bool) string {
	if !exact {
		return ""
	}
	n := 0
	for n < len(want) && n < len(got) && want[n] == got[n] {
		n++
	}
	switch {
	case n == len(want):
		return fmt.Sprintf(" (first difference at byte %d: %d extra byte(s) in response)", n, len(got)-n)
	case n == len(got):
		return fmt.Sprintf(" (first difference at byte %d: response ends early, %d byte(s) missing)", n, len(want)-n)
	}
	return fmt.Sprintf(" (first difference at byte %d: want 0x%02x, got 0x%02x)", n, want[n], got[n])
}

// Compare returns every difference between the golden expectation and the
// observed exchange, each naming the surface that differs. Empty means equal.
func Compare(want Golden, c Ctx, got Observed) []string {
	var diffs []string
	diffs = append(diffs, got.Problems...)
	if want.Status != got.Status {
		diffs = append(diffs, fmt.Sprintf("status: want %d, got %d", want.Status, got.Status))
	}

	names := map[string]bool{}
	for _, name := range comparedHeaders(got.Header) {
		names[name] = true
	}
	for name := range want.Headers {
		names[name] = true
		if ignoredHeaders[name] || name == "Set-Cookie" || name != http.CanonicalHeaderKey(name) {
			diffs = append(diffs, fmt.Sprintf("golden holds header %q which is ignored, handled as a cookie or not in canonical form", name))
		}
	}
	for _, name := range sortedKeys(names) {
		wantValues := want.Headers[name]
		gotValues := got.Header.Values(name)
		if len(wantValues) != len(gotValues) {
			diffs = append(diffs, fmt.Sprintf("header %s: want %d value(s) %q, got %d value(s) %q", name, len(wantValues), wantValues, len(gotValues), gotValues))
			continue
		}
		for i := range wantValues {
			diffs = append(diffs, matchTemplate(fmt.Sprintf("header %s[%d]", name, i), wantValues[i], gotValues[i], c)...)
		}
	}

	gotCookies := got.Header.Values("Set-Cookie")
	if len(want.SetCookies) != len(gotCookies) {
		diffs = append(diffs, fmt.Sprintf("Set-Cookie: want %d value(s) %q, got %d value(s) %q", len(want.SetCookies), want.SetCookies, len(gotCookies), gotCookies))
	} else {
		for i := range want.SetCookies {
			diffs = append(diffs, matchTemplate(fmt.Sprintf("Set-Cookie[%d]", i), want.SetCookies[i], gotCookies[i], c)...)
		}
	}

	wantBody, err := want.bodyText()
	if err != nil {
		diffs = append(diffs, "golden body: "+err.Error())
	} else {
		diffs = append(diffs, matchTemplate("body", wantBody, string(got.Body), c)...)
	}

	wantOps := make([]UpstreamOp, len(want.Upstream))
	for i, op := range want.Upstream {
		op.Query = substituteVars(op.Query, c.Vars)
		wantOps[i] = op
	}
	diffs = append(diffs, CompareUpstream(wantOps, got.Upstream)...)
	return diffs
}

func (g Golden) bodyText() (string, error) {
	if g.BodyEncoding == "base64" {
		raw, err := base64.StdEncoding.DecodeString(g.Body)
		return string(raw), err
	}
	return g.Body, nil
}

// CompareUpstream checks the exact ordered list of upstream operations and
// names each missing or unexpected one.
func CompareUpstream(want, got []UpstreamOp) []string {
	count := func(ops []UpstreamOp) map[UpstreamOp]int {
		m := map[UpstreamOp]int{}
		for _, op := range ops {
			m[op]++
		}
		return m
	}
	wantCount, gotCount := count(want), count(got)
	var diffs []string
	for _, op := range want {
		if gotCount[op] < wantCount[op] {
			diffs = append(diffs, "missing upstream operation: "+op.String())
			gotCount[op]++ // report each missing copy once
		}
	}
	gotCount = count(got)
	for _, op := range got {
		if wantCount[op] < gotCount[op] {
			diffs = append(diffs, "unexpected upstream operation: "+op.String())
			wantCount[op]++
		}
	}
	if len(diffs) == 0 {
		for i := range want {
			if want[i] != got[i] {
				diffs = append(diffs, fmt.Sprintf("upstream order differs at #%d: want %s, got %s", i, want[i], got[i]))
				break
			}
		}
	}
	return diffs
}

// ---- golden files and observation -> golden conversion ----

func goldenPath(s Scenario) string {
	return filepath.Join("testdata", "golden", s.Family, s.Name+".json")
}

func loadGolden(s Scenario) (Golden, error) {
	raw, err := os.ReadFile(goldenPath(s))
	if err != nil {
		return Golden{}, fmt.Errorf("golden %s missing or unreadable (%v); goldens are written only by TestHelperWriteGoldens with CONTRACT_WRITE_GOLDENS=1, then reviewed by hand", s.Name, err)
	}
	var g Golden
	if err := json.Unmarshal(raw, &g); err != nil {
		return Golden{}, err
	}
	return g, nil
}

// Gen marks the part of a response that is generated per run. Find must hold
// exactly one capture group; that group is replaced by {{GEN:Name}}.
type Gen struct {
	Name string
	Find *regexp.Regexp
}

// toGolden turns an observation into a golden: run values become {{VAR:}} and
// generated spots become {{GEN:}}. Only the explicit writer helper calls it.
func toGolden(scenario string, obs Observed, vars map[string]string, gens []Gen) Golden {
	names := make([]string, 0, len(vars))
	for name := range vars {
		names = append(names, name)
	}
	// Longest value first so one value that contains another is replaced whole.
	sort.Slice(names, func(i, j int) bool { return len(vars[names[i]]) > len(vars[names[j]]) })
	generalize := func(s string) string {
		for _, name := range names {
			if vars[name] != "" {
				s = strings.ReplaceAll(s, vars[name], "{{VAR:"+name+"}}")
			}
		}
		for _, g := range gens {
			s = g.Find.ReplaceAllStringFunc(s, func(m string) string {
				sub := g.Find.FindStringSubmatchIndex(m)
				if len(sub) < 4 || sub[2] < 0 {
					return m
				}
				return m[:sub[2]] + "{{GEN:" + g.Name + "}}" + m[sub[3]:]
			})
		}
		return s
	}
	g := Golden{Scenario: scenario, Status: obs.Status, Headers: map[string][]string{}, SetCookies: []string{}, Upstream: []UpstreamOp{}}
	for _, op := range obs.Upstream {
		op.Query = generalize(op.Query)
		g.Upstream = append(g.Upstream, op)
	}
	for _, name := range comparedHeaders(obs.Header) {
		for _, v := range obs.Header.Values(name) {
			g.Headers[name] = append(g.Headers[name], generalize(v))
		}
	}
	for _, v := range obs.Header.Values("Set-Cookie") {
		g.SetCookies = append(g.SetCookies, generalize(v))
	}
	if utf8.Valid(obs.Body) {
		g.BodyEncoding, g.Body = "text", generalize(string(obs.Body))
	} else {
		g.BodyEncoding, g.Body = "base64", base64.StdEncoding.EncodeToString(obs.Body)
	}
	return g
}

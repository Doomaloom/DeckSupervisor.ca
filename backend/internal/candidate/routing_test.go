package candidate

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

var allMethods = []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}

// variants are the concrete values substituted for every {variable}.
var variants = []struct{ name, value string }{
	{"plain", "abc123"},
	{"space", "a%20b"},
	{"encoded-slash", "a%2Fb"},
	{"encoded-slash-lower", "a%2fb"},
	{"trailing-encoded-slash", "a%2F"},
	{"leading-encoded-slash", "%2Fa"},
	{"unicode", "%C3%A9%E2%82%AC"},
	{"raw-unicode", "é€"},
	{"plus", "a+b"},
	{"percent", "a%25b"},
	{"dot", "."},
	{"dotdot", ".."},
	{"encoded-dot", "%2e%2e"},
	{"semicolon", "a;b"},
	{"mixed-case", "AbC"},
	{"mixed-case-digits", "aBc123XyZ"},
	{"non-ascii-upper", "ÉÀ"},
	{"encoded-non-ascii-upper", "%C3%89%C3%80"},
	{"encoded-non-ascii-lower-hex", "%c3%89"},
	{"encoded-slash-upper-mixed", "AB%2Fcd"},
	{"encoded-upper-hex-letter", "%41%42%43"},
	{"encoded-lower-hex-letter", "%61%62%63"},
	{"empty", ""},
	{"current", "current"},
	{"results", "results"},
}

func expand(template, value string) string {
	var out []string
	for _, seg := range strings.Split(template, "/") {
		if strings.HasPrefix(seg, "{") {
			seg = value
		}
		out = append(out, seg)
	}
	return strings.Join(out, "/")
}

// odd are template-independent paths.
var odd = []string{
	"/", "//", "/api", "/api/", "/api//health", "//api/health", "/api/./health", "/api/../api/health",
	"/api/health/", "/api/health//", "/API/health", "/api/HEALTH", "/api/health?x=1", "/api/health?",
	"/api/health;a=b", "/api/%68ealth", "/api/health%2F", "/api%2Fhealth", "/api/health%00", "/%2e%2e/api/health",
	"/api/teams/current/", "/api/sessions/current/results", "/api/sessions/current/x", "/api/sessions/abc/results",
	"/api/sessions/mine", "/api/sessions//results", "/index.html", "/favicon.ico", "/assets/", "/assets/x.js",
	"/..", "/a/../..", "/api/auth/recovery/status/", "/*", "/storage/x", "/storage/", "/up", "/broadcasting/auth", "/build/a.js", "/api/auth/recovery/status",
}

// TestProbeMountingPathTable compares legacy and candidate on every odd path
// and on every template filled with every variant, for every method, with the
// client not following redirects. The candidate must be byte-identical.
func TestProbeMountingPathTable(t *testing.T) {
	t.Setenv("SUPABASE_URL", "")
	p := newPair(t, "", nil, Options{})
	entries := p.candApp.Entries()

	type tc struct{ method, path string }
	var cases []tc
	for _, path := range odd {
		for _, m := range allMethods {
			cases = append(cases, tc{m, path})
		}
	}
	templates := map[string]bool{}
	for _, e := range entries {
		templates[e.Template] = true
	}
	var names []string
	for tpl := range templates {
		names = append(names, tpl)
	}
	sort.Strings(names)
	for _, tpl := range names {
		for _, v := range variants {
			path := expand(tpl, v.value)
			if !strings.Contains(tpl, "{") && v.name != "plain" {
				continue
			}
			for _, m := range allMethods {
				cases = append(cases, tc{m, path})
			}
		}
	}
	var diffs []string
	for _, c := range cases {
		if d := p.compare(t, request{Method: c.method, Path: c.path}); d != "" {
			diffs = append(diffs, fmt.Sprintf("%s %s: %s", c.method, c.path, d))
		}
	}
	t.Logf("%d requests compared, %d differ", len(cases), len(diffs))
	if dir := os.Getenv("CANDIDATE_EVIDENCE_DIR"); dir != "" {
		_ = os.WriteFile(filepath.Join(dir, "path-table-diffs.txt"), []byte(strings.Join(diffs, "\n")+"\n"), 0o644)
	}
	for i, d := range diffs {
		if i == 40 {
			t.Logf("... %d more", len(diffs)-i)
			break
		}
		t.Error(d)
	}
}

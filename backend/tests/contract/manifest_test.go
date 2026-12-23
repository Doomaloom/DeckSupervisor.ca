package contract

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	httpapi "cob-aquatics/internal/http"
	"github.com/gorilla/mux"
)

// Row is one method/path pair of the frozen route inventory.
type Row struct {
	Method   string `json:"method"`
	Template string `json:"template"`
	// Path is a concrete synthetic path for the template.
	Path string `json:"path"`
	// Caller: guest | cookie | cookie_optional | cookie_or_bearer |
	// recovery_cookie | participant | device_token | host_token | unknown.
	// unknown means it was not verified from the handler code.
	Caller string `json:"caller"`
	// Body: none | json | multipart | unknown.
	Body  string `json:"body"`
	Notes string `json:"notes"`
}

func (r Row) Pair() string { return r.Method + " " + r.Template }

func loadManifest(t *testing.T) []Row {
	t.Helper()
	raw, err := os.ReadFile("testdata/manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Routes []Row `json:"routes"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	return doc.Routes
}

func sortedKeys(set map[string]bool) []string {
	keys := make([]string, 0, len(set))
	for k := range set {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// routerPairs walks the live router (before any static fallback).
func routerPairs(t *testing.T) map[string]bool {
	t.Helper()
	t.Setenv("ALLOWED_ORIGINS", contractOrigin)
	t.Setenv("SESSION_ENVELOPE_KEY", contractKey)
	pairs := map[string]bool{}
	err := httpapi.NewRouter().Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		template, err := route.GetPathTemplate()
		if err != nil {
			return err
		}
		methods, _ := route.GetMethods()
		for _, m := range methods {
			pairs[m+" "+template] = true
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return pairs
}

func frozenPairs(t *testing.T) map[string]bool {
	t.Helper()
	return readPairs(t, "testdata/historical-routes.txt")
}

func currentPairs(t *testing.T) map[string]bool {
	t.Helper()
	return readPairs(t, "../../internal/http/testdata/routes.txt")
}

func readPairs(t *testing.T, path string) map[string]bool {
	t.Helper()
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	pairs := map[string]bool{}
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		if line := strings.TrimSpace(scanner.Text()); line != "" && !strings.HasPrefix(line, "#") {
			pairs[line] = true
		}
	}
	return pairs
}

func diffSets(want, got map[string]bool) (missing, extra []string) {
	for p := range want {
		if !got[p] {
			missing = append(missing, p)
		}
	}
	for p := range got {
		if !want[p] {
			extra = append(extra, p)
		}
	}
	sort.Strings(missing)
	sort.Strings(extra)
	return
}

// A new, renamed or dropped route must show up here before it can go untracked.
func TestManifestPairSetEqualsRouteInventory(t *testing.T) {
	manifest := map[string]bool{}
	for _, row := range loadManifest(t) {
		if manifest[row.Pair()] {
			t.Errorf("manifest lists %s twice", row.Pair())
		}
		manifest[row.Pair()] = true
	}
	if missing, extra := diffSets(currentPairs(t), routerPairs(t)); len(missing)+len(extra) > 0 {
		t.Errorf("current router differs from routes.txt, missing %v, extra %v", missing, extra)
	}
	if missing, _ := diffSets(manifest, currentPairs(t)); len(missing) > 0 {
		t.Errorf("historical client routes missing from the current API: %v", missing)
	}
	if missing, extra := diffSets(frozenPairs(t), manifest); len(missing)+len(extra) > 0 {
		t.Errorf("historical manifest differs from historical-routes.txt, missing %v, extra %v", missing, extra)
	}
	if len(manifest) != 100 {
		t.Errorf("manifest has %d pairs, want 100", len(manifest))
	}
}

func TestManifestRowsAreWellFormed(t *testing.T) {
	callers := map[string]bool{"guest": true, "cookie": true, "cookie_optional": true, "cookie_or_bearer": true, "recovery_cookie": true, "participant": true, "device_token": true, "host_token": true, "unknown": true}
	bodies := map[string]bool{"none": true, "json": true, "multipart": true, "unknown": true}
	for _, row := range loadManifest(t) {
		if !callers[row.Caller] {
			t.Errorf("%s: caller %q is not a known kind", row.Pair(), row.Caller)
		}
		if !bodies[row.Body] {
			t.Errorf("%s: body mode %q is not a known mode", row.Pair(), row.Body)
		}
		if strings.Contains(row.Path, "{") || !strings.HasPrefix(row.Path, "/") {
			t.Errorf("%s: concrete path %q is not concrete", row.Pair(), row.Path)
		}
	}
}

// Coverage file: testdata/covered/<family>.json, owned by one family worker.
type Coverage struct {
	Family string `json:"family"`
	// Floor is the number of pairs this family must cover at least. It only goes up.
	Floor int `json:"floor"`
	// Pairs maps "METHOD template" to the scenarios that cover it (at least one).
	Pairs map[string][]string `json:"pairs"`
}

func loadCoverage(t *testing.T) []Coverage {
	t.Helper()
	files, err := filepath.Glob("testdata/covered/*.json")
	if err != nil {
		t.Fatal(err)
	}
	// An empty folder must fail loudly: the folder was once named so that git
	// ignored it, and every coverage check then passed with nothing to check.
	if len(files) == 0 {
		t.Fatal("no coverage files in testdata/covered; every family needs one")
	}
	sort.Strings(files)
	var out []Coverage
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		var c Coverage
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&c); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
		if want := strings.TrimSuffix(filepath.Base(file), ".json"); c.Family != want {
			t.Errorf("%s: family is %q, want %q (the file name)", file, c.Family, want)
		}
		out = append(out, c)
	}
	return out
}

// A coverage claim is a promise: the pair exists in the inventory, no other
// family claims it, and every named scenario exists in the same family with a
// golden.
func TestCoverageClaimsAreSound(t *testing.T) {
	inventory := map[string]bool{}
	for _, row := range loadManifest(t) {
		inventory[row.Pair()] = true
	}
	byName := map[string]Scenario{}
	for _, s := range scenarios() {
		byName[s.Name] = s
	}
	claimedBy := map[string]string{}
	for _, c := range loadCoverage(t) {
		for pair, names := range c.Pairs {
			if !inventory[pair] {
				t.Errorf("coverage %s names %q which is not in the route inventory", c.Family, pair)
			}
			if other, dup := claimedBy[pair]; dup {
				t.Errorf("%s is claimed by families %q and %q", pair, other, c.Family)
			}
			claimedBy[pair] = c.Family
			if len(names) == 0 {
				t.Errorf("coverage %s lists %s with no scenario", c.Family, pair)
			}
			for _, name := range names {
				s, ok := byName[name]
				switch {
				case !ok:
					t.Errorf("coverage %s: %s names scenario %q which does not exist", c.Family, pair, name)
				case s.Family != c.Family:
					t.Errorf("coverage %s: %s names scenario %q which belongs to family %q", c.Family, pair, name, s.Family)
				default:
					if _, err := loadGolden(s); err != nil {
						t.Errorf("coverage %s: %v", c.Family, err)
					}
				}
			}
		}
		if len(c.Pairs) < c.Floor {
			t.Errorf("family %s covers %d pairs, below its floor %d (floors only go up)", c.Family, len(c.Pairs), c.Floor)
		}
	}
}

// Every golden file belongs to a registered scenario of that family.
func TestNoOrphanGoldens(t *testing.T) {
	want := map[string]bool{}
	for _, s := range scenarios() {
		want[filepath.ToSlash(goldenPath(s))] = true
	}
	err := filepath.WalkDir(filepath.Join("testdata", "golden"), func(path string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && !want[filepath.ToSlash(path)] {
			t.Errorf("golden %s belongs to no registered scenario", path)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

// TestCoverageReport prints the covered count; nothing is hand-maintained.
// Run: go test -run TestCoverageReport -v
func TestCoverageReport(t *testing.T) {
	total := 0
	for _, c := range loadCoverage(t) {
		t.Logf("family %-10s covers %3d pairs (floor %d)", c.Family, len(c.Pairs), c.Floor)
		total += len(c.Pairs)
	}
	t.Logf("covered %d of %d pairs", total, len(loadManifest(t)))
}

// ---- coverage soundness ----

// reviewedFloors is the one reviewed table of how many pairs each family
// covers. A coverage file's own "floor" must equal it and equal the number of
// pairs the file claims, so pairs cannot be dropped silently: removing one
// needs a change to the claim, the file's floor and this table, in one commit
// a reviewer sees. Raise the numbers when a family covers more.
var reviewedFloors = map[string]int{
	"auth":     8,
	"core":     1,
	"imports":  9,
	"planner":  13,
	"results":  16,
	"rosters":  12,
	"sessions": 11,
	"staff":    14,
	"teams":    16,
}

// successExceptions lists the pairs that have no scenario with a 2xx or 3xx
// golden, with the stateful test that covers their success path instead. It is
// empty: the four device share pairs used to be listed here (their success
// path needs a real room), and their lifecycle is now golden scenarios that
// capture the generated room id, host token and codes (see
// scenarios_results_share_test.go). An exception that stops being needed must
// be removed.
var successExceptions = map[string]string{}

func TestCoverageFloorsAreReviewed(t *testing.T) {
	seen := map[string]bool{}
	for _, c := range loadCoverage(t) {
		seen[c.Family] = true
		want, ok := reviewedFloors[c.Family]
		switch {
		case !ok:
			t.Errorf("family %s has a coverage file but no entry in reviewedFloors", c.Family)
		case c.Floor != want || len(c.Pairs) != want:
			t.Errorf("family %s: floor %d, %d claimed pairs, reviewedFloors says %d; all three must agree", c.Family, c.Floor, len(c.Pairs), want)
		}
	}
	for family := range reviewedFloors {
		if !seen[family] {
			t.Errorf("reviewedFloors lists family %s which has no coverage file", family)
		}
	}
}

// The union of claimed pairs is exactly the frozen inventory: nothing missing,
// nothing extra, nothing claimed twice.
func TestClaimedPairsEqualFrozenInventory(t *testing.T) {
	claimed := map[string]bool{}
	for _, c := range loadCoverage(t) {
		for pair := range c.Pairs {
			claimed[pair] = true
		}
	}
	missing, extra := diffSets(frozenPairs(t), claimed)
	for _, p := range missing {
		t.Errorf("inventory pair claimed by no family: %s", p)
	}
	for _, p := range extra {
		t.Errorf("claimed pair is not in the frozen inventory: %s", p)
	}
	if len(claimed) != 100 {
		t.Errorf("%d pairs claimed, want 100", len(claimed))
	}
}

// pathMatchesTemplate reports whether a concrete request path matches a route
// template such as /api/device-shares/{id}/close. A {param} segment matches
// one non-empty segment; the query string is ignored; every other segment must
// be equal.
func pathMatchesTemplate(template, path string) bool {
	if i := strings.IndexAny(path, "?#"); i >= 0 {
		path = path[:i]
	}
	want, got := strings.Split(template, "/"), strings.Split(path, "/")
	if len(want) != len(got) {
		return false
	}
	for i := range want {
		if strings.HasPrefix(want[i], "{") && strings.HasSuffix(want[i], "}") {
			if got[i] == "" {
				return false
			}
		} else if want[i] != got[i] {
			return false
		}
	}
	return true
}

func TestPathTemplateMatching(t *testing.T) {
	for _, c := range []struct {
		template, path string
		ok             bool
	}{
		{"/api/health", "/api/health", true},
		{"/api/health", "/api/health/", false},
		{"/api/health", "//api/health", false},
		{"/api/health", "/api/health?x=1", true},
		{"/api/planner-shares/{code}/join", "/api/planner-shares/{{VAR:CODE}}/join", true},
		{"/api/planner-shares/{code}/join", "/api/planner-shares//join", false},
		{"/api/planner-shares/{code}/join", "/api/planner-shares/ABC/join/extra", false},
		{"/api/planner-shares/{code}/join", "/api/planner-shares/ABC/leave", false},
		{"/api/planner-shares/{code}", "/api/planner-shares/ABC/join", false},
	} {
		if got := pathMatchesTemplate(c.template, c.path); got != c.ok {
			t.Errorf("pathMatchesTemplate(%q, %q) = %v, want %v", c.template, c.path, got, c.ok)
		}
	}
}

// For every claimed pair, at least one of its scenarios must really exercise
// it: the compared (final) request has the pair's method and a path matching
// its template. A scenario named for a pair it never calls proves nothing.
func TestClaimedScenariosExerciseTheirPair(t *testing.T) {
	byName := map[string]Scenario{}
	for _, s := range scenarios() {
		byName[s.Name] = s
	}
	for _, c := range loadCoverage(t) {
		for pair, names := range c.Pairs {
			method, template, _ := strings.Cut(pair, " ")
			hit := false
			for _, name := range names {
				if s, ok := byName[name]; ok && s.Request.Method == method && pathMatchesTemplate(template, s.Request.Path) {
					hit = true
				}
			}
			if !hit {
				t.Errorf("coverage %s: no scenario named for %s sends that method to a matching path as its compared request (%v)", c.Family, pair, names)
			}
		}
	}
}

// Every pair has a scenario whose golden is a success (2xx or 3xx), or is in
// successExceptions with the stateful test that covers its success path.
func TestEveryPairHasASuccessPath(t *testing.T) {
	byName := map[string]Scenario{}
	for _, s := range scenarios() {
		byName[s.Name] = s
	}
	var sources strings.Builder
	files, _ := filepath.Glob("*_test.go")
	for _, f := range files {
		raw, _ := os.ReadFile(f)
		sources.Write(raw)
	}
	claimed := map[string]bool{}
	for _, c := range loadCoverage(t) {
		for pair, names := range c.Pairs {
			claimed[pair] = true
			success := false
			for _, name := range names {
				s, ok := byName[name]
				if !ok {
					continue
				}
				if g, err := loadGolden(s); err == nil && g.Status >= 200 && g.Status < 400 {
					success = true
				}
			}
			test, excepted := successExceptions[pair]
			switch {
			case success && excepted:
				t.Errorf("%s now has a 2xx/3xx golden: remove it from successExceptions", pair)
			case !success && !excepted:
				t.Errorf("%s has no scenario with a 2xx/3xx golden and no entry in successExceptions", pair)
			case excepted && !strings.Contains(sources.String(), "func "+test+"("):
				t.Errorf("successExceptions names %s for %s, which does not exist", test, pair)
			}
		}
	}
	for pair := range successExceptions {
		if !claimed[pair] {
			t.Errorf("successExceptions lists %s which no family claims", pair)
		}
	}
}

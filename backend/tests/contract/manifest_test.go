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

// frozenPairs reads the checked-in inventory the router test also guards.
func frozenPairs(t *testing.T) map[string]bool {
	t.Helper()
	file, err := os.Open("../../internal/http/testdata/routes.txt")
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
	for name, inventory := range map[string]map[string]bool{"frozen fixture routes.txt": frozenPairs(t), "live router": routerPairs(t)} {
		missing, extra := diffSets(inventory, manifest)
		for _, p := range missing {
			t.Errorf("route in %s has no manifest row: %s", name, p)
		}
		for _, p := range extra {
			t.Errorf("manifest row has no route in %s: %s", name, p)
		}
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

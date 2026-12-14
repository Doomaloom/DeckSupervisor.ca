package contract

import (
	"bufio"
	"encoding/json"
	"os"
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
	Body string `json:"body"`
	// Status: covered (a passing scenario exists) or pending.
	Status   string `json:"status"`
	Scenario string `json:"scenario"`
	Notes    string `json:"notes"`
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
		if row.Status != "covered" && row.Status != "pending" {
			t.Errorf("%s: status %q must be covered or pending", row.Pair(), row.Status)
		}
		if strings.Contains(row.Path, "{") || !strings.HasPrefix(row.Path, "/") {
			t.Errorf("%s: concrete path %q is not concrete", row.Pair(), row.Path)
		}
	}
}

// covered is a promise: a golden-backed scenario exists for the pair, and every
// scenario claiming a pair points at a covered row.
func TestManifestCoveredMatchesScenarios(t *testing.T) {
	rows := map[string]Row{}
	for _, row := range loadManifest(t) {
		rows[row.Pair()] = row
	}
	claimed := map[string]string{}
	for _, s := range scenarios() {
		if _, err := loadGolden(s.Name); err != nil {
			t.Errorf("scenario %s: %v", s.Name, err)
		}
		for _, pair := range s.Pairs {
			row, ok := rows[pair]
			if !ok {
				t.Errorf("scenario %s claims %q which is not a manifest pair", s.Name, pair)
				continue
			}
			if row.Status != "covered" || row.Scenario != s.Name {
				t.Errorf("scenario %s claims %s but its manifest row says status=%q scenario=%q", s.Name, pair, row.Status, row.Scenario)
			}
			claimed[pair] = s.Name
		}
	}
	for pair, row := range rows {
		if row.Status == "covered" && claimed[pair] == "" {
			t.Errorf("%s is marked covered but no scenario claims it", pair)
		}
		if row.Status == "pending" && row.Scenario != "" {
			t.Errorf("%s is pending but names scenario %q", pair, row.Scenario)
		}
	}
}

// Logs the coverage figure quoted in README.md.
func TestManifestCoverageCount(t *testing.T) {
	covered := 0
	rows := loadManifest(t)
	for _, row := range rows {
		if row.Status == "covered" {
			covered++
		}
	}
	t.Logf("covered %d of %d pairs", covered, len(rows))
	if covered != 3 {
		t.Errorf("covered = %d; update this number and README.md together when a family lands", covered)
	}
}

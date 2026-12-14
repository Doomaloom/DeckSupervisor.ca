package httpapi

import (
	"bufio"
	"net/http"
	"os"
	"sort"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

// The frozen route inventory (B1 step 1). testdata/routes.txt holds the sorted
// set of "METHOD path-template" pairs the router registers today. The test
// compares the SET, so a substituted route cannot hide behind an equal count.
//
// A deliberate route change must edit routes.txt in the same commit and explain
// why. Never edit it to make a candidate router pass.

const (
	frozenRegistrations = 97
	frozenPairs         = 100
)

var frozenMethodCounts = map[string]int{
	http.MethodGet:    35,
	http.MethodPost:   47,
	http.MethodPut:    4,
	http.MethodPatch:  6,
	http.MethodDelete: 8,
}

// walkRouterPairs walks the router exactly as NewRouter returns it, before any
// static fallback is installed, and expands every registration's methods.
func walkRouterPairs(t *testing.T) (pairs []string, registrations int) {
	t.Helper()
	err := NewRouter().Walk(func(route *mux.Route, _ *mux.Router, _ []*mux.Route) error {
		template, err := route.GetPathTemplate()
		if err != nil {
			return err
		}
		methods, err := route.GetMethods()
		if err != nil || len(methods) == 0 {
			t.Errorf("route %q has no method restriction (err=%v); every registration must name its verbs", template, err)
			return nil
		}
		registrations++
		for _, method := range methods {
			pairs = append(pairs, method+" "+template)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(pairs)
	return pairs, registrations
}

func readFrozenPairs(t *testing.T) []string {
	t.Helper()
	file, err := os.Open("testdata/routes.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	var pairs []string
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		pairs = append(pairs, line)
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	return pairs
}

// diffPairSets returns the pairs only in want (missing) and only in got
// (unexpected), and any duplicates in either list.
func diffPairSets(want, got []string) (missing, unexpected, duplicates []string) {
	wantSet := map[string]int{}
	gotSet := map[string]int{}
	for _, p := range want {
		wantSet[p]++
	}
	for _, p := range got {
		gotSet[p]++
	}
	for p, n := range wantSet {
		if n > 1 {
			duplicates = append(duplicates, "fixture lists twice: "+p)
		}
		if gotSet[p] == 0 {
			missing = append(missing, p)
		}
	}
	for p, n := range gotSet {
		if n > 1 {
			duplicates = append(duplicates, "router registers twice: "+p)
		}
		if wantSet[p] == 0 {
			unexpected = append(unexpected, p)
		}
	}
	sort.Strings(missing)
	sort.Strings(unexpected)
	sort.Strings(duplicates)
	return
}

func TestRouteInventoryMatchesFrozenSet(t *testing.T) {
	got, _ := walkRouterPairs(t)
	missing, unexpected, duplicates := diffPairSets(readFrozenPairs(t), got)
	for _, p := range missing {
		t.Errorf("MISSING from router (in frozen fixture): %s", p)
	}
	for _, p := range unexpected {
		t.Errorf("UNEXPECTED in router (not in frozen fixture): %s", p)
	}
	for _, p := range duplicates {
		t.Errorf("DUPLICATE: %s", p)
	}
}

func TestRouteInventoryCounts(t *testing.T) {
	pairs, registrations := walkRouterPairs(t)
	if registrations != frozenRegistrations {
		t.Errorf("registrations = %d, want %d", registrations, frozenRegistrations)
	}
	if len(pairs) != frozenPairs {
		t.Errorf("method/path pairs = %d, want %d", len(pairs), frozenPairs)
	}
	counts := map[string]int{}
	for _, p := range pairs {
		counts[strings.SplitN(p, " ", 2)[0]]++
	}
	for method, want := range frozenMethodCounts {
		if counts[method] != want {
			t.Errorf("%s pairs = %d, want %d", method, counts[method], want)
		}
	}
	for method, n := range counts {
		if _, known := frozenMethodCounts[method]; !known {
			t.Errorf("unexpected method %s with %d pairs", method, n)
		}
	}
}

// Three registrations carry two verbs each; they must stay split into pairs.
func TestRouteInventoryDualVerbRegistrations(t *testing.T) {
	frozen := map[string]bool{}
	for _, p := range readFrozenPairs(t) {
		frozen[p] = true
	}
	for _, template := range []string{
		"/api/sessions/{sessionId}/result-identities",
		"/api/sessions/{sessionId}/results",
		"/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}",
	} {
		count := 0
		for _, method := range []string{"GET", "PUT", "POST"} {
			if frozen[method+" "+template] {
				count++
			}
		}
		if count != 2 {
			t.Errorf("%s: expected exactly two verbs in the fixture, found %d", template, count)
		}
	}
}

// The pre-April CSV endpoints stay unregistered under every method.
func TestRouteInventoryRetiredCSVRoutesAbsent(t *testing.T) {
	pairs, _ := walkRouterPairs(t)
	for _, p := range pairs {
		if strings.Contains(p, "/api/process-csv") || strings.Contains(p, "/api/extract-classes") {
			t.Errorf("retired route is registered: %s", p)
		}
	}
	for _, p := range readFrozenPairs(t) {
		if strings.Contains(p, "/api/process-csv") || strings.Contains(p, "/api/extract-classes") {
			t.Errorf("retired route appears in the frozen fixture: %s", p)
		}
	}
}

// Control for the set comparison itself: a removed and an invented pair must be
// reported by name.
func TestRouteInventoryDiffNamesMissingAndUnexpected(t *testing.T) {
	got, _ := walkRouterPairs(t)
	want := append([]string(nil), got[1:]...)
	want = append(want, "GET /api/fake-route")
	missing, unexpected, _ := diffPairSets(want, got)
	if len(missing) != 1 || missing[0] != "GET /api/fake-route" {
		t.Errorf("missing = %v, want the invented fixture pair", missing)
	}
	if len(unexpected) != 1 || unexpected[0] != got[0] {
		t.Errorf("unexpected = %v, want %q", unexpected, got[0])
	}
}

package contract

import (
	"encoding/json"
	"net/http"
	"os"
	"testing"
)

// A large number of the original requests share exactly the same rejection.
// Keep one copy of each response, including its cookies and upstream calls.
// Requests that still pass the guard keep their individual golden files.
type responseGroup struct {
	Name      string
	Response  Golden
	Scenarios []string
}

var guardedResponses = loadResponseGroups("testdata/guarded-responses.json")

func loadResponseGroups(path string) map[string]Golden {
	raw, err := os.ReadFile(path)
	if err != nil {
		panic(err)
	}
	var groups []responseGroup
	if err := json.Unmarshal(raw, &groups); err != nil {
		panic(err)
	}
	byName := make(map[string]Golden)
	for _, group := range groups {
		if len(group.Scenarios) == 0 || group.Name == "" || group.Response.Status == 0 {
			panic("incomplete contract group " + group.Name)
		}
		for _, name := range group.Scenarios {
			if _, ok := byName[name]; ok {
				panic("duplicate guarded response for " + name)
			}
			expected := group.Response
			expected.Scenario = name
			byName[name] = expected
		}
	}
	return byName
}

func TestGuardedResponsesNameRealScenarios(t *testing.T) {
	seen := map[string]bool{}
	for _, s := range scenarios() {
		seen[s.Name] = true
	}
	for name := range guardedResponses {
		if !seen[name] {
			t.Errorf("no input for guarded response %s", name)
		}
	}
}

// The first step of an old multi-request scenario can itself be denied. In
// that case compare the denial, including all side effects, at that step.
// A denied creation cannot produce the share ID needed by a later step.
func currentContract(t *testing.T, s Scenario) (Scenario, Golden) {
	t.Helper()
	want, changed := guardedResponses[s.Name]
	if !changed {
		original, err := loadGolden(s)
		if err != nil {
			t.Fatal(err)
		}
		return s, original
	}
	// Rate limits require the preceding attempts, even when each attempt
	// returns a denial. Compare the request that crosses the threshold.
	if len(s.Before) > 0 && want.Status != http.StatusTooManyRequests {
		if want.Status < 400 {
			t.Fatalf("unexpected setup success for %s", s.Name)
		}
		s.Request = s.Before[0].Request
		s.Before = nil
		s.CaptureFinal = nil
		s.Derive = nil
	}
	if s.Name == "sign_in_cors_allowed_origin" {
		// Both the provider cookies and the new session cookie must be HttpOnly.
		rules := make(map[string]GenRule)
		for name, rule := range s.Rules {
			rules[name] = rule
		}
		rules["envelope"] = GenRule{Pattern: `[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}`}
		s.Rules = rules
	}
	return s, want
}

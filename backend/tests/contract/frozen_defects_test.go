package contract

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The historical snapshots include defects. Keep the registry tied to its
// original evidence and check that the guarded API has a regression test for
// each failure that could not be recorded as an HTTP response.
var guardedRegressions = map[string]string{
	"TestImportsClassesNullRowAbortsConnection":     "TestImportsValidateInstructorClasses",
	"TestPlannerPaddedParticipantIDDropsConnection": "TestPlannerRejectsPaddedParticipantIDsWithoutMutation",
	"TestRostersJSONNullBodyAbortsConnection":       "TestRostersValidateLevelEdits",
	"TestSessionsNullBodyAbortsConnection":          "TestSessionsValidateWrites",
	"TestTeamsCreateJSONNullBodyAbortsConnection":   "TestTeamsCreateValidatesJSON",
	"TestRostersSchematicMakerSpillsToDisk":         "TestRostersSchematicMakerValidatesUploads",
}

type frozenEntry struct {
	Kind        string `json:"kind"` // "golden" (a scenario name) or "test" (a Go test function)
	Name        string `json:"name"`
	Category    string `json:"category"`
	Description string `json:"description"`
}

var frozenCategories = map[string]bool{
	"stdlib-text": true, "internal-address-leak": true, "panic-drops-connection": true,
	"temp-file-leak": true, "transport-retry": true,
}

var (
	frozenStdlib = regexp.MustCompile(`invalid character|json: |unexpected EOF|unexpected end of JSON input|\bEOF\b|cannot unmarshal|strconv\.\w+: parsing|multipart: |mime: |zip: |parsing time|\bhttp: `)
	frozenAddr   = regexp.MustCompile(`127\.0\.0\.1|localhost|\[::1\]|\{\{GEN:port\}\}`)
)

// frozenDetect returns the categories a golden is recognizably in, from its
// body and upstream list alone. temp-file-leak and the panic tests cannot be
// recognized from a golden and are listed by hand.
func frozenDetect(name string, g Golden) []string {
	var cats []string
	if g.BodyEncoding == "text" && frozenStdlib.MatchString(g.Body) {
		cats = append(cats, "stdlib-text")
	}
	if g.BodyEncoding == "text" && frozenAddr.MatchString(g.Body) {
		cats = append(cats, "internal-address-leak")
	}
	if strings.Contains(name, "drop") {
		for i := 1; i < len(g.Upstream); i++ {
			if g.Upstream[i] == g.Upstream[i-1] && g.Upstream[i].Method == "GET" && strings.HasPrefix(g.Upstream[i].Path, "/rest/v1/") {
				cats = append(cats, "transport-retry")
				break
			}
		}
	}
	return cats
}

func loadFrozenDefects(t *testing.T) []frozenEntry {
	t.Helper()
	raw, err := os.ReadFile("testdata/frozen-defects.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Note    string        `json:"note"`
		Entries []frozenEntry `json:"entries"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&doc); err != nil {
		t.Fatal(err)
	}
	return doc.Entries
}

func TestFrozenDefectRegistry(t *testing.T) {
	entries := loadFrozenDefects(t)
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

	listed := map[string]map[string]bool{} // golden name -> categories
	seen := map[string]bool{}
	counts := map[string]int{}
	for _, e := range entries {
		key := e.Kind + "/" + e.Name + "/" + e.Category
		if seen[key] {
			t.Errorf("duplicate entry %s", key)
		}
		seen[key] = true
		if !frozenCategories[e.Category] {
			t.Errorf("%s: unknown category %q", e.Name, e.Category)
		}
		if strings.TrimSpace(e.Description) == "" || strings.Contains(e.Description, "\n") {
			t.Errorf("%s: needs a one-line description", e.Name)
		}
		counts[e.Category]++
		switch e.Kind {
		case "golden":
			s, ok := byName[e.Name]
			if !ok {
				t.Errorf("registry names scenario %q which does not exist", e.Name)
				continue
			}
			if listed[e.Name] == nil {
				listed[e.Name] = map[string]bool{}
			}
			listed[e.Name][e.Category] = true
			if e.Category == "temp-file-leak" {
				continue // cannot be recognized from the golden
			}
			g, err := loadGolden(s)
			if err != nil {
				t.Errorf("%v", err)
				continue
			}
			found := false
			for _, c := range frozenDetect(s.Name, g) {
				found = found || c == e.Category
			}
			if !found {
				t.Errorf("%s is listed as %s but its golden no longer looks like it: remove or update the entry in the same commit", e.Name, e.Category)
			}
		case "test":
			current := guardedRegressions[e.Name]
			if current == "" || !strings.Contains(sources.String(), "func "+current+"(") {
				t.Errorf("no current regression test for historical failure %q", e.Name)
			}
		default:
			t.Errorf("%s: kind %q must be golden or test", e.Name, e.Kind)
		}
	}

	// Every golden that looks like a known defect is listed, so a new one cannot slip in unmarked.
	for _, s := range scenarios() {
		g, err := loadGolden(s)
		if err != nil {
			t.Errorf("%v", err)
			continue
		}
		for _, c := range frozenDetect(s.Name, g) {
			if !listed[s.Name][c] {
				t.Errorf("golden %s is a %s defect not listed in testdata/frozen-defects.json (list it, or fix the server and the golden together)", s.Name, c)
			}
		}
	}

	cats := make([]string, 0, len(counts))
	for c := range counts {
		cats = append(cats, c)
	}
	sort.Strings(cats)
	for _, c := range cats {
		t.Logf("frozen defects %-24s %3d", c, counts[c])
	}
	t.Logf("frozen defects total entries %d", len(entries))
}

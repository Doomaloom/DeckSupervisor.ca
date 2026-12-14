package contract

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestHelperWriteRostersContent rewrites the goldens and decoded-content files
// of the binary schematic-maker scenarios from the current stack. Run it after
// TestHelperWriteGoldens (see fixtures_rosters_test.go).
func TestHelperWriteRostersContent(t *testing.T) {
	if os.Getenv("CONTRACT_WRITE_GOLDENS") != "1" {
		t.Skip("set CONTRACT_WRITE_GOLDENS=1 to (re)write goldens from the CURRENT stack; see fixtures_rosters_test.go")
	}
	for _, s := range scenarios() {
		s := s
		if s.Family != "rosters" || !rsMakerBinary[s.Name] {
			continue
		}
		t.Run(s.Name, func(t *testing.T) {
			obs, _, vars := runScenario(t, StartCurrentTarget, s)
			if obs.Status != 200 {
				t.Fatalf("status %d, body %q", obs.Status, obs.Body)
			}
			dump, err := rsDump(obs.Body)
			if err != nil {
				t.Fatal(err)
			}
			g := toGolden(s.Name, obs, vars, s.Gen)
			g.Body, g.BodyEncoding = "{{GEN:content}}", "text"
			raw, err := json.MarshalIndent(g, "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(filepath.Dir(rsContentPath(s.Name)), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(rsContentPath(s.Name), []byte(dump), 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(goldenPath(s), append(raw, '\n'), 0o644); err != nil {
				t.Fatal(err)
			}
		})
	}
}

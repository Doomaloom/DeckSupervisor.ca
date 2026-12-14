package contract

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestHelperWriteGoldens is the ONLY code that writes testdata/golden. It is
// skipped unless CONTRACT_WRITE_GOLDENS=1, and it always runs against the
// current in-process stack, never against a candidate target. Its output is a
// proposal: a reviewer reads the diff of every golden before it is committed.
// Never run it to make a candidate pass.
func TestHelperWriteGoldens(t *testing.T) {
	if os.Getenv("CONTRACT_WRITE_GOLDENS") != "1" {
		t.Skip("set CONTRACT_WRITE_GOLDENS=1 to (re)write goldens from the CURRENT stack; see README.md")
	}
	if err := os.MkdirAll(filepath.Join("testdata", "golden"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, s := range scenarios() {
		s := s
		t.Run(s.Name, func(t *testing.T) {
			obs, _ := runScenario(t, StartCurrentTarget, s)
			raw, err := json.MarshalIndent(toGolden(s.Name, obs, s.Vars, s.Gen), "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(goldenPath(s.Name), append(raw, '\n'), 0o644); err != nil {
				t.Fatal(err)
			}
		})
	}
}

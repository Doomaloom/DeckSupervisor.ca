package contract

import (
	"bytes"
	"fmt"
	"os"
	"testing"
)

// TestMain gives the whole suite a private temporary directory and removes it
// afterwards. The current server leaves one spilled upload file behind for
// every multipart request over 32 MiB, and several scenarios send such
// requests. Without this, each run left those files in the system temporary
// directory.
func TestMain(m *testing.M) {
	if _, err := parseTargets(os.Getenv("CONTRACT_TARGET"), os.Getenv("CONTRACT_TARGET_BIN")); err != nil {
		fmt.Fprintln(os.Stderr, "contract suite:", err)
		os.Exit(2)
	}
	mode, err := parseFrozenMode(os.Getenv("CONTRACT_FROZEN_DEFECTS"))
	if err != nil {
		fmt.Fprintln(os.Stderr, "contract suite:", err)
		os.Exit(2)
	}
	entries, err := readFrozenEntries()
	if err != nil {
		fmt.Fprintln(os.Stderr, "contract suite: frozen defect registry:", err)
		os.Exit(2)
	}
	globalFrozen = newFrozenCtx(mode, false, entries)
	dir, err := os.MkdirTemp("", "contract-suite-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "contract suite: cannot create temporary directory:", err)
		os.Exit(1)
	}
	os.Setenv("TMPDIR", dir)
	suiteDir = dir
	code := m.Run()
	if mode == frozenReport {
		globalFrozen.writeSummary(os.Stdout)
		if path := os.Getenv("CONTRACT_FROZEN_REPORT"); path != "" {
			var buf bytes.Buffer
			globalFrozen.writeSummary(&buf)
			_ = os.WriteFile(path, buf.Bytes(), 0o644)
		}
	}
	os.RemoveAll(dir)
	os.Exit(code)
}

// suiteDir is the private temporary directory of this run.
var suiteDir string

func suiteTempDir() string { return suiteDir }

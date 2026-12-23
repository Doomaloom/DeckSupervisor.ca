package contract

import (
	"fmt"
	"os"
	"testing"
)

// Keep temporary binaries and multipart uploads inside one disposable directory.
func TestMain(m *testing.M) {
	if _, err := parseTargets(os.Getenv("CONTRACT_TARGET"), os.Getenv("CONTRACT_TARGET_BIN")); err != nil {
		fmt.Fprintln(os.Stderr, "contract suite:", err)
		os.Exit(2)
	}
	if mode := os.Getenv("CONTRACT_FROZEN_DEFECTS"); mode != "" && mode != "enforce" {
		fmt.Fprintln(os.Stderr, "contract suite: use scripts/test-frozen-contract.sh for historical defect reports")
		os.Exit(2)
	}
	if os.Getenv("CONTRACT_WRITE_GOLDENS") == "1" {
		fmt.Fprintln(os.Stderr, "contract suite: historical snapshots are read-only")
		os.Exit(2)
	}
	dir, err := os.MkdirTemp("", "contract-suite-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "contract suite: cannot create temporary directory:", err)
		os.Exit(1)
	}
	os.Setenv("TMPDIR", dir)
	suiteDir = dir
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// suiteDir is the private temporary directory of this run.
var suiteDir string

func suiteTempDir() string { return suiteDir }

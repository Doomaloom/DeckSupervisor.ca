package contract

import (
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
	dir, err := os.MkdirTemp("", "contract-suite-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "contract suite: cannot create temporary directory:", err)
		os.Exit(1)
	}
	os.Setenv("TMPDIR", dir)
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

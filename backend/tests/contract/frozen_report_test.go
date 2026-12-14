package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
)

// CONTRACT_FROZEN_DEFECTS=enforce|report decides what a mismatch in a
// REGISTERED frozen defect (testdata/frozen-defects.json) means.
//
//	enforce (default)  every mismatch fails, registered or not. The current
//	                   server must pass in this mode.
//	report             a mismatch in a registered golden scenario, or at a
//	                   defect assertion of a registered family-local test, is
//	                   collected into a summary table ("frozen defect not
//	                   reproduced") and does not fail the run. A mismatch in
//	                   anything unregistered still fails.
//
// A candidate that fixes a frozen defect on purpose is therefore reported, not
// failed; one that breaks something nobody froze as a defect still fails.

type frozenMode string

const (
	frozenEnforce frozenMode = "enforce"
	frozenReport  frozenMode = "report"
)

func parseFrozenMode(value string) (frozenMode, error) {
	switch strings.TrimSpace(value) {
	case "", "enforce":
		return frozenEnforce, nil
	case "report":
		return frozenReport, nil
	}
	return "", fmt.Errorf("CONTRACT_FROZEN_DEFECTS=%q: want enforce or report", value)
}

type frozenRow struct{ Category, Kind, Name, Target string }

func (r frozenRow) String() string {
	return fmt.Sprintf("%-24s %-6s %-60s %s", r.Category, r.Kind, r.Name, r.Target)
}

// frozenCtx judges mismatches. The suite uses one (globalFrozen); the controls
// build soft ones so they can observe the outcome without failing.
type frozenCtx struct {
	mode       frozenMode
	soft       bool
	registered map[string]string // "kind/name" -> categories, comma separated

	mu       sync.Mutex
	rows     map[frozenRow]bool
	failures []string
}

func newFrozenCtx(mode frozenMode, soft bool, entries []frozenEntry) *frozenCtx {
	cats := map[string][]string{}
	for _, e := range entries {
		key := e.Kind + "/" + e.Name
		cats[key] = append(cats[key], e.Category)
	}
	reg := map[string]string{}
	for key, list := range cats {
		sort.Strings(list)
		reg[key] = strings.Join(list, ",")
	}
	return &frozenCtx{mode: mode, soft: soft, registered: reg, rows: map[frozenRow]bool{}}
}

var globalFrozen *frozenCtx

func readFrozenEntries() ([]frozenEntry, error) {
	raw, err := os.ReadFile("testdata/frozen-defects.json")
	if err != nil {
		return nil, err
	}
	var doc struct {
		Entries []frozenEntry `json:"entries"`
	}
	if err := json.NewDecoder(bytes.NewReader(raw)).Decode(&doc); err != nil {
		return nil, err
	}
	return doc.Entries, nil
}

// softAbort unwinds a soft context's fatal mismatch.
type softAbort struct{}

// runSoft runs f and reports whether it aborted through a fatal mismatch.
func runSoft(f func()) (aborted bool) {
	defer func() {
		if r := recover(); r != nil {
			if _, ok := r.(softAbort); !ok {
				panic(r)
			}
			aborted = true
		}
	}()
	f()
	return false
}

func (c *frozenCtx) lookup(kind, name string) (string, bool) {
	cat, ok := c.registered[kind+"/"+name]
	return cat, ok
}

func (c *frozenCtx) record(cat, kind, name, target string) {
	c.mu.Lock()
	c.rows[frozenRow{cat, kind, name, target}] = true
	c.mu.Unlock()
}

func (c *frozenCtx) fail(msg string) {
	c.mu.Lock()
	c.failures = append(c.failures, msg)
	c.mu.Unlock()
}

// Failures returns the failures a soft context collected.
func (c *frozenCtx) Failures() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.failures...)
}

// Rows returns the collected "not reproduced" rows in a stable order.
func (c *frozenCtx) Rows() []frozenRow {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([]frozenRow, 0, len(c.rows))
	for r := range c.rows {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].String() < out[j].String() })
	return out
}

// judgeScenario reports the differences of a golden scenario. In report mode a
// registered scenario's differences are collected instead of failing t.
func (c *frozenCtx) judgeScenario(t testing.TB, target, scenario string, diffs []string) {
	t.Helper()
	if len(diffs) == 0 {
		return
	}
	if cat, ok := c.lookup("golden", scenario); ok && c.mode == frozenReport {
		c.record(cat, "golden", scenario, target)
		if !c.soft {
			t.Logf("frozen defect not reproduced (%s): %d difference(s); first: %.300s", cat, len(diffs), diffs[0])
		}
		return
	}
	for _, d := range diffs {
		if c.soft {
			c.fail(scenario + ": " + d)
		} else {
			t.Errorf("%s", d)
		}
	}
}

// fatal is t.Fatalf at an assertion that pins the registered defect of test.
// In report mode a mismatch is collected and the (sub)test is skipped, since
// everything after it describes the defective flow.
func (c *frozenCtx) fatal(t *testing.T, test, target, format string, args ...any) {
	t.Helper()
	msg := fmt.Sprintf(format, args...)
	if cat, ok := c.lookup("test", test); ok && c.mode == frozenReport {
		c.record(cat, "test", test, target)
		if c.soft {
			panic(softAbort{})
		}
		t.Skipf("frozen defect not reproduced (%s): %s", cat, msg)
	}
	if c.soft {
		c.fail(test + ": " + msg)
		panic(softAbort{})
	}
	t.Fatalf("%s", msg)
}

// nonfatal is t.Errorf at such an assertion; it returns true when the mismatch
// was collected as a not-reproduced defect (the caller skips the checks that
// only make sense in the defective flow).
func (c *frozenCtx) nonfatal(t *testing.T, test, target, format string, args ...any) bool {
	t.Helper()
	msg := fmt.Sprintf(format, args...)
	if cat, ok := c.lookup("test", test); ok && c.mode == frozenReport {
		c.record(cat, "test", test, target)
		if !c.soft {
			t.Logf("frozen defect not reproduced (%s): %s", cat, msg)
		}
		return true
	}
	if c.soft {
		c.fail(test + ": " + msg)
	} else {
		t.Errorf("%s", msg)
	}
	return false
}

// writeSummary prints the deterministic summary table.
func (c *frozenCtx) writeSummary(w io.Writer) {
	rows := c.Rows()
	fmt.Fprintf(w, "=== frozen defects: mode=%s, not reproduced: %d ===\n", c.mode, len(rows))
	if len(rows) > 0 {
		fmt.Fprintf(w, "%-24s %-6s %-60s %s\n", "CATEGORY", "KIND", "NAME", "TARGET")
	}
	for _, r := range rows {
		fmt.Fprintln(w, r)
	}
}

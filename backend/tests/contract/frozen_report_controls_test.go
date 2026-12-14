package contract

import (
	"bytes"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// Negative controls for CONTRACT_FROZEN_DEFECTS=report. Mutants (the current
// server wrapped in-process) "fix" a registered defect, or break something
// nobody froze. In enforce mode every one of them must fail; in report mode the
// first two must pass and be listed, and the third must still fail.

var upstreamAddr = regexp.MustCompile(`http://127\.0\.0\.1:\d+`)

func frozenControlMutants() (leakFixed, dropFixed, unregistered, identity mutant) {
	leakFixed = mutant{name: "address_leak_rewritten", wrap: func(_ *Fake, next http.Handler) http.Handler {
		return onResponse(next, func(_ *http.Request, c *captured) {
			c.body = upstreamAddr.ReplaceAll(c.body, []byte("http://upstream.internal"))
		})
	}}
	// A panicking handler (which drops the connection) becomes a 500.
	dropFixed = mutant{name: "dropped_connection_becomes_500", wrap: func(_ *Fake, next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if recover() != nil {
					http.Error(w, "internal error", http.StatusInternalServerError)
				}
			}()
			next.ServeHTTP(w, r)
		})
	}}
	unregistered = mutant{name: "unregistered_status_changed", wrap: func(_ *Fake, next http.Handler) http.Handler {
		return onResponse(next, func(r *http.Request, c *captured) {
			if r.URL.Path == "/api/auth/sign-in" {
				c.status = 202
			}
		})
	}}
	identity = mutant{name: "identity", wrap: func(_ *Fake, next http.Handler) http.Handler {
		return onResponse(next, func(*http.Request, *captured) {})
	}}
	return
}

func TestFrozenDefectReportModeControls(t *testing.T) {
	entries, err := readFrozenEntries()
	if err != nil {
		t.Fatal(err)
	}
	byName := map[string]Scenario{}
	for _, s := range scenarios() {
		byName[s.Name] = s
	}
	const (
		registeredGolden   = "account_get_memberships_connection_dropped"
		registeredTest     = "TestTeamsCreateJSONNullBodyAbortsConnection"
		unregisteredGolden = "sign_in_success"
	)
	probe := newFrozenCtx(frozenEnforce, true, entries)
	if _, ok := probe.lookup("golden", registeredGolden); !ok {
		t.Fatalf("%s must be a registered frozen defect", registeredGolden)
	}
	if _, ok := probe.lookup("test", registeredTest); !ok {
		t.Fatalf("%s must be a registered frozen defect", registeredTest)
	}
	if _, ok := probe.lookup("golden", unregisteredGolden); ok {
		t.Fatalf("%s must NOT be registered (it is the unregistered control)", unregisteredGolden)
	}
	leak, drop, unreg, identity := frozenControlMutants()

	goldenRun := func(t *testing.T, m mutant, name string, mode frozenMode) *frozenCtx {
		t.Helper()
		fz := newFrozenCtx(mode, true, entries)
		diffs := scenarioDiffs(t, mutantFactory(m), byName[name])
		if m.name != "identity" && len(diffs) == 0 {
			t.Fatalf("mutant %s did not change %s: the control proves nothing", m.name, name)
		}
		fz.judgeScenario(t, "mutant-"+m.name, name, diffs)
		return fz
	}
	testRun := func(t *testing.T, m mutant, mode frozenMode) (fz *frozenCtx, aborted bool) {
		t.Helper()
		fz = newFrozenCtx(mode, true, entries)
		tg := targetSpec{Name: "mutant-" + m.name, Factory: mutantFactory(m)}
		aborted = runSoft(func() { teamsCreateNullBody(t, tg, fz) })
		return fz, aborted
	}

	t.Run("registered_golden_fixed", func(t *testing.T) {
		if fz := goldenRun(t, leak, registeredGolden, frozenEnforce); len(fz.Failures()) == 0 || len(fz.Rows()) != 0 {
			t.Fatalf("enforce: want failures and no rows, got failures %q rows %v", fz.Failures(), fz.Rows())
		}
		fz := goldenRun(t, leak, registeredGolden, frozenReport)
		rows := fz.Rows()
		if len(fz.Failures()) != 0 || len(rows) != 1 || rows[0].Name != registeredGolden || rows[0].Category != "internal-address-leak,stdlib-text" && rows[0].Category != "internal-address-leak" {
			t.Fatalf("report: want no failure and one row for %s, got failures %q rows %v", registeredGolden, fz.Failures(), rows)
		}
		var out bytes.Buffer
		fz.writeSummary(&out)
		if !strings.Contains(out.String(), "mode=report, not reproduced: 1") || !strings.Contains(out.String(), registeredGolden) {
			t.Fatalf("summary does not list the defect:\n%s", out.String())
		}
	})

	t.Run("registered_test_fixed", func(t *testing.T) {
		fz, aborted := testRun(t, drop, frozenEnforce)
		if !aborted || len(fz.Failures()) == 0 || len(fz.Rows()) != 0 {
			t.Fatalf("enforce: want an aborted test with a failure and no rows, got aborted=%v failures %q rows %v", aborted, fz.Failures(), fz.Rows())
		}
		fz, aborted = testRun(t, drop, frozenReport)
		rows := fz.Rows()
		if !aborted || len(fz.Failures()) != 0 || len(rows) != 1 || rows[0].Name != registeredTest || rows[0].Category != "panic-drops-connection" {
			t.Fatalf("report: want an aborted test, no failure and one row for %s, got aborted=%v failures %q rows %v", registeredTest, aborted, fz.Failures(), rows)
		}
	})

	t.Run("unregistered_scenario_still_fails_in_report_mode", func(t *testing.T) {
		for _, mode := range []frozenMode{frozenEnforce, frozenReport} {
			fz := goldenRun(t, unreg, unregisteredGolden, mode)
			if len(fz.Failures()) == 0 || len(fz.Rows()) != 0 {
				t.Fatalf("%s: want failures and no rows, got failures %q rows %v", mode, fz.Failures(), fz.Rows())
			}
		}
	})

	t.Run("current_server_and_identity_are_clean_in_both_modes", func(t *testing.T) {
		for _, mode := range []frozenMode{frozenEnforce, frozenReport} {
			for _, name := range []string{registeredGolden, unregisteredGolden} {
				if fz := goldenRun(t, identity, name, mode); len(fz.Failures()) != 0 || len(fz.Rows()) != 0 {
					t.Fatalf("%s %s: identity must be clean, got failures %q rows %v", mode, name, fz.Failures(), fz.Rows())
				}
			}
			fz, aborted := testRun(t, identity, mode)
			if aborted || len(fz.Failures()) != 0 || len(fz.Rows()) != 0 {
				t.Fatalf("%s: identity test run must pass cleanly, got aborted=%v failures %q rows %v", mode, aborted, fz.Failures(), fz.Rows())
			}
		}
	})
}

func TestFrozenModeParsing(t *testing.T) {
	for in, want := range map[string]frozenMode{"": frozenEnforce, "enforce": frozenEnforce, "report": frozenReport} {
		if got, err := parseFrozenMode(in); err != nil || got != want {
			t.Errorf("parseFrozenMode(%q) = %v, %v", in, got, err)
		}
	}
	if _, err := parseFrozenMode("lenient"); err == nil {
		t.Error("an unknown mode must be refused")
	}
}

package contract

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
)

// A target is a way to obtain a running server. The scenarios and the
// family-local tests only ever see a Target (a base URL, the server's temporary
// directory); they never know whether the server runs inside the test process
// or as a child process, so the same tests judge the current server, a binary
// built from it, and a candidate implementation.
//
// Contract of TargetKind.Start(t, env):
//
//   - It returns a NEW server instance whose process-scoped state is fresh
//     (planner rooms, device shares, redeem and create rate limiters, recovery
//     limiter). Nothing is shared with any earlier instance.
//   - env is exactly the environment the server must see (SUPABASE_URL,
//     SUPABASE_ANON_KEY, ... and any scenario override). A key present with an
//     empty value is set and empty. Nothing else is inherited, except what the
//     target needs to run (PATH, a temporary directory).
//   - env["TMPDIR"], when present, is the directory the server must use for
//     temporary files (multipart spill); otherwise the target picks one and
//     reports it as Target.TempDir.
//   - The instance is stopped when t finishes (t.Cleanup).
type Target interface {
	Name() string
	BaseURL() string
	// TempDir is the directory the server uses for temporary files.
	TempDir() string
}

// TargetKind starts server instances of one kind.
type TargetKind interface {
	Name() string
	Start(t *testing.T, env map[string]string) Target
}

// TargetFactory starts a target wired to the given upstream fake (its
// EnvMap becomes the instance environment) and registers its own cleanup on t.
type TargetFactory func(t *testing.T, upstream *Fake) Target

// targetSpec is a selected target: a kind and the factory built from it.
type targetSpec struct {
	Name    string
	Kind    TargetKind
	Factory TargetFactory
}

func specOf(kind TargetKind) targetSpec {
	return targetSpec{Name: kind.Name(), Kind: kind, Factory: func(t *testing.T, upstream *Fake) Target {
		t.Helper()
		return kind.Start(t, upstream.EnvMap())
	}}
}

// Target names.
const (
	targetInProcess       = "in-process"
	targetExternalCurrent = "external-current"
	targetCandidate       = "candidate"
)

var (
	selectOnce  sync.Once
	selected    []targetSpec
	selectError error
)

// selectedTargets returns the targets chosen by CONTRACT_TARGET (see README):
// empty or "in-process" (default), "external-current", "candidate" (needs
// CONTRACT_TARGET_BIN), "both" (in-process plus the external binary: the
// candidate when CONTRACT_TARGET_BIN is set, else the current server built from
// ./cmd/server), or a comma separated list of the names above.
func selectedTargets() []targetSpec {
	selectOnce.Do(func() {
		selected, selectError = parseTargets(os.Getenv("CONTRACT_TARGET"), os.Getenv("CONTRACT_TARGET_BIN"))
	})
	if selectError != nil {
		panic(selectError)
	}
	return selected
}

func parseTargets(value, bin string) ([]targetSpec, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		value = targetInProcess
	}
	var names []string
	if value == "both" {
		if bin != "" {
			names = []string{targetInProcess, targetCandidate}
		} else {
			names = []string{targetInProcess, targetExternalCurrent}
		}
	} else {
		names = strings.Split(value, ",")
	}
	var out []targetSpec
	seen := map[string]bool{}
	for _, name := range names {
		name = strings.TrimSpace(name)
		if seen[name] {
			return nil, fmt.Errorf("CONTRACT_TARGET names %q twice", name)
		}
		seen[name] = true
		switch name {
		case targetInProcess:
			out = append(out, specOf(inProcessKind{}))
		case targetExternalCurrent:
			out = append(out, specOf(externalKind{name: name, build: true}))
		case targetCandidate:
			if bin == "" {
				return nil, fmt.Errorf("CONTRACT_TARGET=candidate needs CONTRACT_TARGET_BIN=<path to the server binary>")
			}
			out = append(out, specOf(externalKind{name: name, bin: bin}))
		default:
			return nil, fmt.Errorf("CONTRACT_TARGET: unknown target %q (want in-process, external-current, candidate, both)", name)
		}
	}
	return out, nil
}

// forEachTarget runs body once per selected target, in a sub-test named after
// the target.
func forEachTarget(t *testing.T, body func(t *testing.T, tg targetSpec)) {
	t.Helper()
	for _, tg := range selectedTargets() {
		tg := tg
		t.Run(tg.Name, func(t *testing.T) { body(t, tg) })
	}
}

type httpTarget struct {
	name string
	url  string
	tmp  string
}

func (h httpTarget) Name() string    { return h.name }
func (h httpTarget) BaseURL() string { return h.url }
func (h httpTarget) TempDir() string { return h.tmp }

// StartCurrentTarget starts the current server in-process. The writers and the
// mutant controls always use it: they must never depend on CONTRACT_TARGET.
func StartCurrentTarget(t *testing.T, upstream *Fake) Target {
	t.Helper()
	return inProcessKind{}.Start(t, upstream.EnvMap())
}

// inProcessKind builds the production stack (internal/app.New) in the test
// process and serves it from an httptest server on an ephemeral loopback port.
// Every Start constructs a new app, which owns all process-scoped state, so two
// instances share nothing.
//
// The configuration comes from the given env through config.FromLookup, not
// from the process environment. The one thing still read from the process
// environment is TMPDIR (net/http multipart spill uses os.TempDir on every
// request): when env sets TMPDIR the target uses t.Setenv for it, which is
// process wide for the duration of the test.
type inProcessKind struct{}

func (inProcessKind) Name() string { return targetInProcess }

func (inProcessKind) Start(t *testing.T, env map[string]string) Target {
	t.Helper()
	tmp := os.TempDir()
	if dir, ok := env["TMPDIR"]; ok && dir != "" {
		t.Setenv("TMPDIR", dir)
		tmp = dir
	}
	// The production image has no frontend/dist beside the binary's working
	// directory; model that with a directory that does not exist.
	server := httptest.NewServer(ProductionShapedHandler(t, env, filepath.Join(t.TempDir(), "missing-dist")))
	t.Cleanup(server.Close)
	return httpTarget{name: targetInProcess, url: server.URL, tmp: tmp}
}

// lookupOf is an environment lookup over exactly env.
func lookupOf(env map[string]string) config.Lookup {
	return func(key string) (string, bool) {
		v, ok := env[key]
		return v, ok
	}
}

// ProductionShapedHandler builds the production stack through the same
// constructor cmd/server uses (internal/app.New): router, static fallback and
// CORS, in the order main composes them. The static directory is a parameter
// here (main passes app.DefaultStaticDir, relative to the process working
// directory); main also reads PORT and calls ListenAndServe, which the httptest
// server replaces. The configuration is read from env on every use, exactly as
// the server reads the process environment, so per-scenario environment keeps
// working. The app is closed when the test ends.
func ProductionShapedHandler(t *testing.T, env map[string]string, staticDir string) http.Handler {
	t.Helper()
	server, err := app.New(config.FromLookup(lookupOf(env)), app.Deps{StaticDir: staticDir})
	if err != nil {
		t.Fatalf("construct production stack: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	return server.Handler()
}

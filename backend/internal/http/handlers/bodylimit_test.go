package handlers

import (
	"bytes"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// maxBytesReaderUses returns the positions of every use of net/http's
// MaxBytesReader in one Go source file: a selector on an identifier bound to
// the net/http import under any alias, or a bare identifier when net/http is
// dot-imported. Uses that are not calls (a function value) count too.
func maxBytesReaderUses(fset *token.FileSet, f *ast.File) []token.Pos {
	var names []string
	dot := false
	for _, imp := range f.Imports {
		if path, _ := strconv.Unquote(imp.Path.Value); path != "net/http" {
			continue
		}
		switch {
		case imp.Name == nil:
			names = append(names, "http")
		case imp.Name.Name == ".":
			dot = true
		case imp.Name.Name != "_":
			names = append(names, imp.Name.Name)
		}
	}
	var uses []token.Pos
	ast.Inspect(f, func(n ast.Node) bool {
		switch x := n.(type) {
		case *ast.SelectorExpr:
			if id, ok := x.X.(*ast.Ident); ok && x.Sel.Name == "MaxBytesReader" && slices.Contains(names, id.Name) {
				uses = append(uses, x.Pos())
			}
		case *ast.Ident:
			if dot && x.Name == "MaxBytesReader" && x.Obj == nil {
				uses = append(uses, x.Pos())
			}
		}
		return true
	})
	return uses
}

func TestMaxBytesReaderUseFinderSeesAliasesAndDotImports(t *testing.T) {
	for name, src := range map[string]string{
		"plain":  `package p; import "net/http"; var _ = http.MaxBytesReader`,
		"alias":  `package p; import h "net/http"; func f() { h.MaxBytesReader(nil, nil, 1) }`,
		"dot":    `package p; import . "net/http"; func f() { MaxBytesReader(nil, nil, 1) }`,
		"nested": `package p; import nh "net/http"; func f() { go func() { _ = func() { nh.MaxBytesReader(nil, nil, 1) } }() }`,
	} {
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, name+".go", src, 0)
		if err != nil {
			t.Fatal(err)
		}
		if got := len(maxBytesReaderUses(fset, f)); got != 1 {
			t.Errorf("%s: %d uses found, want 1", name, got)
		}
	}
	for name, src := range map[string]string{
		"other package":  `package p; import "io"; func f() { io.MaxBytesReader() }`,
		"local value":    `package p; import "net/http"; type T struct{}; func (T) MaxBytesReader() {}; func f(x T) { x.MaxBytesReader(); _ = http.StatusOK }`,
		"local dot-less": `package p; func MaxBytesReader() {}; func f() { MaxBytesReader() }`,
	} {
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, name+".go", src, 0)
		if err != nil {
			t.Fatal(err)
		}
		if got := len(maxBytesReaderUses(fset, f)); got != 0 {
			t.Errorf("%s: %d uses found, want 0", name, got)
		}
	}
}

// TestBodyLimitsGoThroughLimitBody: no non-test Go file under backend/internal
// or backend/cmd may use net/http's MaxBytesReader (under any import alias),
// except the single call inside limitBody in bodylimit.go.
func TestBodyLimitsGoThroughLimitBody(t *testing.T) {
	allowed, err := filepath.Abs("bodylimit.go")
	if err != nil {
		t.Fatal(err)
	}
	allowedUses := 0
	scanned := 0
	for _, root := range []string{"../../../internal", "../../../cmd"} {
		err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, path, nil, 0)
			if err != nil {
				return err
			}
			scanned++
			abs, _ := filepath.Abs(path)
			for _, pos := range maxBytesReaderUses(fset, f) {
				if abs == allowed {
					allowedUses++
					continue
				}
				t.Errorf("%s uses net/http MaxBytesReader directly; use limitBody", fset.Position(pos))
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if scanned < 20 {
		t.Fatalf("only %d files scanned; the walk is not seeing the tree", scanned)
	}
	if allowedUses != 1 {
		t.Fatalf("bodylimit.go has %d uses of MaxBytesReader, want exactly 1 (the one in limitBody)", allowedUses)
	}
}

// wrapped is the smallest wrapping writer: it forwards everything and exposes
// Unwrap, as the request-metrics writer does.
type wrapped struct{ http.ResponseWriter }

func (w wrapped) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// TestLimitBodySmokeOverAWrappedWriter: a body over its limit
// is refused with the handler's own 413 even though the writer is wrapped. With
// a plain http.MaxBytesReader on the wrapper, the connection is not closed
// cleanly and the client can see a reset instead. That failure is timing
// dependent, so this test PASSES EVEN WHEN limitBody DOES NOT UNWRAP: it is only
// a smoke test of the refusal path. The deterministic test is
// TestLimitBodyMarksTheConnectionForClosingBehindAWrappedWriter; the end-to-end coverage is the contract scenarios with 4 MiB bodies (for example
// imports_instructor_plan_put_body_4mib), which failed repeatedly before
// limitBody existed.
func TestLimitBodySmokeOverAWrappedWriter(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var v map[string]string
		if err := json.NewDecoder(limitBody(w, r.Body, 3<<20)).Decode(&v); err != nil {
			http.Error(w, "too large", http.StatusRequestEntityTooLarge)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { handler(wrapped{w}, r) }))
	defer srv.Close()
	body := append(append([]byte(`{"x":"`), bytes.Repeat([]byte("a"), 4<<20)...), `"}`...)
	for i := 0; i < 20; i++ {
		resp, err := http.Post(srv.URL, "application/octet-stream", bytes.NewReader(body))
		if err != nil {
			t.Fatalf("attempt %d: %v", i, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusRequestEntityTooLarge {
			t.Fatalf("attempt %d: status %d", i, resp.StatusCode)
		}
	}
}

// TestLimitBodyMarksTheConnectionForClosingBehindAWrappedWriter is the
// deterministic check that limitBody reaches the writer net/http made. When
// maxBytesReader hits its limit it calls the unexported method requestTooLarge
// on the writer it was given; a type outside net/http cannot implement that
// method (unexported method names are package-qualified), so a fake writer
// cannot observe the call. The observable effect is on the wire instead: the
// server then closes the connection after the reply and says so with
// "Connection: close" (the client reports it as Response.Close and drops the header). The body is small (2 KiB, far below the amount net/http
// would discard to keep a connection alive), so without the limit being
// reported to the real writer the connection stays open and the header is
// absent. Both assertions are therefore exact, not timing dependent.
func TestLimitBodyMarksTheConnectionForClosingBehindAWrappedWriter(t *testing.T) {
	post := func(t *testing.T, limit func(w http.ResponseWriter, r *http.Request) io.ReadCloser) *http.Response {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ww := wrapped{wrapped{w}} // two layers: the whole chain must be walked
			if _, err := io.Copy(io.Discard, limit(ww, r)); err == nil {
				t.Error("the body was not refused")
			}
			http.Error(ww, "too large", http.StatusRequestEntityTooLarge)
		}))
		t.Cleanup(srv.Close)
		resp, err := http.Post(srv.URL, "application/octet-stream", bytes.NewReader(bytes.Repeat([]byte("a"), 2048)))
		if err != nil {
			t.Fatal(err)
		}
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusRequestEntityTooLarge {
			t.Fatalf("status %d", resp.StatusCode)
		}
		return resp
	}

	// Control: net/http's own MaxBytesReader straight on the wrapped writer
	// does not mark the connection, which is what limitBody exists to prevent.
	// If this ever starts closing, the test below no longer proves anything.
	resp := post(t, func(w http.ResponseWriter, r *http.Request) io.ReadCloser {
		return http.MaxBytesReader(w, r.Body, 1024)
	})
	if resp.Close {
		t.Fatal("control: a MaxBytesReader on a wrapped writer unexpectedly closes the connection; the premise of limitBody changed")
	}

	resp = post(t, func(w http.ResponseWriter, r *http.Request) io.ReadCloser { return limitBody(w, r.Body, 1024) })
	if !resp.Close {
		t.Fatalf("limitBody over a wrapped writer did not make the server close the connection (Response.Close=%v)", resp.Close)
	}
}

package handlers

import (
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"
)

// Handlers read path parameters only through internal/http/routeparams, so a
// router swap touches the seam and router.go and nothing else.
func TestHandlersDoNotImportGorillaMux(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil || len(files) == 0 {
		t.Fatalf("no handler files found: %v", err)
	}
	fset := token.NewFileSet()
	for _, name := range files {
		file, err := parser.ParseFile(fset, name, nil, parser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		for _, spec := range file.Imports {
			if strings.Contains(spec.Path.Value, "gorilla/mux") {
				t.Errorf("%s imports %s; use internal/http/routeparams", name, spec.Path.Value)
			}
		}
	}
}

package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func serve(t *testing.T, stack string) (int, string, string) {
	t.Helper()
	h, closeAll, line, err := build(stack)
	if err != nil {
		t.Fatalf("build(%q): %v", stack, err)
	}
	defer closeAll()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health?include=data-version", nil))
	if rec.Header().Get("X-Data-Version") != "2" {
		t.Errorf("stack %q did not load the current API", stack)
	}
	blocked := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/sign-in", nil)
	req.Header.Set("Origin", "https://outside.example.invalid")
	h.ServeHTTP(blocked, req)
	if blocked.Code != http.StatusForbidden {
		t.Errorf("stack %q accepted an external origin", stack)
	}
	return rec.Code, rec.Body.String(), line
}

// The default and "legacy" are the legacy router; "candidate" names itself with
// the owner counts and the framework owns all 180 route pairs.
// Both answer the same health body, so only the mounting differs.
func TestBuildNamesTheStackThatServes(t *testing.T) {
	t.Setenv("DATA_VERSION", "")
	var bodies []string
	for stack, want := range map[string]string{
		"":          "instructor-qa: stack=legacy",
		"legacy":    "instructor-qa: stack=legacy",
		"candidate": "instructor-qa: stack=candidate routes owned by framework=180 legacy=0",
	} {
		code, body, line := serve(t, stack)
		if line != want {
			t.Errorf("stack %q: line %q, want %q", stack, line, want)
		}
		if code != http.StatusOK {
			t.Errorf("stack %q: health %d", stack, code)
		}
		bodies = append(bodies, body)
	}
	for _, b := range bodies[1:] {
		if b != bodies[0] {
			t.Errorf("health bodies differ between stacks: %q vs %q", bodies[0], b)
		}
	}
}

func TestBuildRejectsUnknownStack(t *testing.T) {
	for _, stack := range []string{"Candidate", "framework", " legacy"} {
		if _, _, _, err := build(stack); err == nil || !strings.Contains(err.Error(), "QA_STACK") {
			t.Errorf("stack %q: err %v, want a QA_STACK error", stack, err)
		}
	}
}

func TestBuildRejectsObsoleteDataVersion(t *testing.T) {
	t.Setenv("DATA_VERSION", "1")
	for _, stack := range []string{"legacy", "candidate"} {
		if _, closeAll, _, err := build(stack); err == nil {
			closeAll()
			t.Errorf("stack %q accepted an obsolete API version", stack)
		}
	}
}

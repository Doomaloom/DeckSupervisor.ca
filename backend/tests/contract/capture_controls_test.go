package contract

import "testing"

// Controls for body capture: a value is found by pointer or regexp, must have
// its shape, and a malformed or missing value is reported, never accepted.

func TestCaptureByPointerAndRegexp(t *testing.T) {
	body := []byte(`{"participantId":"ABCDEFGHJKLMNPQR","session":{"code":"AB23CD","list":[{"id":"x"}]}}`)
	vars := map[string]string{}
	problems := applyCaptures(map[string]BodyCapture{
		"CODE": {Pointer: "/session/code", Shape: "share-code"},
		"HOST": {Pointer: "/participantId", Shape: "participant-id"},
		"VIA":  {Regexp: `"code":"([^"]+)"`, Shape: "share-code"},
	}, body, vars, false)
	if len(problems) != 0 {
		t.Fatalf("unexpected problems: %q", problems)
	}
	if vars["CODE"] != "AB23CD" || vars["HOST"] != "ABCDEFGHJKLMNPQR" || vars["VIA"] != "AB23CD" {
		t.Fatalf("captured %v", vars)
	}
	derived := map[string]string{"CODE": "AB23CD"}
	applyDerived(map[string]Derive{"CODE_LC": {From: "CODE", Op: "lower"}}, derived)
	if derived["CODE_LC"] != "ab23cd" {
		t.Fatalf("derived %v", derived)
	}
}

func TestCaptureRejectsWrongShape(t *testing.T) {
	for name, body := range map[string]string{
		"too short":        `{"session":{"code":"AB23C"}}`,
		"too long":         `{"session":{"code":"AB23CDE"}}`,
		"lower case":       `{"session":{"code":"ab23cd"}}`,
		"outside alphabet": `{"session":{"code":"AB01CD"}}`,
		"padded":           `{"session":{"code":" AB23CD"}}`,
		"not a string":     `{"session":{"code":123456}}`,
	} {
		vars := map[string]string{}
		problems := applyCaptures(map[string]BodyCapture{"CODE": {Pointer: "/session/code", Shape: "share-code"}}, []byte(body), vars, true)
		if len(problems) != 1 || vars["CODE"] != "" {
			t.Errorf("%s: want one problem and no value, got %q and %v", name, problems, vars)
		}
	}
}

func TestCaptureMissingValue(t *testing.T) {
	cap := map[string]BodyCapture{"CODE": {Pointer: "/session/code", Shape: "share-code"}}
	for _, body := range []string{`{}`, `not json`, `{"session":null}`, ``} {
		if p := applyCaptures(cap, []byte(body), map[string]string{}, false); len(p) != 1 {
			t.Errorf("a step that cannot capture must be reported for %q, got %q", body, p)
		}
		if p := applyCaptures(cap, []byte(body), map[string]string{}, true); len(p) != 0 {
			t.Errorf("the final request may lack the value (%q): the golden then fails on the placeholder, got %q", body, p)
		}
	}
}

func TestCaptureDefinitionErrors(t *testing.T) {
	for name, c := range map[string]BodyCapture{
		"unknown shape": {Pointer: "/a", Shape: "nope"},
		"both":          {Pointer: "/a", Regexp: `(a)`, Shape: "share-code"},
		"neither":       {Shape: "share-code"},
		"no group":      {Regexp: `a`, Shape: "share-code"},
		"two groups":    {Regexp: `(a)(b)`, Shape: "share-code"},
	} {
		if p := applyCaptures(map[string]BodyCapture{"X": c}, []byte(`{"a":"AB23CD"}`), map[string]string{}, true); len(p) != 1 {
			t.Errorf("%s: want one problem, got %q", name, p)
		}
	}
}

// A wrong-shaped captured value on the final request is a difference in the
// comparison, not a silent pass.
func TestCompareReportsCaptureProblems(t *testing.T) {
	got := controlObserved()
	got.Problems = []string{`capture CODE: captured value "x" does not have shape share-code`}
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "does not have shape share-code")
}

package contract

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// These are negative controls for the comparer itself: each deliberately
// different response must be reported, by name. They stay committed so a
// weakened comparer cannot silently make a candidate look equal.

func controlGolden() Golden {
	return Golden{
		Status:  200,
		Headers: map[string][]string{"Content-Type": {"application/json"}},
		SetCookies: []string{
			"a=1; Path=/; HttpOnly; SameSite=Lax",
		},
		Body:     `{"status":"ok"}`,
		Upstream: []UpstreamOp{{Method: "GET", Path: "/auth/v1/user", APIKey: "anon", Bearer: "user"}},
	}
}

func controlObserved() Observed {
	h := http.Header{}
	h.Set("Content-Type", "application/json")
	h.Add("Set-Cookie", "a=1; Path=/; HttpOnly; SameSite=Lax")
	return Observed{
		Status: 200, Header: h, Body: []byte(`{"status":"ok"}`),
		Upstream: []UpstreamOp{{Method: "GET", Path: "/auth/v1/user", APIKey: "anon", Bearer: "user"}},
	}
}

func expectDiff(t *testing.T, diffs []string, substr string) {
	t.Helper()
	for _, d := range diffs {
		if strings.Contains(d, substr) {
			return
		}
	}
	t.Fatalf("expected a difference mentioning %q, got %q", substr, diffs)
}

func TestComparerAcceptsIdenticalResponse(t *testing.T) {
	if diffs := Compare(controlGolden(), Ctx{}, controlObserved()); len(diffs) != 0 {
		t.Fatalf("identical response reported as different: %q", diffs)
	}
}

func TestComparerReportsStatusDifference(t *testing.T) {
	got := controlObserved()
	got.Status = 201
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "status: want 200, got 201")
}

func TestComparerReportsOneExtraBodyByte(t *testing.T) {
	got := controlObserved()
	got.Body = append(got.Body, '\n')
	diffs := Compare(controlGolden(), Ctx{}, got)
	expectDiff(t, diffs, "body:")
	expectDiff(t, diffs, "1 extra byte")
}

func TestComparerReportsDifferentBodyByte(t *testing.T) {
	got := controlObserved()
	got.Body = []byte(`{"status":"0k"}`)
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "first difference at byte 11")
}

func TestComparerReportsMissingCookieAttribute(t *testing.T) {
	got := controlObserved()
	got.Header.Set("Set-Cookie", "a=1; Path=/; HttpOnly")
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "Set-Cookie[0]")
}

func TestComparerReportsMissingAndExtraCookies(t *testing.T) {
	got := controlObserved()
	got.Header.Del("Set-Cookie")
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "Set-Cookie: want 1 value(s)")

	got = controlObserved()
	got.Header.Add("Set-Cookie", "b=2")
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "Set-Cookie: want 1 value(s)")
}

func TestComparerReportsCookieOrder(t *testing.T) {
	want := controlGolden()
	want.SetCookies = []string{"a=1", "b=2"}
	got := controlObserved()
	got.Header.Del("Set-Cookie")
	got.Header.Add("Set-Cookie", "b=2")
	got.Header.Add("Set-Cookie", "a=1")
	diffs := Compare(want, Ctx{}, got)
	expectDiff(t, diffs, "Set-Cookie[0]")
	expectDiff(t, diffs, "Set-Cookie[1]")
}

func TestComparerReportsMissingUpstreamOperation(t *testing.T) {
	got := controlObserved()
	got.Upstream = nil
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "missing upstream operation: GET /auth/v1/user")
}

func TestComparerReportsUnexpectedUpstreamOperation(t *testing.T) {
	got := controlObserved()
	got.Upstream = append(got.Upstream, UpstreamOp{Method: "POST", Path: "/auth/v1/logout", Query: "scope=local", APIKey: "anon", Bearer: "user"})
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "unexpected upstream operation: POST /auth/v1/logout?scope=local")
}

func TestComparerReportsUpstreamCredentialClass(t *testing.T) {
	got := controlObserved()
	got.Upstream[0].Bearer = "service"
	diffs := Compare(controlGolden(), Ctx{}, got)
	expectDiff(t, diffs, "missing upstream operation")
	expectDiff(t, diffs, "unexpected upstream operation")
}

func TestComparerReportsNamedHeaderDifferences(t *testing.T) {
	got := controlObserved()
	got.Header.Set("Content-Type", "application/json; charset=utf-8")
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "header Content-Type[0]")

	got = controlObserved()
	got.Header.Set("Cache-Control", "no-store")
	expectDiff(t, Compare(controlGolden(), Ctx{}, got), "header Cache-Control: want 0")
}

// Generated-field allowlist: shape and window are enforced, not skipped.
func TestComparerChecksGeneratedFieldsByShape(t *testing.T) {
	rules := map[string]GenRule{"tok": HexString(8), "exp": ExpiresBetween(time.Hour, time.Hour)}
	want := controlGolden()
	want.Body = `{"token":"{{GEN:tok}}"}`
	got := controlObserved()
	got.Body = []byte(`{"token":"0123abcd"}`)
	if diffs := Compare(want, Ctx{Rules: rules}, got); len(diffs) != 0 {
		t.Fatalf("well-shaped generated value rejected: %q", diffs)
	}
	got.Body = []byte(`{"token":"0123abc"}`)
	expectDiff(t, Compare(want, Ctx{Rules: rules}, got), "body:")
	got.Body = []byte(`{"token":"0123abcdX"}`)
	expectDiff(t, Compare(want, Ctx{Rules: rules}, got), "body:")

	want.SetCookies = []string{"a=1; Expires={{GEN:exp}}"}
	now := time.Now()
	window := Window{Start: now, End: now}
	got = controlObserved()
	got.Header.Set("Set-Cookie", "a=1; Expires="+now.Add(time.Hour).UTC().Format(http.TimeFormat))
	got.Body = []byte(`{"token":"0123abcd"}`)
	if diffs := Compare(want, Ctx{Rules: rules, Window: window}, got); len(diffs) != 0 {
		t.Fatalf("in-window expiry rejected: %q", diffs)
	}
	got.Header.Set("Set-Cookie", "a=1; Expires="+now.Add(48*time.Hour).UTC().Format(http.TimeFormat))
	expectDiff(t, Compare(want, Ctx{Rules: rules, Window: window}, got), "failed its check")
}

func TestComparerRejectsGeneratedPlaceholderWithoutAllowlist(t *testing.T) {
	want := controlGolden()
	want.Body = `{{GEN:surprise}}`
	expectDiff(t, Compare(want, Ctx{}, controlObserved()), "allowlists no such generated field")
}

type recordingT struct{ errors []string }

func (r *recordingT) Errorf(format string, args ...any) {
	r.errors = append(r.errors, fmt.Sprintf(format, args...))
}

// The fake must refuse calls nobody expected, and record only credential classes.
func TestFakeFailsOnUnexpectedUpstreamCall(t *testing.T) {
	rec := &recordingT{}
	f := &Fake{t: rec, routes: map[string]http.HandlerFunc{}}
	srv := httptest.NewServer(http.HandlerFunc(f.serve))
	defer srv.Close()

	req, _ := http.NewRequest("GET", srv.URL+"/rest/v1/profiles?select=id", nil)
	req.Header.Set("apikey", fakeAnonKey)
	req.Header.Set("Authorization", "Bearer some-user-token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotImplemented {
		t.Fatalf("unexpected call answered %d, want 501", resp.StatusCode)
	}
	if len(rec.errors) != 1 || !strings.Contains(rec.errors[0], "unexpected upstream call: GET /rest/v1/profiles?select=id [apikey=anon bearer=user]") {
		t.Fatalf("unexpected call must fail the test with its description, got %q", rec.errors)
	}
	ops := f.Ops()
	if len(ops) != 1 || strings.Contains(ops[0].String(), "some-user-token") {
		t.Fatalf("op must be recorded by credential class only: %v", ops)
	}
}

func TestFakeClassifiesCredentials(t *testing.T) {
	if classifyKey("") != "none" || classifyKey(fakeAnonKey) != "anon" || classifyKey(fakeServiceKey) != "service" || classifyKey("x") != "other" {
		t.Fatal("apikey classification changed")
	}
	if classifyBearer("") != "none" || classifyBearer("Bearer "+fakeAnonKey) != "anon" || classifyBearer("Bearer "+fakeServiceKey) != "service" || classifyBearer("Bearer abc") != "user" {
		t.Fatal("bearer classification changed")
	}
}

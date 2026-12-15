package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"testing"
)

type countsCaller struct {
	name  string
	body  map[string]any
	calls int
}

func (c *countsCaller) RPC(_ context.Context, name string, body any, out any) error {
	c.name = name
	c.body = body.(map[string]any)
	c.calls++
	if p, ok := out.(*int); ok {
		*p = 4
	}
	if p, ok := out.(*json.RawMessage); ok {
		*p = json.RawMessage(`{"revision":0,"counts":[]}`)
	}
	return nil
}
func (*countsCaller) Get(context.Context, string, url.Values, any) error { panic("unexpected") }
func TestReportCardCountsAreOneAtomicRPC(t *testing.T) {
	c := &countsCaller{}
	rev, count := 3, 7
	got, err := ReplaceReportCardCounts(context.Background(), c, "session", ReportCardCountsInput{ExpectedRevision: &rev, Counts: []ReportCardCount{{SessionInstructorID: "entry", Count: &count}}})
	if err != nil || got != 4 || c.calls != 1 || c.name != "replace_report_card_counts" {
		t.Fatalf("%d %v %#v", got, err, c)
	}
	rows := c.body["p_counts"].([]map[string]any)
	if rows[0]["session_instructor_id"] != "entry" || rows[0]["count"] != 7 {
		t.Fatal(rows)
	}
}
func TestReportCardCountsRejectInvalidBeforeRPC(t *testing.T) {
	c := &countsCaller{}
	rev, count := -1, 1001
	_, err := ReplaceReportCardCounts(context.Background(), c, "s", ReportCardCountsInput{ExpectedRevision: &rev, Counts: []ReportCardCount{{SessionInstructorID: "entry", Count: &count}}})
	if err != ErrInvalid || c.calls != 0 {
		t.Fatalf("%v %d", err, c.calls)
	}
}

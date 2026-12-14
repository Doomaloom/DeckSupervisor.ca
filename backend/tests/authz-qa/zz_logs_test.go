package authzqa

import (
	"log"
	"strings"
	"testing"
)

// Runs last (file name order): everything the servers, the stand-in and the
// provider wrote to the captured logs during the whole run is scanned for
// synthetic private markers.
func TestNoPrivateDataInLogs(t *testing.T) {
	need(t)
	logs := W.logs.String()
	if !strings.Contains(logs, "data mode: new schema") {
		t.Fatalf("the mode line was not captured; the scan would prove nothing: %q", logs)
	}
	markers := []string{"@example.test", "@example.invalid", password, W.anon, W.service, W.ctl,
		"Staff One", "Staff Two", "Staff Three", "Staff Four", "Staff Five", "Synthetic Lookup Team", "Synthetic", "S-00"}
	for _, id := range W.accounts {
		markers = append(markers, id)
	}
	secretMu.Lock()
	n := len(secrets)
	for s := range secrets {
		markers = append(markers, s)
	}
	secretMu.Unlock()
	if n < 4 {
		t.Fatalf("only %d tokens were recorded; the scan would prove nothing", n)
	}
	for _, m := range leaks(logs, markers) {
		t.Errorf("the logs contain a private marker (%d bytes: %q...)", len(m), m[:min(len(m), 6)])
	}
	t.Logf("scanned %d bytes of logs for %d markers (%d recorded tokens)", len(logs), len(markers), n)
}

// leaks is the scanner: the markers that occur in the logs.
func leaks(logs string, markers []string) []string {
	var out []string
	for _, m := range markers {
		if m != "" && strings.Contains(logs, m) {
			out = append(out, m)
		}
	}
	return out
}

// Positive control: the scanner that gives the run its clean result does detect
// a deliberately leaked email, token and password, and says nothing about clean text.
func TestLogScannerDetectsPlantedLeaks(t *testing.T) {
	markers := []string{email("admin"), "eyJhbGciOiJIUzI1NiJ9.payload.sig", password}
	var buf syncBuf
	l := log.New(&buf, "", 0)
	l.Printf("data mode: new schema")
	if got := leaks(buf.String(), markers); len(got) != 0 {
		t.Fatalf("false positive: %v", got)
	}
	l.Printf("lookup for %s", email("admin"))
	l.Printf("token %s", "eyJhbGciOiJIUzI1NiJ9.payload.sig")
	l.Printf("password %s", password)
	if got := leaks(buf.String(), markers); len(got) != 3 {
		t.Fatalf("planted leaks detected: %v", got)
	}
}

package candidate

import (
	"context"
	"log/slog"
	"strings"
	"testing"
)

// TestRequestLineRedaction pins the debug request line rewrite: every path
// shape (spaces, tabs, newlines, query strings, encoded bytes) is replaced and
// messages that are not request lines are left alone.
func TestRequestLineRedaction(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"GET /api/teams/SECRET 404", "GET [path] 404"},
		{"POST /a%20b/SECRET 200", "POST [path] 200"},
		{"GET /a b/SECRET 200", "GET [path] 200"},
		{"GET /a\tb/SECRET 200", "GET [path] 200"},
		{"GET /a\nSECRET 200", "GET [path] 200"},
		{"GET /a\r\nSECRET\n 200", "GET [path] 200"},
		{"GET /a?token=SECRET&x=1 301", "GET [path] 301"},
		{"GET /a 404 SECRET 200", "GET [path] 200"},
		{"DELETE / 204", "DELETE [path] 204"},
		{"GET /é€/SECRET 500", "GET [path] 500"},
		{"GET /a%2Fb 200", "GET [path] 200"},
		// not request lines: unchanged
		{"server started", "server started"},
		{"GET nothing 200", "GET nothing 200"},
		{"GET /a no status", "GET /a no status"},
		{"get /a 200", "get /a 200"},
		{"GET /a 20", "GET /a 20"},
		{"", ""},
	} {
		var out syncBuffer
		l := NewLogger(&out, slog.LevelDebug)
		l.Log(context.Background(), slog.LevelDebug, tc.in)
		got := out.String()
		if strings.Contains(tc.in, "SECRET") && strings.Contains(tc.want, "[path]") && strings.Contains(got, "SECRET") {
			t.Errorf("%q leaked: %q", tc.in, got)
		}
		if !strings.Contains(got, "msg="+quoteIfNeeded(tc.want)) {
			t.Errorf("%q: log line %q does not carry message %q", tc.in, got, tc.want)
		}
	}
}

func quoteIfNeeded(s string) string {
	var out syncBuffer
	slog.New(slog.NewTextHandler(&out, &slog.HandlerOptions{ReplaceAttr: func(_ []string, a slog.Attr) slog.Attr {
		if a.Key == slog.TimeKey || a.Key == slog.LevelKey {
			return slog.Attr{}
		}
		return a
	}})).Info(s)
	return strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(out.String()), "msg="), "")
}

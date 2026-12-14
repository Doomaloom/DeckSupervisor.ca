package candidate

import (
	"context"
	"io"
	"log/slog"
	"regexp"
)

// NewLogger returns the logger the candidate gives the framework: text records
// at level and above, with every request-derived value removed. The framework
// logs the request path (a secret for planner share codes, device share ids
// and similar) in its per-request debug line and in the "path" attribute of an
// error report. Both are replaced here, and the other attributes the
// framework attaches (method, location, stack, error type) carry no request
// data.
func NewLogger(w io.Writer, level slog.Level) *slog.Logger {
	return slog.New(redact{slog.NewTextHandler(w, &slog.HandlerOptions{Level: level})})
}

var requestLine = regexp.MustCompile(`(?s)^([A-Z]+) /.*( \d{3})$`)

type redact struct{ slog.Handler }

func (h redact) Handle(ctx context.Context, r slog.Record) error {
	if m := requestLine.FindStringSubmatch(r.Message); m != nil {
		r.Message = m[1] + " [path]" + m[2]
	}
	var attrs []slog.Attr
	r.Attrs(func(a slog.Attr) bool {
		switch a.Key {
		case "path", "url", "uri", "query":
			a.Value = slog.StringValue("[redacted]")
		}
		attrs = append(attrs, a)
		return true
	})
	nr := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	nr.AddAttrs(attrs...)
	return h.Handler.Handle(ctx, nr)
}

func (h redact) WithAttrs(a []slog.Attr) slog.Handler { return redact{h.Handler.WithAttrs(a)} }
func (h redact) WithGroup(n string) slog.Handler      { return redact{h.Handler.WithGroup(n)} }

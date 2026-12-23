package config

import (
	"fmt"
	"io"
)

// Redacted is what values holding credentials print as.
const Redacted = "[REDACTED]"

// Config holds API keys, a pepper and a recovery key. Whatever verb or encoder a
// caller uses, it prints as Redacted so logging a Config cannot leak them.

// Format implements fmt.Formatter for every verb (%v, %+v, %#v, %s, %q, %x ...).
func (Config) Format(f fmt.State, _ rune) { _, _ = io.WriteString(f, "config.Config{"+Redacted+"}") }

// String implements fmt.Stringer.
func (Config) String() string { return "config.Config{" + Redacted + "}" }

// GoString implements fmt.GoStringer.
func (Config) GoString() string { return "config.Config{" + Redacted + "}" }

// MarshalJSON implements json.Marshaler.
func (Config) MarshalJSON() ([]byte, error) { return []byte(`"` + Redacted + `"`), nil }

// Format implements fmt.Formatter; the wrapped Config is never printed.
func (staticSource) Format(f fmt.State, _ rune) {
	_, _ = io.WriteString(f, "config.staticSource{"+Redacted+"}")
}

// String implements fmt.Stringer.
func (staticSource) String() string { return "config.staticSource{" + Redacted + "}" }

// GoString implements fmt.GoStringer.
func (staticSource) GoString() string { return "config.staticSource{" + Redacted + "}" }

// MarshalJSON implements json.Marshaler.
func (staticSource) MarshalJSON() ([]byte, error) { return []byte(`"` + Redacted + `"`), nil }

// SessionSettings contains the decoded session key.
func (m SessionSettings) Format(f fmt.State, _ rune) { _, _ = io.WriteString(f, m.String()) }
func (SessionSettings) String() string               { return "config.SessionSettings{" + Redacted + "}" }
func (m SessionSettings) GoString() string           { return m.String() }
func (SessionSettings) MarshalJSON() ([]byte, error) { return []byte(`"` + Redacted + `"`), nil }

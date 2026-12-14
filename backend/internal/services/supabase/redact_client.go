package supabase

import (
	"fmt"
	"io"

	"cob-aquatics/internal/config"
)

// Client stores credentials. Whatever verb or encoder a caller uses, it prints as
// config.Redacted so logging one cannot leak them.

// Format implements fmt.Formatter for every verb.
func (Client) Format(f fmt.State, _ rune) {
	_, _ = io.WriteString(f, "supabase.Client{"+config.Redacted+"}")
}

// String implements fmt.Stringer.
func (Client) String() string { return "supabase.Client{" + config.Redacted + "}" }

// GoString implements fmt.GoStringer.
func (Client) GoString() string { return "supabase.Client{" + config.Redacted + "}" }

// MarshalJSON implements json.Marshaler.
func (Client) MarshalJSON() ([]byte, error) { return []byte(`"` + config.Redacted + `"`), nil }

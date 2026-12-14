package supabase

import (
	"fmt"
	"io"

	"cob-aquatics/internal/config"
)

// Factory stores credentials. Whatever verb or encoder a caller uses, it prints as
// config.Redacted so logging one cannot leak them.

// Format implements fmt.Formatter for every verb.
func (Factory) Format(f fmt.State, _ rune) {
	_, _ = io.WriteString(f, "supabase.Factory{"+config.Redacted+"}")
}

// String implements fmt.Stringer.
func (Factory) String() string { return "supabase.Factory{" + config.Redacted + "}" }

// GoString implements fmt.GoStringer.
func (Factory) GoString() string { return "supabase.Factory{" + config.Redacted + "}" }

// MarshalJSON implements json.Marshaler.
func (Factory) MarshalJSON() ([]byte, error) { return []byte(`"` + config.Redacted + `"`), nil }

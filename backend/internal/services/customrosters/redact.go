package customrosters

import (
	"fmt"
	"io"

	"cob-aquatics/internal/config"
)

// Service stores credentials. Whatever verb or encoder a caller uses, it prints as
// config.Redacted so logging one cannot leak them.

// Format implements fmt.Formatter for every verb.
func (Service) Format(f fmt.State, _ rune) {
	_, _ = io.WriteString(f, "customrosters.Service{"+config.Redacted+"}")
}

// String implements fmt.Stringer.
func (Service) String() string { return "customrosters.Service{" + config.Redacted + "}" }

// GoString implements fmt.GoStringer.
func (Service) GoString() string { return "customrosters.Service{" + config.Redacted + "}" }

// MarshalJSON implements json.Marshaler.
func (Service) MarshalJSON() ([]byte, error) { return []byte(`"` + config.Redacted + `"`), nil }

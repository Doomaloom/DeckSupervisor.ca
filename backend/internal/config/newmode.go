package config

import (
	"encoding/base64"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Settings of the new-schema mode (M5-9). In the default mode none of them is
// read. DATA_VERSION selects the mode once, at start-up.
const (
	EnvDataVersion      = "DATA_VERSION"
	EnvAllowedOrigins   = "ALLOWED_ORIGINS"
	EnvSessionKey       = "SESSION_ENVELOPE_KEY"
	EnvSessionIdle      = "SESSION_IDLE_TIMEOUT"
	EnvSessionAbsolute  = "SESSION_ABSOLUTE_TIMEOUT"
	DefaultSessionIdle  = 10 * time.Minute
	DefaultSessionAbs   = 12 * time.Hour
	maxSessionAbsolute  = 30 * 24 * time.Hour
	minSessionTimeout   = time.Second
	sessionKeyByteCount = 32
)

type rawNewMode struct{ version, origins, key, idle, absolute string }

func loadRawNewMode(get func(string) string) rawNewMode {
	return rawNewMode{get(EnvDataVersion), get(EnvAllowedOrigins), get(EnvSessionKey), get(EnvSessionIdle), get(EnvSessionAbsolute)}
}

// NewMode is the validated configuration of the new-schema mode.
type NewMode struct {
	Enabled        bool
	AllowedOrigins []string // exact origins, normalised
	SessionKey     []byte
	Idle, Absolute time.Duration
}

// NewMode validates the mode settings. DATA_VERSION empty or "1" is the legacy
// mode (Enabled false, nothing else read); "2" is the new mode and then
// requires every other setting to be valid; anything else is an error.
func (c Config) NewMode() (NewMode, error) {
	r := c.newMode
	switch r.version {
	case "", "1":
		return NewMode{}, nil
	case "2":
	default:
		return NewMode{}, fmt.Errorf("%s must be empty, 1 or 2", EnvDataVersion)
	}
	m := NewMode{Enabled: true, Idle: DefaultSessionIdle, Absolute: DefaultSessionAbs}
	origins, err := ParseOrigins(r.origins)
	if err != nil {
		return NewMode{}, fmt.Errorf("%s: %w", EnvAllowedOrigins, err)
	}
	m.AllowedOrigins = origins
	key, err := base64.StdEncoding.DecodeString(r.key)
	if err != nil || len(key) != sessionKeyByteCount {
		return NewMode{}, fmt.Errorf("%s must be %d random bytes, base64", EnvSessionKey, sessionKeyByteCount)
	}
	m.SessionKey = key
	if r.idle != "" {
		if m.Idle, err = time.ParseDuration(r.idle); err != nil {
			return NewMode{}, fmt.Errorf("%s: %w", EnvSessionIdle, err)
		}
	}
	if r.absolute != "" {
		if m.Absolute, err = time.ParseDuration(r.absolute); err != nil {
			return NewMode{}, fmt.Errorf("%s: %w", EnvSessionAbsolute, err)
		}
	}
	if m.Idle < minSessionTimeout || m.Absolute > maxSessionAbsolute || m.Idle > m.Absolute {
		return NewMode{}, fmt.Errorf("session limits: need %s <= idle <= absolute <= %s", minSessionTimeout, maxSessionAbsolute)
	}
	return m, nil
}

// ParseOrigins parses a comma separated list of exact origins
// (scheme://host[:port]). No wildcard, path, query or userinfo is accepted;
// scheme and host are lower-cased. An empty list is an error.
func ParseOrigins(list string) ([]string, error) {
	var out []string
	for _, raw := range strings.Split(list, ",") {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil ||
			u.Path != "" || u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(raw, "*") || u.Opaque != "" {
			return nil, fmt.Errorf("%q is not an exact origin", raw)
		}
		out = append(out, strings.ToLower(u.Scheme)+"://"+strings.ToLower(u.Host))
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("at least one origin is required")
	}
	return out, nil
}

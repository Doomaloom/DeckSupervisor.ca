package config

import (
	"encoding/base64"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// DATA_VERSION is an optional compatibility check for existing deployments.
// An old value must never disable the session and origin checks.
const (
	EnvDataVersion      = "DATA_VERSION"
	EnvAllowedOrigins   = "ALLOWED_ORIGINS"
	EnvSessionKey       = "SESSION_ENVELOPE_KEY"
	EnvSessionIdle      = "SESSION_IDLE_TIMEOUT"
	EnvSessionAbsolute  = "SESSION_ABSOLUTE_TIMEOUT"
	EnvLookupPerMinute  = "LOOKUP_RATE_PER_MINUTE"
	EnvLookupPerHour    = "LOOKUP_RATE_PER_HOUR"
	DefaultSessionIdle  = 10 * time.Minute
	DefaultSessionAbs   = 12 * time.Hour
	maxSessionAbsolute  = 30 * 24 * time.Hour
	minSessionTimeout   = time.Second
	sessionKeyByteCount = 32
)

type rawSessionSettings struct{ version, origins, key, idle, absolute, perMin, perHour string }

func loadRawSessionSettings(get func(string) string) rawSessionSettings {
	return rawSessionSettings{get(EnvDataVersion), get(EnvAllowedOrigins), get(EnvSessionKey), get(EnvSessionIdle), get(EnvSessionAbsolute), get(EnvLookupPerMinute), get(EnvLookupPerHour)}
}

// SessionSettings holds the validated server settings.
type SessionSettings struct {
	AllowedOrigins []string // exact origins, normalised
	SessionKey     []byte
	Idle, Absolute time.Duration
	// LookupPerMinute and LookupPerHour bound targeted account lookups per account (default 10 and 60).
	LookupPerMinute, LookupPerHour int
}

// Validate credentials and request limits before accepting traffic.
func (c Config) SessionSettings() (SessionSettings, error) {
	r := c.sessionSettings
	if r.version != "" && r.version != "2" {
		return SessionSettings{}, fmt.Errorf("%s must be 2 or unset", EnvDataVersion)
	}
	m := SessionSettings{Idle: DefaultSessionIdle, Absolute: DefaultSessionAbs, LookupPerMinute: 10, LookupPerHour: 60}
	origins, err := ParseOrigins(r.origins)
	if err != nil {
		return SessionSettings{}, fmt.Errorf("%s: %w", EnvAllowedOrigins, err)
	}
	m.AllowedOrigins = origins
	key, err := base64.StdEncoding.DecodeString(r.key)
	if err != nil || len(key) != sessionKeyByteCount {
		return SessionSettings{}, fmt.Errorf("%s must be %d random bytes, base64", EnvSessionKey, sessionKeyByteCount)
	}
	if trivialKey(key) {
		return SessionSettings{}, fmt.Errorf("%s must be random, not zero or a repeated pattern", EnvSessionKey)
	}
	m.SessionKey = key
	for _, f := range []struct {
		raw string
		dst *int
		env string
	}{{r.perMin, &m.LookupPerMinute, EnvLookupPerMinute}, {r.perHour, &m.LookupPerHour, EnvLookupPerHour}} {
		if f.raw == "" {
			continue
		}
		n, err := strconv.Atoi(f.raw)
		if err != nil || n < 1 || n > 100000 {
			return SessionSettings{}, fmt.Errorf("%s must be a whole number from 1 to 100000", f.env)
		}
		*f.dst = n
	}
	if m.LookupPerMinute > m.LookupPerHour {
		return SessionSettings{}, fmt.Errorf("%s must not exceed %s", EnvLookupPerMinute, EnvLookupPerHour)
	}
	if r.idle != "" {
		if m.Idle, err = time.ParseDuration(r.idle); err != nil {
			return SessionSettings{}, fmt.Errorf("%s: %w", EnvSessionIdle, err)
		}
	}
	if r.absolute != "" {
		if m.Absolute, err = time.ParseDuration(r.absolute); err != nil {
			return SessionSettings{}, fmt.Errorf("%s: %w", EnvSessionAbsolute, err)
		}
	}
	if m.Idle < minSessionTimeout || m.Absolute > maxSessionAbsolute || m.Idle > m.Absolute {
		return SessionSettings{}, fmt.Errorf("session limits: need %s <= idle <= absolute <= %s", minSessionTimeout, maxSessionAbsolute)
	}
	return m, nil
}

// trivialKey reports a key made of one repeated byte or of a block of 2, 4, 8 or
// 16 bytes repeated (all zero included).
func trivialKey(k []byte) bool {
	for _, p := range []int{1, 2, 4, 8, 16} {
		rep := true
		for i := range k {
			if k[i] != k[i%p] {
				rep = false
				break
			}
		}
		if rep {
			return true
		}
	}
	return false
}

// ParseOrigins parses a comma separated list of exact origins
// (scheme://host[:port]). No wildcard, path, query or userinfo is accepted;
// scheme and host are lower-cased. An empty list is an error.
func ParseOrigins(list string) ([]string, error) {
	var out []string
	for i, raw := range strings.Split(list, ",") {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") || u.User != nil ||
			u.Path != "" || u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(raw, "*") || u.Opaque != "" {
			return nil, fmt.Errorf("entry %d must be an exact origin (http://host[:port] or https://host[:port])", i+1)
		}
		if port := u.Port(); port != "" {
			n, err := strconv.ParseUint(port, 10, 16)
			if err != nil || strconv.FormatUint(n, 10) != port {
				return nil, fmt.Errorf("entry %d requires a port from 0 to 65535 without leading zeros", i+1)
			}
			if (u.Scheme == "https" && n == 443) || (u.Scheme == "http" && n == 80) {
				return nil, fmt.Errorf("entry %d must omit the default port", i+1)
			}
		}
		out = append(out, strings.ToLower(u.Scheme)+"://"+strings.ToLower(u.Host))
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("at least one origin is required")
	}
	return out, nil
}

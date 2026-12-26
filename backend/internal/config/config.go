// Package config is the single place that knows which environment variables the
// backend reads, which aliases they have and how they are normalised.
//
// Loading never fails. A missing or malformed value is represented in the
// returned Config and is reported by the accessor that needs it, at the point in
// a request where the feature that depends on it asks for it. That keeps the
// feature-specific failure timing of the original per-request environment reads
// (sign-in fails with one status, recovery with another, custom rosters before
// anything else, and so on).
//
// Environment semantics: a Source produces a fresh Config every time Load is
// called. FromLookup re-reads its lookup on each call, so code that used to read
// the process environment per request still sees changes made after start-up
// (tests and the contract suite rely on that). Static freezes one Config for
// callers that want a fixed value.
package config

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"strings"
)

// Environment variable names.
const (
	EnvPort                = "PORT"
	EnvSupabaseURL         = "SUPABASE_URL"
	EnvPublishableKey      = "SUPABASE_PUBLISHABLE_KEY"
	EnvSecretKey           = "SUPABASE_SECRET_KEY"
	EnvSupabaseAnonKey     = "SUPABASE_ANON_KEY"
	EnvSupabaseAnonKeyVite = "VITE_SUPABASE_ANON_KEY"
	EnvServiceRoleKey      = "SUPABASE_SERVICE_ROLE_KEY"
	EnvServiceKeyLegacy    = "SUPABASE_SERVICE_KEY"
	EnvCustomRosterPepper  = "CUSTOM_ROSTER_PEPPER"
	EnvRecoveryKey         = "AUTH_RECOVERY_KEY"
	EnvRecoveryRedirectURL = "SUPABASE_RECOVERY_REDIRECT_URL"
)

// DefaultPort is used when PORT is unset or empty (not trimmed, as before).
const DefaultPort = "8080"

// Lookup reads one environment value. It has the signature of os.LookupEnv.
type Lookup func(key string) (string, bool)

// OSLookup reads the process environment.
func OSLookup(key string) (string, bool) { return os.LookupEnv(key) }

// Config holds normalised raw values. Derived values that can be invalid
// (service-role key, recovery key, recovery redirect) are computed by methods so
// that an invalid value is only an error for the feature that uses it.
type Config struct {
	// Port is PORT, or DefaultPort when empty. Not trimmed.
	Port string
	// SupabaseURL is SUPABASE_URL with surrounding space trimmed. A trailing
	// slash is NOT removed here; consumers remove it after their emptiness check.
	SupabaseURL string
	// SupabaseAnonKey prefers the publishable key, then legacy anon aliases.
	SupabaseAnonKey string
	// CustomRosterPepper is CUSTOM_ROSTER_PEPPER, trimmed.
	CustomRosterPepper string

	serviceKeyCandidates []string
	recoveryKey          string
	recoveryRedirect     string
	sessionSettings      rawSessionSettings
}

// Load reads every variable once from lookup. A nil lookup reads the process
// environment.
func Load(lookup Lookup) Config {
	if lookup == nil {
		lookup = OSLookup
	}
	get := func(name string) string {
		value, _ := lookup(name)
		return strings.TrimSpace(value)
	}
	cfg := Config{
		Port:               DefaultPort,
		SupabaseURL:        get(EnvSupabaseURL),
		SupabaseAnonKey:    get(EnvPublishableKey),
		CustomRosterPepper: get(EnvCustomRosterPepper),
		serviceKeyCandidates: []string{
			get(EnvSecretKey),
			get(EnvServiceRoleKey),
			get(EnvServiceKeyLegacy),
		},
		recoveryKey:      get(EnvRecoveryKey),
		recoveryRedirect: get(EnvRecoveryRedirectURL),
		sessionSettings:  loadRawSessionSettings(get),
	}
	if port, _ := lookup(EnvPort); port != "" {
		cfg.Port = port
	}
	if cfg.SupabaseAnonKey == "" {
		cfg.SupabaseAnonKey = get(EnvSupabaseAnonKey)
	}
	if cfg.SupabaseAnonKey == "" {
		cfg.SupabaseAnonKey = get(EnvSupabaseAnonKeyVite)
	}
	return cfg
}

// ServiceRoleKey returns the first configured value that is a Supabase secret
// key or a JWT whose role claim is service_role. It never treats a
// publishable/anon key as an administrative credential. Supabase validates the
// credential itself; decoding the JWT here only selects its kind.
func (c Config) ServiceRoleKey() (string, error) {
	for _, key := range c.serviceKeyCandidates {
		if strings.HasPrefix(key, "sb_secret_") && len(key) > len("sb_secret_") {
			return key, nil
		}
		parts := strings.Split(key, ".")
		if len(parts) != 3 {
			continue
		}
		payload, err := base64.RawURLEncoding.DecodeString(parts[1])
		if err != nil {
			continue
		}
		var claims struct {
			Role string `json:"role"`
		}
		if json.Unmarshal(payload, &claims) == nil && claims.Role == "service_role" {
			return key, nil
		}
	}
	return "", errors.New("missing valid Supabase service-role key")
}

// RecoveryKey returns the 32-byte key that seals the recovery cookie.
func (c Config) RecoveryKey() ([]byte, error) {
	key, err := base64.StdEncoding.DecodeString(c.recoveryKey)
	if err != nil || len(key) != 32 {
		return nil, errors.New("missing recovery encryption key")
	}
	return key, nil
}

// RecoveryRedirectURL returns the configured password-recovery redirect. The
// redirect is server configuration, never a value supplied by the browser.
func (c Config) RecoveryRedirectURL() (string, error) {
	redirect, err := url.Parse(c.recoveryRedirect)
	if err != nil || redirect.Host == "" || (redirect.Scheme != "https" && !(redirect.Scheme == "http" && (redirect.Hostname() == "localhost" || redirect.Hostname() == "127.0.0.1"))) {
		return "", errors.New("missing recovery redirect configuration")
	}
	if redirect.Path != "/reset-password" || redirect.RawQuery != "" || redirect.Fragment != "" {
		return "", errors.New("invalid recovery redirect path")
	}
	return redirect.String(), nil
}

// Source produces the configuration for the current call.
type Source interface {
	Load() Config
}

type lookupSource struct{ lookup Lookup }

func (s lookupSource) Load() Config { return Load(s.lookup) }

// FromLookup returns a Source that re-reads lookup on every Load. A nil lookup
// reads the process environment. This is what keeps per-request environment
// semantics: nothing is frozen at start-up.
func FromLookup(lookup Lookup) Source { return lookupSource{lookup: lookup} }

// FromOS is FromLookup(OSLookup).
func FromOS() Source { return FromLookup(OSLookup) }

type staticSource struct{ cfg Config }

func (s staticSource) Load() Config { return s.cfg }

// Static returns a Source that always yields cfg.
func Static(cfg Config) Source { return staticSource{cfg: cfg} }

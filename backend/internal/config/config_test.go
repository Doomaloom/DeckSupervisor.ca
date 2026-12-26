package config

import (
	"encoding/base64"
	"strings"
	"testing"
)

func mapLookup(values map[string]string) Lookup {
	return func(key string) (string, bool) {
		v, ok := values[key]
		return v, ok
	}
}

func TestLoadDefaultsAndMissingValuesDoNotFail(t *testing.T) {
	cfg := Load(mapLookup(nil))
	if cfg.Port != "8080" {
		t.Fatalf("default port = %q", cfg.Port)
	}
	if cfg.SupabaseURL != "" || cfg.SupabaseAnonKey != "" || cfg.CustomRosterPepper != "" {
		t.Fatalf("expected empty values, got %+v", cfg)
	}
	if _, err := cfg.ServiceRoleKey(); err == nil {
		t.Fatal("missing service key must be an error from the accessor, not from Load")
	}
	if _, err := cfg.RecoveryKey(); err == nil {
		t.Fatal("missing recovery key must be an error from the accessor")
	}
	if _, err := cfg.RecoveryRedirectURL(); err == nil {
		t.Fatal("missing recovery redirect must be an error from the accessor")
	}
}

func TestLoadEachVariable(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
		get  func(Config) string
		want string
	}{
		{"port set", map[string]string{"PORT": "9090"}, func(c Config) string { return c.Port }, "9090"},
		{"port empty uses default", map[string]string{"PORT": ""}, func(c Config) string { return c.Port }, "8080"},
		{"port is not trimmed", map[string]string{"PORT": " 9090 "}, func(c Config) string { return c.Port }, " 9090 "},
		{"url trimmed", map[string]string{"SUPABASE_URL": "  http://x/ \n"}, func(c Config) string { return c.SupabaseURL }, "http://x/"},
		{"url keeps trailing slash for consumers", map[string]string{"SUPABASE_URL": "/"}, func(c Config) string { return c.SupabaseURL }, "/"},
		{"anon primary", map[string]string{"SUPABASE_ANON_KEY": " a "}, func(c Config) string { return c.SupabaseAnonKey }, "a"},
		{"anon alias when primary missing", map[string]string{"VITE_SUPABASE_ANON_KEY": "v"}, func(c Config) string { return c.SupabaseAnonKey }, "v"},
		{"anon alias when primary blank", map[string]string{"SUPABASE_ANON_KEY": "  ", "VITE_SUPABASE_ANON_KEY": "v"}, func(c Config) string { return c.SupabaseAnonKey }, "v"},
		{"anon primary wins over alias", map[string]string{"SUPABASE_ANON_KEY": "a", "VITE_SUPABASE_ANON_KEY": "v"}, func(c Config) string { return c.SupabaseAnonKey }, "a"},
		{"anon both missing", map[string]string{}, func(c Config) string { return c.SupabaseAnonKey }, ""},
		{"pepper trimmed", map[string]string{"CUSTOM_ROSTER_PEPPER": " p\t"}, func(c Config) string { return c.CustomRosterPepper }, "p"},
		{"pepper missing", map[string]string{}, func(c Config) string { return c.CustomRosterPepper }, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.get(Load(mapLookup(tc.env))); got != tc.want {
				t.Fatalf("got %q want %q", got, tc.want)
			}
		})
	}
}

func TestServiceRoleKeySelection(t *testing.T) {
	serviceJWT := "header." + base64.RawURLEncoding.EncodeToString([]byte(`{"role":"service_role"}`)) + ".signature"
	anonJWT := "header." + base64.RawURLEncoding.EncodeToString([]byte(`{"role":"anon"}`)) + ".signature"
	for _, tc := range []struct{ name, primary, legacy, want string }{
		{"primary secret", "sb_secret_test", serviceJWT, "sb_secret_test"},
		{"primary JWT", serviceJWT, "sb_secret_legacy", serviceJWT},
		{"publishable primary falls back", "sb_publishable_test", serviceJWT, serviceJWT},
		{"anon JWT falls back", anonJWT, serviceJWT, serviceJWT},
		{"legacy only", "", serviceJWT, serviceJWT},
		{"legacy secret only", "", " sb_secret_legacy ", "sb_secret_legacy"},
		{"reject public keys", "sb_publishable_test", anonJWT, ""},
		{"reject missing", "", "", ""},
		{"reject malformed", "bad.token.value", "sb_secret_", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := Load(mapLookup(map[string]string{
				"SUPABASE_SERVICE_ROLE_KEY": tc.primary,
				"SUPABASE_SERVICE_KEY":      tc.legacy,
			}))
			got, err := cfg.ServiceRoleKey()
			if got != tc.want || (err != nil) != (tc.want == "") {
				t.Fatalf("unexpected key selection %q or error: %v", got, err)
			}
		})
	}
}

func TestRecoveryKey(t *testing.T) {
	good := base64.StdEncoding.EncodeToString([]byte(strings.Repeat("k", 32)))
	short := base64.StdEncoding.EncodeToString([]byte(strings.Repeat("k", 16)))
	for _, tc := range []struct {
		name, value string
		ok          bool
	}{
		{"valid", good, true},
		{"valid with space", "  " + good + "\n", true},
		{"missing", "", false},
		{"not base64", "!!!", false},
		{"wrong length", short, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			key, err := Load(mapLookup(map[string]string{"AUTH_RECOVERY_KEY": tc.value})).RecoveryKey()
			if (err == nil) != tc.ok || (tc.ok && len(key) != 32) {
				t.Fatalf("key=%d err=%v", len(key), err)
			}
		})
	}
}

func TestRecoveryRedirectURL(t *testing.T) {
	for _, tc := range []struct {
		name, value, want, errText string
	}{
		{"https", "https://app.example/reset-password", "https://app.example/reset-password", ""},
		{"localhost http", "http://localhost:3000/reset-password", "http://localhost:3000/reset-password", ""},
		{"loopback http", " http://127.0.0.1:5173/reset-password ", "http://127.0.0.1:5173/reset-password", ""},
		{"missing", "", "", "missing recovery redirect configuration"},
		{"http on a public host", "http://app.example/reset-password", "", "missing recovery redirect configuration"},
		{"no host", "https:///reset-password", "", "missing recovery redirect configuration"},
		{"wrong path", "https://app.example/other", "", "invalid recovery redirect path"},
		{"query", "https://app.example/reset-password?x=1", "", "invalid recovery redirect path"},
		{"fragment", "https://app.example/reset-password#x", "", "invalid recovery redirect path"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := Load(mapLookup(map[string]string{"SUPABASE_RECOVERY_REDIRECT_URL": tc.value})).RecoveryRedirectURL()
			if tc.errText == "" {
				if err != nil || got != tc.want {
					t.Fatalf("got %q err %v", got, err)
				}
				return
			}
			if err == nil || err.Error() != tc.errText || got != "" {
				t.Fatalf("got %q err %v, want error %q", got, err, tc.errText)
			}
		})
	}
}

func TestFromLookupReadsOnEveryLoadAndStaticFreezes(t *testing.T) {
	values := map[string]string{"SUPABASE_URL": "http://one"}
	live := FromLookup(mapLookup(values))
	frozen := Static(live.Load())
	if live.Load().SupabaseURL != "http://one" {
		t.Fatal("first load")
	}
	values["SUPABASE_URL"] = "http://two"
	if got := live.Load().SupabaseURL; got != "http://two" {
		t.Fatalf("live source must see later changes, got %q", got)
	}
	if got := frozen.Load().SupabaseURL; got != "http://one" {
		t.Fatalf("static source must not change, got %q", got)
	}
}

func TestFromOSSeesLaterEnvironmentChanges(t *testing.T) {
	t.Setenv("SUPABASE_URL", "http://first")
	source := FromOS()
	if source.Load().SupabaseURL != "http://first" {
		t.Fatal("first")
	}
	t.Setenv("SUPABASE_URL", "http://second")
	if source.Load().SupabaseURL != "http://second" {
		t.Fatal("OS-backed source must re-read the environment on each Load")
	}
}

func TestHostedKeyPrecedence(t *testing.T) {
	cfg := Load(mapLookup(map[string]string{
		EnvPublishableKey: " sb_publishable_modern ", EnvSupabaseAnonKey: "legacy",
		EnvSecretKey: " sb_secret_modern ", EnvServiceRoleKey: "sb_secret_legacy",
	}))
	key, err := cfg.ServiceRoleKey()
	if err != nil || key != "sb_secret_modern" || cfg.SupabaseAnonKey != "sb_publishable_modern" {
		t.Fatal("modern keys must take precedence")
	}
}

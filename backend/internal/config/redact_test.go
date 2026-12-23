package config

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

const marker = "S3CR3T-MARKER"

func assertRedacted(t *testing.T, name string, values ...any) {
	t.Helper()
	for _, v := range values {
		for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x", "%d"} {
			if out := fmt.Sprintf(verb, v); strings.Contains(out, marker) || strings.Contains(strings.ToLower(out), strings.ToLower(marker)) {
				t.Errorf("%s: %s leaked: %s", name, verb, out)
			}
		}
		if out := fmt.Sprint(v); strings.Contains(out, marker) {
			t.Errorf("%s: Sprint leaked", name)
		}
		if out := fmt.Sprintf("%+v", struct{ Inner any }{v}); strings.Contains(out, marker) {
			t.Errorf("%s: nested %%+v leaked: %s", name, out)
		}
		data, err := json.Marshal(v)
		if err != nil {
			t.Errorf("%s: json: %v", name, err)
		} else if strings.Contains(string(data), marker) {
			t.Errorf("%s: json leaked: %s", name, data)
		}
	}
}

func TestConfigAndSourcesRedact(t *testing.T) {
	env := map[string]string{
		EnvSupabaseURL: "https://example.invalid", EnvSupabaseAnonKey: marker + "-anon", EnvServiceRoleKey: marker + "-service",
		EnvCustomRosterPepper: marker + "-pepper", EnvRecoveryKey: marker + "-recovery", EnvRecoveryRedirectURL: "https://example.invalid/" + marker,
	}
	cfg := Load(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
	if cfg.SupabaseAnonKey == "" || cfg.CustomRosterPepper == "" {
		t.Fatal("test config did not load markers")
	}
	assertRedacted(t, "Config", cfg, &cfg)
	assertRedacted(t, "static source", Static(cfg), staticSource{cfg: cfg})
	// Fields stay readable for the code that needs them.
	if cfg.SupabaseAnonKey != marker+"-anon" {
		t.Fatal("redaction must not change field values")
	}
}

func TestSessionSettingsRedactsSessionKey(t *testing.T) {
	mode := SessionSettings{SessionKey: []byte(marker)}
	const want = "config.SessionSettings{[REDACTED]}"
	for _, v := range []any{mode, &mode} {
		for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x", "%d"} {
			if got := fmt.Sprintf(verb, v); got != want {
				t.Errorf("%T %s: got %q, want %q", v, verb, got, want)
			}
		}
		if got, err := json.Marshal(v); err != nil || string(got) != `"[REDACTED]"` {
			t.Errorf("%T JSON: %s, %v", v, got, err)
		}
	}
	if mode.String() != want || mode.GoString() != want || string(mode.SessionKey) != marker {
		t.Fatal("expected redacted strings and unchanged session key")
	}
}

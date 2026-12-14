package candidate

import (
	"testing"

	"cob-aquatics/internal/config"
	"cob-aquatics/internal/http/handlers"
)

// candidate.New over an invalid new-mode configuration must not serve anything,
// static files included.
func TestNewRefusesInvalidNewModeConfiguration(t *testing.T) {
	for _, env := range []map[string]string{
		{"DATA_VERSION": "3"},
		{"DATA_VERSION": "2"},
		{"DATA_VERSION": "2", "ALLOWED_ORIGINS": "https://app.example.test", "SESSION_ENVELOPE_KEY": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="},
	} {
		src := config.FromLookup(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
		a, err := New(handlers.NewAPI(handlers.Deps{Config: src}), Options{StaticDir: t.TempDir()})
		if err == nil {
			a.Close()
			t.Errorf("%v: candidate.New built a stack", env)
		}
	}
}

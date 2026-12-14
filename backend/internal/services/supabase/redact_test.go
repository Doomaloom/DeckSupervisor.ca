package supabase

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"cob-aquatics/internal/config"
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

func TestClientAndFactoryRedact(t *testing.T) {
	cfg := config.Load(func(k string) (string, bool) {
		return marker + "-" + k, k != config.EnvSupabaseURL
	})
	client := Client{supabaseURL: "https://example.invalid", apiKey: marker + "-api", accessToken: marker + "-token"}
	client.User.Email = marker + "@example.invalid"
	factory := NewFactory(config.Static(cfg), nil)
	assertRedacted(t, "Client", client, &client)
	assertRedacted(t, "Factory", *factory, factory)
}

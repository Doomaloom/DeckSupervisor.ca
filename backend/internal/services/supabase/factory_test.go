package supabase

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"cob-aquatics/internal/config"
)

func TestFactoryBuildsAFreshClientPerCallBoundToThatCallersToken(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/auth/v1/user" {
			id := r.Header.Get("Authorization")[len("Bearer tok-"):]
			_, _ = w.Write([]byte(`{"id":"` + id + `"}`))
			return
		}
		w.Write([]byte(`[]`))
	}))
	defer upstream.Close()
	lookup := func(key string) (string, bool) {
		return map[string]string{"SUPABASE_URL": upstream.URL, "SUPABASE_ANON_KEY": "anon"}[key], true
	}
	f := NewFactory(config.FromLookup(lookup), http.DefaultClient)

	request := func(token string) *http.Request {
		r := httptest.NewRequest("GET", "/x", nil)
		r.AddCookie(&http.Cookie{Name: "decksupervisor_access_token", Value: token})
		return r
	}
	one, err := f.FromRequest(request("tok-one"))
	if err != nil {
		t.Fatal(err)
	}
	two, err := f.FromRequest(request("tok-two"))
	if err != nil {
		t.Fatal(err)
	}
	if one == two || one.accessToken != "tok-one" || two.accessToken != "tok-two" || one.User.ID != "one" || two.User.ID != "two" {
		t.Fatalf("clients must be distinct and bound to their own caller: %+v %+v", one, two)
	}
	again, _ := f.FromRequest(request("tok-one"))
	if again == one {
		t.Fatal("a client must never be reused between requests")
	}
}

func TestFactoryFailurePointsFollowTheConfiguration(t *testing.T) {
	empty := NewFactory(config.FromLookup(func(string) (string, bool) { return "", false }), http.DefaultClient)
	if _, err := empty.FromRequest(httptest.NewRequest("GET", "/", nil)); err == nil || err.Error() != "missing supabase auth env config" {
		t.Fatalf("unexpected error %v", err)
	}
	if _, err := empty.Service(); err == nil || err.Error() != "missing supabase service env config" {
		t.Fatalf("unexpected error %v", err)
	}
	if _, err := empty.ForSession(nil); err == nil || err.Error() != "unauthorized" {
		t.Fatalf("unexpected error %v", err)
	}
}

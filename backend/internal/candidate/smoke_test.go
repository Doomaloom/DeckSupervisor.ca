package candidate

import "testing"

func TestSmoke(t *testing.T) {
	p := newPair(t, "", nil, Options{})
	for _, path := range []string{"/api/health", "/api/health/", "/nope", "/api//health", "/api/teams/a%2Fb/details", "/api/auth/session"} {
		for _, m := range []string{"GET", "POST", "HEAD"} {
			d := p.compare(t, request{Method: m, Path: path})
			t.Logf("%-5s %-28s %s", m, path, orSame(d))
		}
	}
}

func orSame(d string) string {
	if d == "" {
		return "same"
	}
	return "DIFF " + d
}

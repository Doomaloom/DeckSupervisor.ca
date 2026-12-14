package authzqa

import "testing"

func TestSmoke(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			b := newBrowser(t, srv.URL)
			b.mustSignIn("admin")
			r := b.do("GET", "/api/account", nil)
			t.Log(r.Status, r.Body)
			if r.Status != 200 {
				t.Fatal("account")
			}
		})
	}
}

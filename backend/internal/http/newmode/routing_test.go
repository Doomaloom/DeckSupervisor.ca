package newmode

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gorilla/mux"
)

func TestReplaceOrAddRoutes(t *testing.T) {
	reply := func(body string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(body)) }
	}
	for _, name := range []string{"empty", "grouped"} {
		t.Run(name, func(t *testing.T) {
			router := mux.NewRouter()
			want := map[string]string{"GET": "read", "PUT": "write"}
			if name == "grouped" {
				router.HandleFunc("/item", reply("legacy")).Methods("GET", "PUT", "DELETE")
				want["DELETE"] = "legacy"
			}
			replaceOrAddRoutes(router, []routeSpec{
				{"/item", "GET", reply("read")},
				{"/item", "PUT", reply("write")},
			})
			for method, body := range want {
				w := httptest.NewRecorder()
				router.ServeHTTP(w, httptest.NewRequest(method, "/item", nil))
				if w.Code != 200 || w.Body.String() != body {
					t.Errorf("%s: got %d %q, want %q", method, w.Code, w.Body.String(), body)
				}
			}
		})
	}
}

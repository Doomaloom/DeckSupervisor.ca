package routeparams

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gorilla/mux"
)

func TestParamFromRouter(t *testing.T) {
	router := mux.NewRouter()
	var got [3]string
	router.HandleFunc("/a/{id}", func(w http.ResponseWriter, r *http.Request) {
		got = [3]string{Param(r, "id"), Param(r, "missing"), Param(r, "")}
	})
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/a/%20x", nil))
	if got != [3]string{" x", "", ""} {
		t.Fatalf("got %q", got)
	}
}

func TestParamWithoutRouterIsEmpty(t *testing.T) {
	if v := Param(httptest.NewRequest("GET", "/", nil), "id"); v != "" {
		t.Fatalf("got %q", v)
	}
}

func TestWithParamsAndWithSource(t *testing.T) {
	r := WithParams(httptest.NewRequest("GET", "/", nil), map[string]string{"id": "7"})
	if Param(r, "id") != "7" || Param(r, "x") != "" {
		t.Fatal("WithParams")
	}
	r = WithSource(r, func(_ *http.Request, name string) string { return "s-" + name })
	if Param(r, "id") != "s-id" {
		t.Fatal("WithSource")
	}
}

package routetemplate

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gorilla/mux"
)

func TestOfReturnsTheRegisteredTemplateNotThePath(t *testing.T) {
	router := mux.NewRouter()
	var got string
	var ok bool
	router.HandleFunc("/a/{id}/b", func(_ http.ResponseWriter, r *http.Request) { got, ok = Of(r) })
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/a/secret-code/b?x=1", nil))
	if !ok || got != "/a/{id}/b" {
		t.Fatalf("got %q %v", got, ok)
	}
}

func TestOfWithoutARouterIsNotOK(t *testing.T) {
	if v, ok := Of(httptest.NewRequest("GET", "/", nil)); ok || v != "" {
		t.Fatalf("got %q %v", v, ok)
	}
}

func TestWithSourceReplacesTheRouter(t *testing.T) {
	r := WithSource(httptest.NewRequest("GET", "/", nil), func(*http.Request) (string, bool) { return "/x/{y}", true })
	if v, ok := Of(r); !ok || v != "/x/{y}" {
		t.Fatalf("got %q %v", v, ok)
	}
}

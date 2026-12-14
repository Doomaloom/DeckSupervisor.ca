package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// Pins the exact wire shape of the shared JSON writers.
func TestWriteJSONShape(t *testing.T) {
	rec := httptest.NewRecorder()
	writeJSON(rec, map[string]any{"b": "<a&b>", "a": 1})
	if rec.Code != 200 {
		t.Fatalf("status %d", rec.Code)
	}
	if got := rec.Body.String(); got != "{\"a\":1,\"b\":\"\\u003ca\\u0026b\\u003e\"}\n" {
		t.Fatalf("body %q", got)
	}
	want := http.Header{"Content-Type": {"application/json"}}
	if len(rec.Header()) != 1 || rec.Header().Get("Content-Type") != want.Get("Content-Type") {
		t.Fatalf("headers %v", rec.Header())
	}
}

func TestWriteDeviceShareJSONShape(t *testing.T) {
	rec := httptest.NewRecorder()
	writeDeviceShareJSON(rec, 201, map[string]string{"k": "v"})
	if rec.Code != 201 || rec.Body.String() != "{\"k\":\"v\"}\n" {
		t.Fatalf("%d %q", rec.Code, rec.Body.String())
	}
	h := rec.Header()
	if len(h) != 2 || h.Get("Content-Type") != "application/json" || h.Get("Cache-Control") != "no-store, private" {
		t.Fatalf("headers %v", h)
	}
}

func TestHTTPErrorShape(t *testing.T) {
	rec := httptest.NewRecorder()
	http.Error(rec, "Nope", 400)
	h := rec.Header()
	if rec.Body.String() != "Nope\n" || h.Get("Content-Type") != "text/plain; charset=utf-8" || h.Get("X-Content-Type-Options") != "nosniff" || len(h) != 2 {
		t.Fatalf("%q %v", rec.Body.String(), h)
	}
}

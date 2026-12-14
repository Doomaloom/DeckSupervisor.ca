package requestmetrics_test

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"cob-aquatics/internal/http/requestmetrics"
	"github.com/gorilla/mux"
)

// stepClock advances by step on every reading, so a request that reads the clock
// at start and end lasts exactly step.
func stepClock(step time.Duration) func() time.Time {
	var mu sync.Mutex
	t := time.Unix(1_700_000_000, 0)
	return func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		t = t.Add(step)
		return t
	}
}

// build returns a router instrumented the way internal/app does it.
func build(reg *requestmetrics.Registry, register func(r *mux.Router)) http.Handler {
	r := mux.NewRouter()
	r.Use(reg.RouteMiddleware)
	register(r)
	return reg.Middleware(r)
}

func serve(h http.Handler, method, target string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(method, target, nil))
	return w
}

func count(s requestmetrics.Snapshot, method, template, status string) uint64 {
	for _, r := range s.Requests {
		if r.Method == method && r.Template == template && r.Status == status {
			return r.Count
		}
	}
	return 0
}

func TestLabelIsTheTemplateNeverThePath(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/api/sessions/{id}", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }).Methods("GET")
		r.PathPrefix("/").Handler(http.NotFoundHandler())
	})
	const secret = "share-code-8H2K9QX"
	serve(h, "GET", "/api/sessions/"+secret+"?token="+secret)
	serve(h, "GET", "/api/sessions/other-id")
	serve(h, "GET", "/"+secret+"/attacker/chosen/path")
	snap := reg.Snapshot()
	if got := count(snap, "GET", "/api/sessions/{id}", "204"); got != 2 {
		t.Fatalf("template count %d", got)
	}
	if got := count(snap, "GET", "/", "404"); got != 1 {
		t.Fatalf("static fallback count %d", got)
	}
	if text := snap.Text(); strings.Contains(text, secret) || strings.Contains(text, "other-id") || strings.Contains(text, "attacker") {
		t.Fatalf("request data leaked into the metrics:\n%s", text)
	}
}

func TestUnroutedRequestsGetOneFixedLabelAndUnknownMethodsFold(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	// No router at all: nothing ever names a template.
	h := reg.Middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	serve(h, "GET", "/a/b/c")
	serve(h, "GET", "/d?x=1")
	serve(h, "BREW", "/e")
	serve(h, "X-"+strings.Repeat("A", 40), "/f")
	snap := reg.Snapshot()
	if got := count(snap, "GET", requestmetrics.Unmatched, "204"); got != 2 {
		t.Fatalf("unmatched GET %d", got)
	}
	if got := count(snap, requestmetrics.OtherMethod, requestmetrics.Unmatched, "204"); got != 2 {
		t.Fatalf("OTHER %d", got)
	}
	if len(snap.Requests) != 2 {
		t.Fatalf("series %+v", snap.Requests)
	}
}

func TestSourceCardinalityIsBounded(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	h := build(reg, func(r *mux.Router) {
		// A pathological router registering many templates: the Registry caps
		// the labels it accepts.
		for i := 0; i < 1100; i++ {
			r.HandleFunc("/t"+strings.Repeat("x", i%7)+"/"+time.Duration(i).String(), func(http.ResponseWriter, *http.Request) {})
		}
	})
	for i := 0; i < 1100; i++ {
		serve(h, "GET", "/t"+strings.Repeat("x", i%7)+"/"+time.Duration(i).String())
	}
	if n := len(reg.Snapshot().Latency); n > 1025 {
		t.Fatalf("%d series", n)
	}
}

func TestStatusCapture(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/implicit", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("x")) })
		r.HandleFunc("/empty", func(http.ResponseWriter, *http.Request) {})
		r.HandleFunc("/emptywrite", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(nil) })
		r.HandleFunc("/after", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(418)
			_, _ = w.Write([]byte("tea"))
		})
		r.HandleFunc("/twice", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(404)
			w.WriteHeader(500)
		})
		r.HandleFunc("/flush", func(w http.ResponseWriter, _ *http.Request) { w.(http.Flusher).Flush() })
		r.HandleFunc("/string", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "s") })
		r.HandleFunc("/interim", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(103)
			w.WriteHeader(201)
		})
	})
	want := map[string]string{
		"/implicit": "200", "/empty": "200", "/emptywrite": "200", "/after": "418",
		"/twice": "404", "/flush": "200", "/string": "200", "/interim": "201",
	}
	for path, status := range want {
		// The response itself is untouched by the layer...
		// (httptest's recorder does not model 1xx, so /interim is excluded.)
		if got := serve(h, "GET", path).Code; path != "/interim" && strconv.Itoa(got) != status {
			t.Errorf("%s: response status %d, want %s", path, got, status)
		}
	}
	snap := reg.Snapshot()
	for path, status := range want {
		// ...and the recorded status is what the client saw.
		if count(snap, "GET", path, status) != 1 {
			t.Errorf("%s: want status %s in %+v", path, status, snap.Requests)
		}
	}
}

func TestPanicIsRecordedAndNotRecovered(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	sentinel := errors.New("handler bug")
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/boom", func(http.ResponseWriter, *http.Request) { panic(sentinel) })
		r.HandleFunc("/abort", func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) })
		r.HandleFunc("/late", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(200)
			panic("after header")
		})
	})
	for path, want := range map[string]any{"/boom": sentinel, "/abort": http.ErrAbortHandler, "/late": "after header"} {
		func() {
			defer func() {
				if got := recover(); got != want {
					t.Errorf("%s: panic value %v, want %v", path, got, want)
				}
			}()
			serve(h, "GET", path)
			t.Errorf("%s: did not panic", path)
		}()
	}
	snap := reg.Snapshot()
	for _, path := range []string{"/boom", "/abort", "/late"} {
		if count(snap, "GET", path, requestmetrics.StatusPanic) != 1 {
			t.Errorf("%s not recorded as panic: %+v", path, snap.Requests)
		}
	}
	if len(snap.InFlight) != 0 {
		t.Fatalf("in-flight must return to zero after a panic: %+v", snap.InFlight)
	}
}

func TestPanicOverRealServerDropsTheConnection(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/boom", func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) })
	})
	srv := httptest.NewServer(h)
	defer srv.Close()
	resp, err := http.Get(srv.URL + "/boom")
	if err == nil {
		resp.Body.Close()
		t.Fatalf("expected a dropped connection, got %d", resp.StatusCode)
	}
	waitFor(t, func() bool { return count(reg.Snapshot(), "GET", "/boom", requestmetrics.StatusPanic) == 1 })
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if cond() {
			return
		}
	}
	t.Fatal("condition not reached")
}

func TestFlushStreamsThroughTheWrapperOverRealServer(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	release := make(chan struct{})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/stream", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, "first\n")
			if err := http.NewResponseController(w).Flush(); err != nil {
				t.Errorf("ResponseController.Flush through the wrapper: %v", err)
			}
			<-release
			_, _ = io.WriteString(w, "second\n")
		})
	})
	srv := httptest.NewServer(h)
	defer srv.Close()
	type read struct {
		line string
		err  error
	}
	got := make(chan read, 1)
	go func() {
		resp, err := http.Get(srv.URL + "/stream")
		if err != nil {
			got <- read{err: err}
			return
		}
		defer resp.Body.Close()
		line, err := bufio.NewReader(resp.Body).ReadString('\n')
		got <- read{line, err}
	}()
	select {
	case r := <-got:
		if r.err != nil || r.line != "first\n" {
			t.Errorf("first chunk: %q %v", r.line, r.err)
		}
	case <-time.After(5 * time.Second):
		t.Errorf("first chunk was not flushed before the handler finished")
	}
	close(release)
}

func TestHijackThroughResponseController(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	done := make(chan error, 1)
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/hijack", func(w http.ResponseWriter, _ *http.Request) {
			conn, rw, err := http.NewResponseController(w).Hijack()
			if err != nil {
				done <- err
				return
			}
			defer conn.Close()
			_, _ = rw.WriteString("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
			done <- rw.Flush()
		})
	})
	srv := httptest.NewServer(h)
	defer srv.Close()
	resp, err := http.Get(srv.URL + "/hijack")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err := <-done; err != nil || string(body) != "ok" {
		t.Fatalf("hijack: %v %q", err, body)
	}
}

func TestClientAbortIsCountedAndInFlightReturnsToZero(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	started := make(chan struct{})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/wait/{id}", func(_ http.ResponseWriter, req *http.Request) {
			close(started)
			<-req.Context().Done()
		})
	})
	srv := httptest.NewServer(h)
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/wait/abc", nil)
	errc := make(chan error, 1)
	go func() { _, err := http.DefaultClient.Do(req); errc <- err }()
	<-started
	inFlight := reg.Snapshot().InFlight
	cancel()
	<-errc
	if len(inFlight) != 1 || inFlight[0].Template != "/wait/{id}" || inFlight[0].Value != 1 {
		t.Fatalf("in flight %+v", inFlight)
	}
	waitFor(t, func() bool { return len(reg.Snapshot().Aborted) == 1 })
	snap := reg.Snapshot()
	if snap.Aborted[0].Template != "/wait/{id}" || snap.Aborted[0].Count != 1 || len(snap.InFlight) != 0 {
		t.Fatalf("%+v", snap)
	}
}

func TestLatencyHistogramWithInjectedClock(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{Now: stepClock(30 * time.Millisecond)})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/x", func(http.ResponseWriter, *http.Request) {}).Methods("GET")
	})
	serve(h, "GET", "/x")
	serve(h, "GET", "/x")
	snap := reg.Snapshot()
	if len(snap.Latency) != 1 {
		t.Fatalf("%+v", snap.Latency)
	}
	l := snap.Latency[0]
	if l.Count != 2 || l.SumSeconds < 0.0599 || l.SumSeconds > 0.0601 {
		t.Fatalf("count %d sum %v", l.Count, l.SumSeconds)
	}
	for _, b := range l.Buckets {
		wantLE := b.Inf || b.UpperBound >= 0.05
		want := uint64(0)
		if wantLE {
			want = 2
		}
		if b.Cumulative != want {
			t.Errorf("bucket %+v want %d", b, want)
		}
	}
}

func TestTextRendering(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{Now: stepClock(time.Millisecond)})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/api/teams/{id}", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) }).Methods("GET")
	})
	serve(h, "GET", "/api/teams/9")
	text := reg.Snapshot().Text()
	for _, want := range []string{
		`decksupervisor_http_requests_total{method="GET",template="/api/teams/{id}",status="200"} 1`,
		`decksupervisor_http_request_duration_seconds_bucket{method="GET",template="/api/teams/{id}",le="0.005"} 1`,
		`decksupervisor_http_request_duration_seconds_bucket{method="GET",template="/api/teams/{id}",le="+Inf"} 1`,
		`decksupervisor_http_request_duration_seconds_count{method="GET",template="/api/teams/{id}"} 1`,
	} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q in\n%s", want, text)
		}
	}
}

func TestRegistriesShareNothing(t *testing.T) {
	a := requestmetrics.New(requestmetrics.Options{})
	b := requestmetrics.New(requestmetrics.Options{})
	ha := build(a, func(r *mux.Router) { r.HandleFunc("/x", func(http.ResponseWriter, *http.Request) {}) })
	serve(ha, "GET", "/x")
	if len(b.Snapshot().Requests) != 0 || len(a.Snapshot().Requests) != 1 {
		t.Fatalf("a=%+v b=%+v", a.Snapshot().Requests, b.Snapshot().Requests)
	}
}

func TestConcurrentRequestsCountExactly(t *testing.T) {
	reg := requestmetrics.New(requestmetrics.Options{})
	h := build(reg, func(r *mux.Router) {
		r.HandleFunc("/c/{id}", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(202) })
	})
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				serve(h, "GET", "/c/"+time.Duration(j).String())
			}
		}()
	}
	wg.Wait()
	snap := reg.Snapshot()
	if got := count(snap, "GET", "/c/{id}", "202"); got != 1000 || len(snap.InFlight) != 0 {
		t.Fatalf("count %d inflight %+v", got, snap.InFlight)
	}
}

func TestTheRequestIsPassedOnUntouched(t *testing.T) {
	// Handlers replace r.Body on the request net/http gave them; that must stay
	// the same request, so the layer must not copy it or swap its context.
	reg := requestmetrics.New(requestmetrics.Options{})
	var seen *http.Request
	h := reg.Middleware(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { seen = r }))
	req := httptest.NewRequest("GET", "/x", nil)
	h.ServeHTTP(httptest.NewRecorder(), req)
	if seen != req {
		t.Fatal("the middleware replaced the *http.Request")
	}
}

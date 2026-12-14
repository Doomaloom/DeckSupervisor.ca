package candidate

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

func handlerEntry(method, tpl string, f http.HandlerFunc) Entry {
	return Entry{Method: method, Template: tpl, Handler: f}
}

// TestProbeResponseBodyOrder: the framework does not read, buffer or limit the
// body of a standard route before the handler runs. The handler answers while
// the client still holds back most of the body; the legacy 64 MiB handler cap
// and its error text survive; a handler that never reads leaves the framework
// idle.
func TestProbeResponseBodyOrder(t *testing.T) {
	var seen atomic.Int64
	first := make(chan struct{}, 1)
	h := handlerEntry("POST", "/early", func(w http.ResponseWriter, r *http.Request) {
		// Auth-style early answer: never touches the body.
		w.WriteHeader(http.StatusUnauthorized)
		io.WriteString(w, "Unauthorized\n")
		seen.Store(0)
		first <- struct{}{}
	})
	p := miniPair(t, "", h)
	for name, base := range map[string]string{"legacy": p.legacy.URL, "candidate": p.cand.URL} {
		conn, err := net.Dial("tcp", strings.TrimPrefix(base, "http://"))
		if err != nil {
			t.Fatal(err)
		}
		fmt.Fprintf(conn, "POST /early HTTP/1.1\r\nHost: x\r\nContent-Length: 104857600\r\nContent-Type: application/json\r\n\r\n{\"a\":")
		_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		buf := make([]byte, 200)
		n, err := conn.Read(buf)
		if err != nil || !bytes.HasPrefix(buf[:n], []byte("HTTP/1.1 401")) {
			t.Errorf("%s: no early 401 while the body is incomplete: %v %q", name, err, buf[:n])
		}
		conn.Close()
		<-first
	}

	// Limits are the handler's: MaxBytesReader cap and its message.
	const cap = 1 << 20
	lim := handlerEntry("POST", "/cap", func(w http.ResponseWriter, r *http.Request) {
		b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, cap))
		fmt.Fprintf(w, "read=%d err=%v", len(b), err)
	})
	big := handlerEntry("POST", "/big", func(w http.ResponseWriter, r *http.Request) {
		n, err := io.Copy(io.Discard, r.Body)
		fmt.Fprintf(w, "read=%d err=%v", n, err)
	})
	p = miniPair(t, "", lim, big)
	for _, size := range []int{cap - 1, cap, cap + 1, 3 << 20} {
		rq := request{Method: "POST", Path: "/cap", Header: http.Header{"Content-Type": {"application/json"}}, Body: bytes.Repeat([]byte("a"), size)}
		if d := p.compare(t, rq); d != "" {
			t.Errorf("cap size %d: %s", size, d)
		}
	}
	for _, ct := range []string{"application/json", "multipart/form-data; boundary=x", "text/plain", "application/x-www-form-urlencoded"} {
		rq := request{Method: "POST", Path: "/big", Header: http.Header{"Content-Type": {ct}}, Body: bytes.Repeat([]byte("a"), 66<<20)}
		if d := p.compare(t, rq); d != "" {
			t.Errorf("66 MiB %s: %s", ct, d)
		}
		if o := do(t, p.cand.URL, rq); string(o.Body) != fmt.Sprintf("read=%d err=<nil>", 66<<20) {
			t.Errorf("66 MiB %s read: %q", ct, o.Body)
		}
	}
}

// TestProbeResponseNativeLimits: a NATIVE framework route (route.Post) reads
// the body first and enforces 2 MiB (JSON) / 16 MiB (multipart) unless raised,
// with the framework's own error body. This is why every legacy route is
// mounted as a standard handler with Limits set to NoLimit.
func TestProbeResponseNativeLimits(t *testing.T) {
	fw, err := laravel.New(laravel.Options{
		Config:     config.FromEnv(config.NewEnv(map[string]string{"APP_ENV": "production", "APP_DEBUG": "false"})),
		Middleware: func(m *laravel.Middleware, _ *config.Config) { m.Global, m.Web, m.API = nil, nil, nil },
		Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
			route.Post("/native", func(r *web.Request) *web.Response { return web.Text("native ok") })
			route.Handle("POST /raw", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n, err := io.Copy(io.Discard, r.Body)
				fmt.Fprintf(w, "read=%d err=%v", n, err)
			}))
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := pairOf(t, http.NotFoundHandler(), fw, nil)
	type row struct{ path, ct string }
	for _, c := range []row{{"/native", "application/json"}, {"/native", "multipart/form-data; boundary=x"}, {"/raw", "application/json"}, {"/raw", "multipart/form-data; boundary=x"}} {
		for _, mib := range []int{1, 3, 17} {
			o := do(t, p.cand.URL, request{Method: "POST", Path: c.path, Header: http.Header{"Content-Type": {c.ct}}, Body: bytes.Repeat([]byte("a"), mib<<20)})
			t.Logf("%-8s %-34s %2d MiB -> %d %q", c.path, c.ct, mib, o.Status, clip(o.Body))
		}
	}
	if o := do(t, p.cand.URL, request{Method: "POST", Path: "/raw", Header: http.Header{"Content-Type": {"application/json"}}, Body: bytes.Repeat([]byte("a"), 3<<20)}); !strings.Contains(string(o.Body), "err=") {
		t.Fatal("unexpected")
	} else if strings.Contains(string(o.Body), "err=<nil>") {
		t.Error("expected the default 2 MiB body limit to apply to a raw route that does not raise it")
	}
	if o := do(t, p.cand.URL, request{Method: "POST", Path: "/native", Header: http.Header{"Content-Type": {"application/json"}}, Body: bytes.Repeat([]byte("a"), 3<<20)}); o.Status != 413 {
		t.Errorf("native 3 MiB JSON: %d", o.Status)
	}
}

// TestProbeResponseMultipart: a handler that parses multipart with the legacy
// 32 MiB memory limit spills to TMPDIR identically, and the temporary files are
// removed by the handler's own cleanup.
func TestProbeResponseMultipart(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	h := handlerEntry("POST", "/mp", func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(32 << 20); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		defer r.MultipartForm.RemoveAll()
		f, hd, err := r.FormFile("file")
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		defer f.Close()
		n, _ := io.Copy(io.Discard, f)
		entries, _ := os.ReadDir(tmp)
		fmt.Fprintf(w, "file=%s size=%d spilled=%d", hd.Filename, n, len(entries))
	})
	p := miniPair(t, "", h)
	for _, mib := range []int{1, 31, 33, 48} {
		var b bytes.Buffer
		mw := multipart.NewWriter(&b)
		fw, _ := mw.CreateFormFile("file", "x.csv")
		fw.Write(bytes.Repeat([]byte("a,b\n"), mib<<18))
		mw.Close()
		rq := request{Method: "POST", Path: "/mp", Header: http.Header{"Content-Type": {mw.FormDataContentType()}}, Body: b.Bytes()}
		l, c := do(t, p.legacy.URL, rq), do(t, p.cand.URL, rq)
		if d := diff(l, c); d != "" {
			t.Errorf("%d MiB: %s", mib, d)
		}
		t.Logf("%2d MiB multipart: %s", mib, c.Body)
	}
	if entries, _ := os.ReadDir(tmp); len(entries) != 0 {
		t.Errorf("%d temporary files left in TMPDIR", len(entries))
	}
}

// TestProbeResponseStreaming: bytes written and flushed by the handler reach the
// client before the handler returns; chunked framing and header order match.
func TestProbeResponseStreaming(t *testing.T) {
	release := make(chan struct{})
	h := handlerEntry("GET", "/stream", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(200)
		io.WriteString(w, "one\n")
		w.(http.Flusher).Flush()
		select {
		case <-release:
		case <-r.Context().Done():
			return
		case <-time.After(5 * time.Second):
		}
		io.WriteString(w, "two\n")
	})
	p := miniPair(t, "", h)
	for name, base := range map[string]string{"legacy": p.legacy.URL, "candidate": p.cand.URL} {
		resp, err := http.Get(base + "/stream")
		if err != nil {
			t.Fatal(err)
		}
		buf := make([]byte, 4)
		start := time.Now()
		if _, err := io.ReadFull(resp.Body, buf); err != nil || string(buf) != "one\n" || time.Since(start) > 2*time.Second {
			t.Errorf("%s: first flushed chunk not delivered early: %v %q", name, err, buf)
		}
		release <- struct{}{}
		rest, _ := io.ReadAll(resp.Body)
		if string(rest) != "two\n" || len(resp.TransferEncoding) != 1 || resp.TransferEncoding[0] != "chunked" {
			t.Errorf("%s: rest %q te %v", name, rest, resp.TransferEncoding)
		}
		resp.Body.Close()
	}
}

// TestProbeResponseCancellation: when the client goes away the handler's
// request context is cancelled (promptly), in both stacks.
func TestProbeResponseCancellation(t *testing.T) {
	got := make(chan string, 2)
	h := handlerEntry("GET", "/wait", func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "started\n")
		w.(http.Flusher).Flush()
		select {
		case <-r.Context().Done():
			got <- "cancelled: " + context.Cause(r.Context()).Error()
		case <-time.After(5 * time.Second):
			got <- "timeout"
		}
	})
	p := miniPair(t, "", h)
	for name, base := range map[string]string{"legacy": p.legacy.URL, "candidate": p.cand.URL} {
		ctx, cancel := context.WithCancel(context.Background())
		req, _ := http.NewRequestWithContext(ctx, "GET", base+"/wait", nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		buf := make([]byte, 8)
		io.ReadFull(resp.Body, buf)
		start := time.Now()
		cancel()
		resp.Body.Close()
		select {
		case m := <-got:
			t.Logf("%s: %s after %v", name, m, time.Since(start).Round(time.Millisecond))
			if !strings.HasPrefix(m, "cancelled") {
				t.Errorf("%s: %s", name, m)
			}
		case <-time.After(6 * time.Second):
			t.Fatalf("%s: no signal", name)
		}
	}
}

// TestProbeResponsePanic: a panic in a standard handler. Legacy: net/http aborts
// the connection (client sees EOF, no status). The candidate must match: the
// framework does not recover panics raised while a standard handler streams.
func TestProbeResponsePanic(t *testing.T) {
	before := handlerEntry("GET", "/panic", func(w http.ResponseWriter, r *http.Request) { panic("boom secret-panic-value") })
	after := handlerEntry("GET", "/panic-after", func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "partial")
		w.(http.Flusher).Flush()
		panic(errors.New("late boom"))
	})
	abort := handlerEntry("GET", "/abort", func(w http.ResponseWriter, r *http.Request) { panic(http.ErrAbortHandler) })
	p := miniPair(t, "", before, after, abort)
	for _, path := range []string{"/panic", "/panic-after", "/abort"} {
		l, c := do(t, p.legacy.URL, request{Method: "GET", Path: path}), do(t, p.cand.URL, request{Method: "GET", Path: path})
		t.Logf("%-12s legacy: status=%d err=%q body=%q | candidate: status=%d err=%q body=%q", path, l.Status, l.Err, l.Body, c.Status, c.Err, c.Body)
		if d := diff(l, c); d != "" {
			t.Errorf("%s: %s", path, d)
		}
	}
}

// (The /slow row below shows the route timeout does not cut a standard handler:
// the handler runs while the response is written, after the timeout wrapper has
// already returned.)
//
// TestProbeResponseFrameworkErrors: what the framework itself answers when it,
// not the handler, decides. None of these is reachable through the candidate's
// mounting (the catch-all removes 404/405 and routes have no limits or
// timeouts); the rows record what a native or default route would send.
func TestProbeResponseFrameworkErrors(t *testing.T) {
	fw, err := laravel.New(laravel.Options{
		Config:     config.FromEnv(config.NewEnv(map[string]string{"APP_ENV": "production", "APP_DEBUG": "false"})),
		Middleware: func(m *laravel.Middleware, _ *config.Config) { m.Global, m.Web, m.API = nil, nil, nil },
		Routes: laravel.Routes{Bare: func(route *routing.Router, _ *config.Config) {
			route.Get("/native-get", func(r *web.Request) *web.Response { return web.JSON(map[string]string{"status": "ok"}) })
			route.Post("/native-panic", func(r *web.Request) *web.Response { panic("native boom secret-panic-value") })
			route.Handle("GET /slow", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				<-r.Context().Done()
			})).Timeout(200 * time.Millisecond)
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := pairOf(t, http.NotFoundHandler(), fw, nil)
	for _, rq := range []request{
		{Method: "GET", Path: "/missing"},
		{Method: "POST", Path: "/native-get"},
		{Method: "GET", Path: "/native-get"},
		{Method: "POST", Path: "/native-panic"},
		{Method: "GET", Path: "/slow", Timeout: 1500 * time.Millisecond},
		{Method: "POST", Path: "/native-panic", Header: http.Header{"Accept": {"application/json"}}},
	} {
		o := do(t, p.cand.URL, rq)
		t.Logf("%-5s %-14s -> %d ct=%q body=%q", rq.Method, rq.Path, o.Status, o.Header.Get("Content-Type"), clip(o.Body))
	}
}

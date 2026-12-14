package candidate

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/rs/cors"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
)

// pair is a legacy server and a candidate server on loopback ephemeral ports,
// built with the same configuration. The static directory defaults to one that
// does not exist, like the production image.
type pair struct {
	legacy, cand *httptest.Server
	candApp      *App
}

func newPair(t *testing.T, static string, cfg config.Source, opts Options) *pair {
	t.Helper()
	if static == "" {
		static = filepath.Join(t.TempDir(), "missing-dist")
	}
	if cfg == nil {
		cfg = config.Static(config.Config{Port: "0"})
	}
	l, err := app.New(cfg, app.Deps{StaticDir: static})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	opts.StaticDir = static
	c, closeC, err := NewStandalone(cfg, app.Deps{StaticDir: static}, opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeC() })
	return pairOf(t, l.Handler(), c.Handler(), c)
}

func pairOf(t *testing.T, legacy, cand http.Handler, c *App) *pair {
	t.Helper()
	p := &pair{legacy: httptest.NewServer(legacy), cand: httptest.NewServer(cand), candApp: c}
	t.Cleanup(p.legacy.Close)
	t.Cleanup(p.cand.Close)
	return p
}

// miniPair builds both stacks over the same hand-written entries (instead of
// the production inventory): the legacy side is a gorilla router plus the static
// handler plus CORS, the candidate side goes through the real adapters.
func miniPair(t *testing.T, static string, entries ...Entry) *pair {
	t.Helper()
	if static == "" {
		static = filepath.Join(t.TempDir(), "missing-dist")
	}
	fs := http.FileServer(http.Dir(static))
	legacy := legacyFront(entries, fs)
	k, err := newKernel(groupedEntries(entries, fs), fs, Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = k.app.Close() })
	return pairOf(t, legacy, front(k, []string{"http://localhost:3000"}), nil)
}

func groupedEntries(entries []Entry, static http.Handler) []Entry {
	g, _ := Group(entries, static)
	return g
}

// request is one wire request. Path is sent verbatim (escapes untouched).
type request struct {
	Method  string
	Path    string
	Header  http.Header
	Body    []byte
	Host    string
	Timeout time.Duration
}

// observed is what a client sees.
type observed struct {
	Status  int
	Header  http.Header
	Cookies []string
	Body    []byte
	Err     string
}

var ignoredHeaders = map[string]bool{"Date": true, "Content-Length": true, "Connection": true, "Keep-Alive": true}

func do(t *testing.T, base string, rq request) observed {
	t.Helper()
	return rawDo(t, strings.TrimPrefix(base, "http://"), rq)
}

// rawDo writes the request line byte for byte over a TCP connection (HTTP/1.1,
// one request per connection, redirects never followed, no decompression) and
// parses the reply.
func rawDo(t *testing.T, addr string, rq request) observed {
	t.Helper()
	conn, err := net.DialTimeout("tcp", addr, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(cmpDur(rq.Timeout, 30*time.Second)))
	host := addr
	if rq.Host != "" {
		host = rq.Host
	}
	var b bytes.Buffer
	fmt.Fprintf(&b, "%s %s HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n", rq.Method, rq.Path, host)
	for k, v := range rq.Header {
		for _, vv := range v {
			fmt.Fprintf(&b, "%s: %s\r\n", k, vv)
		}
	}
	if len(rq.Body) > 0 || rq.Method == "POST" || rq.Method == "PUT" || rq.Method == "PATCH" {
		fmt.Fprintf(&b, "Content-Length: %d\r\n", len(rq.Body))
	}
	b.WriteString("\r\n")
	b.Write(rq.Body)
	// The server may answer (and close) before it has read the whole body, so
	// writing happens on the side and only the reply decides the outcome.
	go func() { _, _ = conn.Write(b.Bytes()) }()
	resp, err := http.ReadResponse(bufio.NewReader(conn), &http.Request{Method: rq.Method})
	if err != nil {
		return observed{Err: errClass(err)}
	}
	defer resp.Body.Close()
	body, rerr := io.ReadAll(resp.Body)
	o := observed{Status: resp.StatusCode, Header: http.Header{}, Body: body}
	if rerr != nil {
		o.Err = "body:" + errClass(rerr)
	}
	for k, v := range resp.Header {
		if ignoredHeaders[k] {
			continue
		}
		if k == "Set-Cookie" {
			o.Cookies = slices.Clone(v)
			continue
		}
		o.Header[k] = slices.Clone(v)
	}
	return o
}

func cmpDur(d, def time.Duration) time.Duration {
	if d == 0 {
		return def
	}
	return d
}

func errClass(err error) string {
	s := err.Error()
	switch {
	case strings.Contains(s, "EOF"):
		return "EOF"
	case strings.Contains(s, "reset"), strings.Contains(s, "broken pipe"):
		return "connection closed"
	case strings.Contains(s, "timeout") || strings.Contains(s, "deadline"):
		return "timeout"
	}
	return s
}

// diff returns "" when a and b are identical, else a one-line description.
func diff(a, b observed) string {
	var out []string
	a, b = hideHosts(a), hideHosts(b)
	if a.Err != b.Err {
		out = append(out, fmt.Sprintf("error %q vs %q", a.Err, b.Err))
	}
	if a.Status != b.Status {
		out = append(out, fmt.Sprintf("status %d vs %d", a.Status, b.Status))
	}
	keys := map[string]bool{}
	for k := range a.Header {
		keys[k] = true
	}
	for k := range b.Header {
		keys[k] = true
	}
	var names []string
	for k := range keys {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		if !slices.Equal(a.Header[k], b.Header[k]) {
			out = append(out, fmt.Sprintf("header %s %q vs %q", k, a.Header[k], b.Header[k]))
		}
	}
	if !slices.Equal(a.Cookies, b.Cookies) {
		out = append(out, fmt.Sprintf("cookies %q vs %q", a.Cookies, b.Cookies))
	}
	if !bytes.Equal(a.Body, b.Body) {
		out = append(out, fmt.Sprintf("body %q vs %q", clip(a.Body), clip(b.Body)))
	}
	return strings.Join(out, "; ")
}

func clip(b []byte) string {
	if len(b) > 120 {
		return string(b[:120]) + "..."
	}
	return string(b)
}

// compare runs rq on both servers and reports a difference, if any.
func (p *pair) compare(t *testing.T, rq request) string {
	t.Helper()
	return diff(do(t, p.legacy.URL, rq), do(t, p.cand.URL, rq))
}

// hideHosts replaces loopback host:port pairs in header values (Location) so
// two servers on different ports compare equal.
func hideHosts(o observed) observed {
	h := http.Header{}
	for k, v := range o.Header {
		vv := make([]string, len(v))
		for i, s := range v {
			vv[i] = hostPort.ReplaceAllString(s, "http://HOST")
		}
		h[k] = vv
	}
	o.Header = h
	o.Body = hostPort.ReplaceAll(o.Body, []byte("http://HOST"))
	o.Body = bareHostPort.ReplaceAll(o.Body, []byte("HOST"))
	return o
}

var bareHostPort = regexp.MustCompile(`127\.0\.0\.1:\d+`)

var hostPort = regexp.MustCompile(`http://127\.0\.0\.1:\d+`)

// legacyFront is the legacy composition over hand-written entries: gorilla
// router, static fallback, CORS (the order internal/app.New uses).
func legacyFront(entries []Entry, static http.Handler) http.Handler {
	r := mux.NewRouter()
	for _, e := range entries {
		r.Handle(e.Template, e.Handler).Methods(e.Method)
	}
	r.PathPrefix("/").Handler(static)
	return cors.New(cors.Options{AllowedOrigins: []string{"http://localhost:3000"}, AllowedMethods: []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}, AllowedHeaders: []string{"*"}, AllowCredentials: true}).Handler(r)
}

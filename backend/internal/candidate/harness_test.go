package candidate

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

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
	p := &pair{legacy: httptest.NewServer(l.Handler()), cand: httptest.NewServer(c.Handler()), candApp: c}
	t.Cleanup(p.legacy.Close)
	t.Cleanup(p.cand.Close)
	return p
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
	client := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport:     &http.Transport{DisableCompression: true, DisableKeepAlives: true},
		Timeout:       cmpDur(rq.Timeout, 30*time.Second),
	}
	req, err := http.NewRequest(rq.Method, base+"/", bytes.NewReader(rq.Body))
	if err != nil {
		t.Fatal(err)
	}
	// Send the path exactly as given, bypassing URL normalisation.
	req.URL.Path, req.URL.RawPath = "", ""
	req.URL.Opaque = ""
	reqURI := rq.Path
	if i := strings.IndexByte(reqURI, '?'); i >= 0 {
		req.URL.RawQuery = reqURI[i+1:]
		reqURI = reqURI[:i]
	}
	req.URL.Opaque = "//" + req.URL.Host + reqURI
	for k, v := range rq.Header {
		req.Header[k] = v
	}
	if rq.Host != "" {
		req.Host = rq.Host
	}
	resp, err := client.Do(req)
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
	case strings.Contains(s, "reset"):
		return "reset"
	case strings.Contains(s, "timeout") || strings.Contains(s, "deadline"):
		return "timeout"
	}
	return s
}

// diff returns "" when a and b are identical, else a one-line description.
func diff(a, b observed) string {
	var out []string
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

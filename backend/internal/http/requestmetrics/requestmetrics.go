// Package requestmetrics holds process-scoped, in-memory request metrics for one
// server (one app.App). Nothing here is a package global: two Registries never
// share a counter.
//
// What is recorded, per request: a count by (method, route template, status
// code); a latency histogram and an in-flight gauge by (method, route template);
// an "aborted" count (the client went away before the handler returned).
//
// The label is the registered route template, for example
// "/api/sessions/{id}", obtained through the routetemplate seam. A request no
// route claimed gets the one fixed label Unmatched. The raw path, query,
// headers, cookies, body, caller identity, share codes and addresses are never
// read into a label or stored, and an unrecognised HTTP method is folded into
// OtherMethod, so a caller cannot create a series by choosing a string.
//
// The instrumentation is invisible on the wire. It does not recover panics: a
// handler that panics continues to panic with the same value and original stack,
// so net/http drops the connection exactly as before, and the Registry only
// records the outcome with the status label StatusPanic. Header, status, body,
// write order, flushing and connection behaviour are passed through unchanged.
package requestmetrics

import (
	"io"
	"net/http"
	"sort"
	"sync"
	"time"

	"cob-aquatics/internal/http/routetemplate"
)

// Fixed labels.
const (
	// Unmatched labels a request no route claimed, such as a CORS preflight the
	// CORS layer answers before routing.
	Unmatched = "unmatched"
	// OtherMethod labels any HTTP method outside the standard set.
	OtherMethod = "OTHER"
	// StatusPanic labels a request whose handler did not return normally
	// (a panic, including http.ErrAbortHandler, or runtime.Goexit).
	StatusPanic = "panic"
)

// maxTemplates bounds the number of distinct template labels a Registry will
// accept from its Source; a template beyond the bound is labelled Unmatched.
// The production route table has far fewer.
const maxTemplates = 1024

// LatencyBuckets are the fixed histogram upper bounds in seconds. A final +Inf
// bucket is implicit.
var LatencyBuckets = []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60}

// Options configure a Registry. The zero value is production.
type Options struct {
	// Now is the clock used for latency. Nil means time.Now. Tests inject a
	// deterministic clock.
	Now func() time.Time
}

type routeKey struct{ method, template string }
type requestKey struct {
	method, template string
	status           int // StatusPanicCode for a panic
}

// StatusPanicCode is the internal status of a panicked request.
const StatusPanicCode = -1

type histogram struct {
	counts []uint64 // len(LatencyBuckets)+1, non-cumulative
	count  uint64
	sumNs  int64
}

// Registry owns one server's counters.
type Registry struct {
	now       func() time.Time
	mu        sync.Mutex
	requests  map[requestKey]uint64
	latency   map[routeKey]*histogram
	inflight  map[routeKey]int64
	aborted   map[routeKey]uint64
	templates map[string]struct{}
}

// New returns an empty Registry.
func New(opts Options) *Registry {
	now := opts.Now
	if now == nil {
		now = time.Now
	}
	return &Registry{
		now:       now,
		requests:  map[requestKey]uint64{},
		latency:   map[routeKey]*histogram{},
		inflight:  map[routeKey]int64{},
		aborted:   map[routeKey]uint64{},
		templates: map[string]struct{}{},
	}
}

func normalizeMethod(m string) string {
	switch m {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut,
		http.MethodPatch, http.MethodDelete, http.MethodOptions, http.MethodConnect, http.MethodTrace:
		return m
	}
	return OtherMethod
}

// Middleware instruments everything below it. Put it outermost so that requests
// answered before routing (CORS preflight) are counted too.
func (m *Registry) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sw := &statusWriter{ResponseWriter: w, key: routeKey{method: normalizeMethod(r.Method), template: Unmatched}}
		start := m.now()
		m.mu.Lock()
		m.inflight[sw.key]++
		m.mu.Unlock()

		finished := false
		defer func() {
			status := sw.statusOrDefault()
			if !finished {
				status = StatusPanicCode
			}
			elapsed := m.now().Sub(start)
			abort := r.Context().Err() != nil
			m.finish(sw.key, status, elapsed, abort)
		}()
		// The request is passed on as it is: not copied, not given a new
		// context, so handlers that replace r.Body keep affecting the server
		// exactly as before.
		next.ServeHTTP(sw, r)
		finished = true
	})
}

// RouteMiddleware tells the Middleware which route claimed the request. Install
// it where the router has already matched (gorilla/mux: Router.Use). It changes
// nothing about the request or response.
func (m *Registry) RouteMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if sw := findStatusWriter(w); sw != nil {
			if template, ok := routetemplate.Of(r); ok {
				m.route(sw, template)
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (m *Registry) route(c *statusWriter, template string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, known := m.templates[template]; !known {
		if len(m.templates) >= maxTemplates {
			return
		}
		m.templates[template] = struct{}{}
	}
	m.inflight[c.key]--
	if m.inflight[c.key] == 0 {
		delete(m.inflight, c.key)
	}
	c.key.template = template
	m.inflight[c.key]++
}

func (m *Registry) finish(key routeKey, status int, elapsed time.Duration, aborted bool) {
	if elapsed < 0 {
		elapsed = 0
	}
	seconds := elapsed.Seconds()
	bucket := len(LatencyBuckets)
	for i, le := range LatencyBuckets {
		if seconds <= le {
			bucket = i
			break
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.inflight[key]--; m.inflight[key] <= 0 {
		delete(m.inflight, key)
	}
	m.requests[requestKey{key.method, key.template, status}]++
	h := m.latency[key]
	if h == nil {
		h = &histogram{counts: make([]uint64, len(LatencyBuckets)+1)}
		m.latency[key] = h
	}
	h.counts[bucket]++
	h.count++
	h.sumNs += int64(elapsed)
	if aborted {
		m.aborted[key]++
	}
}

// statusWriter records the status the handler produced and otherwise forwards
// every call unchanged. It implements the optional interfaces net/http's own
// writer has that the stack can use (Flusher, io.ReaderFrom, io.StringWriter) and Unwrap for
// http.ResponseController (Hijack, deadlines, full-duplex).
type statusWriter struct {
	http.ResponseWriter
	status int
	wrote  bool
	// key is the series this request is currently counted under (in flight).
	key routeKey
}

// findStatusWriter returns the metrics writer of the request being served, by
// walking the Unwrap chain of w. The route middleware runs on the same
// goroutine as the outer middleware, below it, so no request context or request
// copy is needed to connect them.
func findStatusWriter(w http.ResponseWriter) *statusWriter {
	for w != nil {
		if sw, ok := w.(*statusWriter); ok {
			return sw
		}
		u, ok := w.(interface{ Unwrap() http.ResponseWriter })
		if !ok {
			return nil
		}
		w = u.Unwrap()
	}
	return nil
}

func (s *statusWriter) statusOrDefault() int {
	if s.wrote {
		return s.status
	}
	return http.StatusOK
}

func (s *statusWriter) WriteHeader(code int) {
	// 1xx (except 101) are informational and do not end the response.
	if !s.wrote && (code < 100 || code > 199 || code == http.StatusSwitchingProtocols) {
		s.status, s.wrote = code, true
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusWriter) Write(p []byte) (int, error) {
	s.implicit()
	return s.ResponseWriter.Write(p)
}

// WriteString keeps io.WriteString on the underlying writer's own path.
func (s *statusWriter) WriteString(str string) (int, error) {
	s.implicit()
	if sw, ok := s.ResponseWriter.(io.StringWriter); ok {
		return sw.WriteString(str)
	}
	return s.ResponseWriter.Write([]byte(str))
}

func (s *statusWriter) implicit() {
	if !s.wrote {
		s.status, s.wrote = http.StatusOK, true
	}
}

// Flush forwards to the underlying writer (through its own Unwrap chain). Like
// net/http, flushing before any header makes the status an implicit 200.
func (s *statusWriter) Flush() {
	s.implicit()
	_ = http.NewResponseController(s.ResponseWriter).Flush()
}

// ReadFrom keeps net/http's own io.ReaderFrom fast path (sendfile) when the
// underlying writer has it.
func (s *statusWriter) ReadFrom(src io.Reader) (int64, error) {
	s.implicit()
	if rf, ok := s.ResponseWriter.(io.ReaderFrom); ok {
		return rf.ReadFrom(src)
	}
	return io.Copy(struct{ io.Writer }{s.ResponseWriter}, src)
}

// Unwrap lets http.ResponseController reach the underlying writer.
func (s *statusWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// Snapshot is a consistent copy of every series, sorted for stable output.
type Snapshot struct {
	Requests []RequestSeries
	Latency  []LatencySeries
	InFlight []GaugeSeries
	Aborted  []CountSeries
}

// RequestSeries is the count of one (method, template, status).
type RequestSeries struct {
	Method, Template string
	Status           string // "200", ..., or StatusPanic
	Count            uint64
}

// CountSeries is a count by (method, template).
type CountSeries struct {
	Method, Template string
	Count            uint64
}

// GaugeSeries is a gauge by (method, template).
type GaugeSeries struct {
	Method, Template string
	Value            int64
}

// Bucket is one cumulative histogram bucket. The last has UpperBound +Inf
// (reported as Inf=true).
type Bucket struct {
	UpperBound float64
	Inf        bool
	Cumulative uint64
}

// LatencySeries is the histogram of one (method, template).
type LatencySeries struct {
	Method, Template string
	Buckets          []Bucket
	Count            uint64
	SumSeconds       float64
}

// Snapshot copies the current state.
func (m *Registry) Snapshot() Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	var s Snapshot
	for k, n := range m.requests {
		status := StatusPanic
		if k.status != StatusPanicCode {
			status = itoa(k.status)
		}
		s.Requests = append(s.Requests, RequestSeries{k.method, k.template, status, n})
	}
	for k, n := range m.aborted {
		s.Aborted = append(s.Aborted, CountSeries{k.method, k.template, n})
	}
	for k, v := range m.inflight {
		s.InFlight = append(s.InFlight, GaugeSeries{k.method, k.template, v})
	}
	for k, h := range m.latency {
		ls := LatencySeries{Method: k.method, Template: k.template, Count: h.count, SumSeconds: float64(h.sumNs) / 1e9}
		var cum uint64
		for i := range h.counts {
			cum += h.counts[i]
			b := Bucket{Cumulative: cum}
			if i < len(LatencyBuckets) {
				b.UpperBound = LatencyBuckets[i]
			} else {
				b.Inf = true
			}
			ls.Buckets = append(ls.Buckets, b)
		}
		s.Latency = append(s.Latency, ls)
	}
	sort.Slice(s.Requests, func(i, j int) bool {
		a, b := s.Requests[i], s.Requests[j]
		if a.Template != b.Template {
			return a.Template < b.Template
		}
		if a.Method != b.Method {
			return a.Method < b.Method
		}
		return a.Status < b.Status
	})
	byRoute := func(at func(i int) (string, string)) func(i, j int) bool {
		return func(i, j int) bool {
			ti, mi := at(i)
			tj, mj := at(j)
			if ti != tj {
				return ti < tj
			}
			return mi < mj
		}
	}
	sort.Slice(s.Aborted, byRoute(func(i int) (string, string) { return s.Aborted[i].Template, s.Aborted[i].Method }))
	sort.Slice(s.InFlight, byRoute(func(i int) (string, string) { return s.InFlight[i].Template, s.InFlight[i].Method }))
	sort.Slice(s.Latency, byRoute(func(i int) (string, string) { return s.Latency[i].Template, s.Latency[i].Method }))
	return s
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [12]byte
	i := len(b)
	neg := n < 0
	if neg {
		n = -n
	}
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

package candidate

import "net/http"

// stripWriter removes the one header the framework adds to every response
// that the legacy server does not send, the request id, just before the
// header block is written. It forwards flushing and keeps the underlying
// writer reachable for http.ResponseController.
type stripWriter struct {
	http.ResponseWriter
	wrote bool
}

func (w *stripWriter) strip() {
	if !w.wrote {
		w.wrote = true
		w.ResponseWriter.Header().Del("X-Request-Id")
	}
}

func (w *stripWriter) WriteHeader(status int) {
	if status >= 200 || status == http.StatusSwitchingProtocols {
		w.strip()
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *stripWriter) Write(p []byte) (int, error) {
	w.strip()
	return w.ResponseWriter.Write(p)
}

func (w *stripWriter) Flush() {
	w.strip()
	_ = http.NewResponseController(w.ResponseWriter).Flush()
}

func (w *stripWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

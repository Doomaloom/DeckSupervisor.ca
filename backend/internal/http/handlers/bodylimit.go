package handlers

import (
	"io"
	"net/http"
)

// limitBody is http.MaxBytesReader over the server's own writer.
//
// net/http's MaxBytesReader tells the connection to close after the reply by
// asserting an unexported interface on the writer it is given. A wrapped writer
// (the request-metrics layer wraps every response writer) does not carry that
// method, so a body that exceeds its limit would no longer close the
// connection cleanly and the client could see a connection reset instead of the
// handler's response. limitBody walks the writer's Unwrap chain to the writer
// net/http made, so the limit behaves exactly as with no wrapper at all.
//
// Every body limit in this package must go through limitBody;
// TestBodyLimitsGoThroughLimitBody enforces that.
func limitBody(w http.ResponseWriter, body io.ReadCloser, n int64) io.ReadCloser {
	for {
		u, ok := w.(interface{ Unwrap() http.ResponseWriter })
		if !ok {
			break
		}
		next := u.Unwrap()
		if next == nil {
			break
		}
		w = next
	}
	return http.MaxBytesReader(w, body, n)
}

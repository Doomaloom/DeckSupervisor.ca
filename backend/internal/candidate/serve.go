package candidate

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

// PrefixOwner returns a Legacy selector from a comma-separated list of path
// prefixes: an entry whose template starts with one of them stays with the
// legacy router. An empty list keeps nothing in legacy.
func PrefixOwner(list string) func(Entry) bool {
	var prefixes []string
	for _, p := range strings.Split(list, ",") {
		if p = strings.TrimSpace(p); p != "" {
			prefixes = append(prefixes, p)
		}
	}
	if len(prefixes) == 0 {
		return nil
	}
	return func(e Entry) bool {
		for _, p := range prefixes {
			if strings.HasPrefix(e.Template, p) {
				return true
			}
		}
		return false
	}
}

// ServeStd serves h on addr with a plain net/http server, which has no
// timeouts (as in the legacy entry point), until ctx is cancelled or the
// process gets SIGINT or SIGTERM. It then stops accepting connections and
// waits up to grace for requests in flight. The legacy entry point has no
// graceful stop at all; this is the candidate's explicit addition.
func ServeStd(ctx context.Context, addr string, h http.Handler, grace time.Duration, ready func(net.Addr)) error {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	if ready != nil {
		ready(ln.Addr())
	}
	ctx, release := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer release()

	srv := &http.Server{Handler: h}
	served := make(chan error, 1)
	go func() { served <- srv.Serve(ln) }()
	select {
	case err := <-served:
		return err
	case <-ctx.Done():
	}
	release()
	shutdown, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		_ = srv.Close()
		return err
	}
	if err := <-served; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

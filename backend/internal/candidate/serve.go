package candidate

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	"unicode"
)

// ParsePrefixes parses a comma-separated list of legacy path prefixes (the
// CANDIDATE_LEGACY value) strictly. A blank list is no prefixes. Anything else
// that is malformed is an error, never silently skipped: an empty element, a
// prefix without a leading "/", or one containing whitespace, control
// characters, "?" or "#". A prefix that parses but matches no route is caught
// later, when New checks it against the inventory.
func ParsePrefixes(list string) ([]string, error) {
	if strings.TrimSpace(list) == "" {
		return nil, nil
	}
	var prefixes []string
	for i, raw := range strings.Split(list, ",") {
		p := strings.TrimSpace(raw)
		switch {
		case p == "":
			return nil, fmt.Errorf("legacy prefix list: element %d is empty", i+1)
		case !strings.HasPrefix(p, "/"):
			return nil, fmt.Errorf("legacy prefix %q: must start with \"/\"", p)
		case strings.ContainsFunc(p, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) || r == '?' || r == '#' }):
			return nil, fmt.Errorf("legacy prefix %q: must not contain whitespace, control characters, \"?\" or \"#\"", p)
		}
		prefixes = append(prefixes, p)
	}
	return prefixes, nil
}

// PrefixOwner returns a Legacy selector from a comma-separated list of path
// prefixes: an entry whose template starts with one of them stays with the
// legacy router. It is lenient (blank elements are skipped, nothing is
// validated) and meant for tests with literal input; the binary uses
// ParsePrefixes with Options.LegacyPrefixes, which fail at startup.
func PrefixOwner(list string) func(Entry) bool {
	var prefixes []string
	for _, p := range strings.Split(list, ",") {
		if p = strings.TrimSpace(p); p != "" {
			prefixes = append(prefixes, p)
		}
	}
	return prefixesOwner(prefixes)
}

func prefixesOwner(prefixes []string) func(Entry) bool {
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

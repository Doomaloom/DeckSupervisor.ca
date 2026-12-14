// Command candidate is the Laravel Go candidate entry point. It serves the same
// HTTP contract as cmd/server with the framework's router behind the legacy
// CORS and static fallback. cmd/server is untouched and remains the production
// binary.
//
// Environment: PORT (default 8080, as cmd/server), the same Supabase variables
// as cmd/server (read per request by the handlers), CANDIDATE_LEGACY (comma
// separated path prefixes that stay with the legacy router). The framework
// reads no other variable and no .env file. The server loop is a plain
// net/http server (no timeouts, like cmd/server) that stops gracefully on
// SIGINT/SIGTERM; the framework's own Serve cannot wrap the legacy CORS and
// path cleaning, so it is not used.
package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"time"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/candidate"
	"cob-aquatics/internal/config"
)

func main() {
	cfg := config.FromOS()
	// CANDIDATE_LEGACY is validated: a malformed prefix, or one that matches no
	// route, stops the process instead of leaving everything with the framework.
	prefixes, err := candidate.ParsePrefixes(os.Getenv("CANDIDATE_LEGACY"))
	if err != nil {
		log.Fatalf("candidate: CANDIDATE_LEGACY: %v", err)
	}
	server, closeAll, err := candidate.NewStandalone(cfg, app.Deps{StaticDir: app.DefaultStaticDir}, candidate.Options{
		LogWriter:      os.Stderr,
		LegacyPrefixes: prefixes,
	})
	if err != nil {
		log.Fatal(err)
	}
	defer closeAll()
	framework, legacy := server.Ownership()
	log.Printf("candidate: routes owned by framework=%d legacy=%d legacy_prefixes=%q", framework, legacy, prefixes)

	addr := ":" + cfg.Load().Port
	if err := candidate.ServeStd(context.Background(), addr, server.Handler(), 20*time.Second, func(a net.Addr) { fmt.Printf("Candidate server running on %s\n", a) }); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

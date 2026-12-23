// Command candidate serves the guarded API from cmd/server through Laravel Go.
// CANDIDATE_LEGACY assigns comma-separated path prefixes to Gorilla mux for
// routing comparisons. Both routers share the same handlers, configuration
// and request checks. The framework ignores process settings and .env files.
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

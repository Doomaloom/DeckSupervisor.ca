package main

import (
	"fmt"
	"log"
	"net/http"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/config"
)

func main() {
	cfg := config.FromOS()
	server, err := app.New(cfg, app.Deps{StaticDir: app.DefaultStaticDir})
	if err != nil {
		log.Fatal(err)
	}
	defer server.Close()

	port := cfg.Load().Port

	fmt.Printf("Server running on port %s\n", port)
	// As before, a failure to listen is not reported and ends the process
	// normally; there is no graceful shutdown.
	http.ListenAndServe(":"+port, server.Handler())
}

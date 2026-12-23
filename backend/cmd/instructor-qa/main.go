// Command instructor-qa serves a disposable local provider. QA_STACK selects
// the HTTP router. Both routers run the same guarded API and local settings.
package main

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"log"
	"net/http"
	"os"

	"cob-aquatics/internal/app"
	"cob-aquatics/internal/candidate"
	"cob-aquatics/internal/config"
)

const stackCandidate = "candidate"

// Keep the test server isolated from hosted projects and production keys.
func localConfig() (config.Source, error) {
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	settings := map[string]string{
		config.EnvSupabaseURL:     "http://127.0.0.1:18081",
		config.EnvSupabaseAnonKey: "instructor-qa-anon",
		config.EnvServiceRoleKey:  "sb_secret_disposable_results_qa",
		config.EnvAllowedOrigins:  "http://127.0.0.1:18082,http://127.0.0.1:18080",
		config.EnvSessionKey:      base64.StdEncoding.EncodeToString(key),
		config.EnvDataVersion:     os.Getenv(config.EnvDataVersion),
	}
	return config.FromLookup(func(name string) (string, bool) {
		value, ok := settings[name]
		return value, ok
	}), nil
}

// Keep the QA_STACK labels stable for scripts that verify which router ran.
func build(stack string) (http.Handler, func(), string, error) {
	cfg, err := localConfig()
	if err != nil {
		return nil, nil, "", err
	}
	switch stack {
	case "", "legacy":
		a, err := app.New(cfg, app.Deps{})
		if err != nil {
			return nil, nil, "", err
		}
		return a.Handler(), func() { _ = a.Close() }, "instructor-qa: stack=legacy", nil
	case stackCandidate:
		a, closeAll, err := candidate.NewStandalone(cfg, app.Deps{}, candidate.Options{})
		if err != nil {
			return nil, nil, "", err
		}
		framework, legacy := a.Ownership()
		return a.Handler(), func() { _ = closeAll() }, fmt.Sprintf("instructor-qa: stack=candidate routes owned by framework=%d legacy=%d", framework, legacy), nil
	}
	return nil, nil, "", fmt.Errorf("QA_STACK %q is not \"legacy\" or %q", stack, stackCandidate)
}

func main() {
	handler, closeAll, line, err := build(os.Getenv("QA_STACK"))
	if err != nil {
		log.Fatal(err)
	}
	defer closeAll()
	log.Print(line)
	log.Fatal(http.ListenAndServe("127.0.0.1:18080", handler))
}

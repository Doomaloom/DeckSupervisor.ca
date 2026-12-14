// Test-only local server. Credentials and provider URL cannot target a hosted project.
//
// QA_STACK selects what serves the disposable fixture: "legacy" (default, and
// what an unset or empty variable means) is the legacy router, "candidate" is
// the framework candidate with every route owned by it. Nothing else changes:
// the same provider, database, address and environment. The first line the
// server logs names the stack that is serving.
package main

import (
	"cob-aquatics/internal/app"
	"cob-aquatics/internal/candidate"
	httpapi "cob-aquatics/internal/http"
	"fmt"
	"log"
	"net/http"
	"os"
)

// stackCandidate is the QA_STACK value that selects the candidate.
const stackCandidate = "candidate"

// build returns the handler for the requested stack, a closer, and the line
// that identifies the stack (logged at start so a script can prove it).
func build(stack string) (http.Handler, func(), string, error) {
	switch stack {
	case "", "legacy":
		return httpapi.NewRouter(), func() {}, "instructor-qa: stack=legacy", nil
	case stackCandidate:
		a, closeAll, err := candidate.NewStandalone(nil, app.Deps{StaticDir: app.DefaultStaticDir}, candidate.Options{})
		if err != nil {
			return nil, nil, "", err
		}
		framework, legacy := a.Ownership()
		return a.Handler(), func() { _ = closeAll() }, fmt.Sprintf("instructor-qa: stack=candidate routes owned by framework=%d legacy=%d", framework, legacy), nil
	}
	return nil, nil, "", fmt.Errorf("QA_STACK %q is not \"legacy\" or %q", stack, stackCandidate)
}

func main() {
	os.Setenv("SUPABASE_URL", "http://127.0.0.1:18081")
	os.Setenv("SUPABASE_ANON_KEY", "instructor-qa-anon")
	os.Setenv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_disposable_results_qa")
	handler, closeAll, line, err := build(os.Getenv("QA_STACK"))
	if err != nil {
		log.Fatal(err)
	}
	defer closeAll()
	log.Print(line)
	log.Fatal(http.ListenAndServe("127.0.0.1:18080", handler))
}

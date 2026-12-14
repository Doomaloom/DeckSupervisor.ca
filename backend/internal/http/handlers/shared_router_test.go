package handlers_test

import (
	httpapi "cob-aquatics/internal/http"
)

// sharedRouter is one app-wide route table for tests that create a device share
// in one request and redeem it in another. The in-memory share stores belong to
// the API a router was built from, so every request of such a test must go
// through the same router. (Before the stores became app fields they were
// package globals, which gave the same sharing for free.)
var sharedRouter = httpapi.NewRouter()

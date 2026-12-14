package contract

import (
	"regexp"
	"strings"
)

func regexpOne(expr string) *regexp.Regexp { return regexp.MustCompile(expr) }

func init() { registerFamily("planner", plannerScenarios) }

func plannerScenarios() []Scenario {
	var all []Scenario
	all = append(all, plCreateScenarios()...)
	all = append(all, plJoinScenarios()...)
	all = append(all, plGetScenarios()...)
	all = append(all, plHeartbeatLeaveCloseScenarios()...)
	all = append(all, plDetailsSaveStateScenarios()...)
	all = append(all, plClassScenarios()...)
	all = append(all, plCallRecordScenarios()...)
	all = append(all, plWrongVerbScenarios()...)
	return all
}

// ---- fixtures ----

const plOrigin = "https://planner.example.test"

// plDataset is a small synthetic planner snapshot: two sessions, three classes,
// four participants and two call records. Names, emails and phones are fake.
const plDataset = `{"sourceFileName":"synthetic-roster.csv","importedAt":"2026-01-05T10:00:00Z",` +
	`"sessions":[{"sessionKey":"S-MON-ONE","dayOfWeek":"Monday","sessionSeason":"Winter","sessionYear":2026,"facility":"Test Pool One","classKeys":["K1","K2"]},` +
	`{"sessionKey":"S-TUE-TWO","dayOfWeek":"Tuesday","sessionSeason":"Winter","sessionYear":2026,"facility":"Test Pool Two","classKeys":["K3"]}],` +
	`"classes":[` +
	`{"classKey":"K1","eventId":"E1","sessionKey":"S-MON-ONE","serviceName":"Swim Level 1","dayOfWeek":"Monday","eventTime":"4:00 PM","facility":"Test Pool One","sessionSeason":"Winter","sessionYear":2026,"minimumCapacity":3,"maximumCapacity":6,"bookedCount":2,"waitlistCount":0,"participantIds":["PT1","PT2"],"waitingParticipantIds":[],"laneIndex":0,"planningStatus":"","plannedMoveType":"","plannedMoveTime":"","plannedMoveTargetClassKey":"","barcodeCancelledAt":""},` +
	`{"classKey":"K2","eventId":"E2","sessionKey":"S-MON-ONE","serviceName":"Swim Level 2","dayOfWeek":"Monday","eventTime":"4:30 PM","facility":"Test Pool One","sessionSeason":"Winter","sessionYear":2026,"minimumCapacity":3,"maximumCapacity":6,"bookedCount":1,"waitlistCount":1,"participantIds":["PT3"],"waitingParticipantIds":["PT4"],"laneIndex":1,"planningStatus":"keep","plannedMoveType":"","plannedMoveTime":"","plannedMoveTargetClassKey":"","barcodeCancelledAt":""},` +
	`{"classKey":"K3","eventId":"E3","sessionKey":"S-TUE-TWO","serviceName":"Swim Level 3","dayOfWeek":"Tuesday","eventTime":"5:00 PM","facility":"Test Pool Two","sessionSeason":"Winter","sessionYear":2026,"minimumCapacity":3,"maximumCapacity":6,"bookedCount":0,"waitlistCount":0,"participantIds":[],"waitingParticipantIds":[],"laneIndex":2,"planningStatus":"","plannedMoveType":"","plannedMoveTime":"","plannedMoveTargetClassKey":"","barcodeCancelledAt":""}],` +
	`"participants":[` +
	`{"id":"PT1","classKey":"K1","eventId":"E1","serviceName":"Swim Level 1","name":"Test Swimmer One","phone":"555-0101","email":"swimmer1@example.test","age":"7","attendeeStatus":"Booked"},` +
	`{"id":"PT2","classKey":"K1","eventId":"E1","serviceName":"Swim Level 1","name":"Test Swimmer Two","phone":"555-0102","email":"swimmer2@example.test","age":"8","attendeeStatus":"Booked"},` +
	`{"id":"PT3","classKey":"K2","eventId":"E2","serviceName":"Swim Level 2","name":"Test Swimmer Three","phone":"555-0103","email":"swimmer3@example.test","age":"9","attendeeStatus":"Booked"},` +
	`{"id":"PT4","classKey":"K2","eventId":"E2","serviceName":"Swim Level 2","name":"Test Swimmer Four","phone":"555-0104","email":"swimmer4@example.test","age":"6","attendeeStatus":"Waitlisted"}],` +
	`"callRecords":{"REC-1":{"participantId":"PT1","classKey":"K1","status":"pending","notes":"","offeredAlternativeClassKey":"","acceptedAlternativeClassKey":"","completedAt":"","emailSentAt":"","withdrawRefundAt":"","refundReceiptSentAt":"","reRegisteredAt":"","registrationConfirmationSentAt":""},` +
	`"REC-2":{"participantId":"PT3","classKey":"K2","status":"","notes":"left a message","offeredAlternativeClassKey":"K3","acceptedAlternativeClassKey":"","completedAt":"","emailSentAt":"","withdrawRefundAt":"","refundReceiptSentAt":"","reRegisteredAt":"","registrationConfirmationSentAt":""}}}`

const plCreateBody = `{"displayName":"Host Tester","locationOverrides":{"Test Pool One":"North Pool"},"callbackPhoneNumber":"555-0100","ccEmail":"cc@example.test","dataset":` + plDataset + `}`

// ---- request and step helpers ----

const plCodePath = "/api/planner-shares/{{VAR:CODE}}"

func plHeaders() map[string]string {
	return map[string]string{"Content-Type": "application/json", "Origin": plOrigin}
}

func plPost(path, body string) Request {
	return Request{Method: "POST", Path: path, Header: plHeaders(), Body: body}
}

func plGet(path string) Request {
	return Request{Method: "GET", Path: path, Header: map[string]string{"Origin": plOrigin}}
}

// plRoute posts to a route of the room in {{VAR:CODE}}.
func plRoute(route, body string) Request { return plPost(plCodePath+"/"+route, body) }

// by builds {"participantId":"<id>"<rest>}; rest is "" or starts with a comma.
func by(id, rest string) string { return `{"participantId":"{{VAR:` + id + `}}"` + rest + `}` }

func plStep(req Request, want int) Step { return Step{Request: req, WantStatus: want} }

// The code and ids are never predicted: the create step captures the room code
// (CODE) and the host's id (HOST) from its response, a join step captures the
// guest's id (P2, then P3). CODE_LC is derived from CODE.
var (
	plCodeCapture  = BodyCapture{Pointer: "/session/code", Shape: "share-code"}
	plIDCapture    = BodyCapture{Pointer: "/participantId", Shape: "participant-id"}
	plCreateTarget = "/api/planner-shares"
)

func plCreateStep() Step {
	st := plStep(plPost(plCreateTarget, plCreateBody), 200)
	st.CaptureBody = map[string]BodyCapture{"CODE": plCodeCapture, "HOST": plIDCapture}
	return st
}

// plJoinStep joins as a guest and captures the new id as the run value id.
func plJoinStep(id, name string) Step {
	st := plStep(plRoute("join", `{"displayName":"`+name+`"}`), 200)
	st.CaptureBody = map[string]BodyCapture{id: plIDCapture}
	return st
}

func plRoom() []Step { return []Step{plCreateStep()} }
func plRoomWithGuest() []Step {
	return []Step{plCreateStep(), plJoinStep("P2", "Guest Two")}
}
func plRoomWithTwoGuests() []Step {
	return []Step{plCreateStep(), plJoinStep("P2", "Guest Two"), plJoinStep("P3", "Guest Three")}
}

// plSc builds a planner scenario. When the compared request itself creates a
// room or joins one, its response is captured too (CODE and HOST, or the next
// free guest id), because the golden names those values.
func plSc(name string, before []Step, req Request) Scenario {
	s := Scenario{
		Name: name, Vars: map[string]string{},
		Before: before, Request: req, UpstreamFields: true,
		Gen: plTimeGens(), Rules: plTimeRules(),
		Derive: map[string]Derive{"CODE_LC": {From: "CODE", Op: "lower"}},
	}
	switch {
	case req.Method == "POST" && req.Path == plCreateTarget:
		s.CaptureFinal = map[string]BodyCapture{"CODE": plCodeCapture, "HOST": plIDCapture}
	case req.Method == "POST" && strings.HasSuffix(req.Path, "/join"):
		next := "P2"
		for _, st := range before {
			if _, ok := st.CaptureBody["P2"]; ok {
				next = "P3"
			}
		}
		s.CaptureFinal = map[string]BodyCapture{next: plIDCapture}
	}
	return s
}

func plWithGens(s Scenario, gens ...Gen) Scenario {
	s.Gen = append(append([]Gen(nil), s.Gen...), gens...)
	return s
}

func plWithHeaders(r Request, kv ...string) Request {
	h := map[string]string{}
	for k, v := range r.Header {
		h[k] = v
	}
	for i := 0; i+1 < len(kv); i += 2 {
		if kv[i+1] == "" {
			delete(h, kv[i])
		} else {
			h[kv[i]] = kv[i+1]
		}
	}
	r.Header = h
	return r
}

func plBodyOf(prefix, pad string, total int) string {
	body := prefix + `,"pad":"` + pad + `"}`
	if need := total - len(body); need > 0 {
		body = prefix + `,"pad":"` + pad + strings.Repeat("x", need) + `"}`
	}
	return body
}

// ---- POST /api/planner-shares ----

func plCreateScenarios() []Scenario {
	create := func(body string) Request { return plPost("/api/planner-shares", body) }
	noOrigin := func(r Request) Request { return plWithHeaders(r, "Origin", "") }
	signedVars := sessionVars()
	signedIn := func(s Scenario) Scenario {
		s.Request = plWithHeaders(s.Request, "Cookie", cookieHeader(signedVars)["Cookie"])
		for k, v := range signedVars {
			s.Vars[k] = v
		}
		return s
	}
	withUp := func(s Scenario, up func(*Fake)) Scenario {
		s.Upstream = up
		return s
	}
	const emptyOK = `{"displayName":"Host Tester","dataset":{"classes":[]}}`
	mini := `"dataset":{"classes":[{"classKey":"K1"}]}`

	over := 1<<20 + 1
	list := []Scenario{
		plSc("planner_create_success", nil, create(plCreateBody)),
		plWithGens(plSc("planner_create_no_origin_uses_host", nil, noOrigin(create(plCreateBody))), plHostGen),
		plWithGens(plSc("planner_create_forwarded_https", nil, plWithHeaders(noOrigin(create(plCreateBody)), "X-Forwarded-Proto", "https")), plHostGen),
		plSc("planner_create_origin_trailing_slash", nil, plWithHeaders(create(plCreateBody), "Origin", plOrigin+"///")),
		plSc("planner_create_origin_blank_falls_to_referer", nil, plWithHeaders(create(plCreateBody), "Origin", "   ", "Referer", "http://referer.example.test:8081/some/page?x=1")),
		plWithGens(plSc("planner_create_referer_without_host_ignored", nil, plWithHeaders(create(plCreateBody), "Origin", "", "Referer", "/just/a/path")), plHostGen),
		plSc("planner_create_origin_not_validated", nil, plWithHeaders(create(plCreateBody), "Origin", "javascript:alert(1)//")),
		plSc("planner_create_cors_allowed_origin", nil, plWithHeaders(create(plCreateBody), "Origin", "http://localhost:3000")),
		plSc("planner_create_no_display_name_is_guest", nil, create(`{"callbackPhoneNumber":"555-0100",`+mini+`}`)),
		plSc("planner_create_details_trimmed_and_normalized", nil, create(`{"displayName":"  Spaced Name  ","locationOverrides":{" Test Pool One ":" North Pool ","":"dropped","Blank Value":"   "},"callbackPhoneNumber":"  555-0100  ","ccEmail":"  cc@example.test  ",`+mini+`}`)),
		plSc("planner_create_dataset_null_call_records_normalized", nil, create(`{"dataset":{"classes":[{"classKey":"K1"}],"callRecords":null}}`)),
		plSc("planner_create_dataset_minimal_defaults", nil, create(`{`+mini+`}`)),
		plSc("planner_create_unknown_fields_ignored", nil, create(`{"extra":{"a":1},"displayName":"Host Tester","dataset":{"classes":[{"classKey":"K1","unknown":true}],"unknown":1}}`)),
		plSc("planner_create_trailing_data_accepted", nil, create(`{`+mini+`}{"second":"ignored"} trailing`)),
		plSc("planner_create_empty_dataset", nil, create(emptyOK)),
		plSc("planner_create_empty_object", nil, create(`{}`)),
		plSc("planner_create_dataset_null", nil, create(`{"dataset":null}`)),
		plSc("planner_create_invalid_json", nil, create(`{"dataset":`)),
		plSc("planner_create_empty_body", nil, create(``)),
		plSc("planner_create_not_an_object", nil, create(`[1,2]`)),
		plSc("planner_create_display_name_wrong_type", nil, create(`{"displayName":42,`+mini+`}`)),
		plSc("planner_create_classes_wrong_type", nil, create(`{"dataset":{"classes":"nope"}}`)),
		plSc("planner_create_overrides_wrong_type", nil, create(`{"locationOverrides":["a"],`+mini+`}`)),
		plSc("planner_create_invalid_json_wins_over_empty_dataset", nil, create(`{"dataset":{"classes":[]},`)),
		plSc("planner_create_content_type_not_required", nil, plWithHeaders(create(`{`+mini+`}`), "Content-Type", "text/plain")),
		// No body limit: more than 1 MiB of ignored data is accepted.
		plSc("planner_create_body_over_1mib_accepted", nil, func() Request {
			r := create(plBodyOf(`{`+mini, "", over))
			r.WantBodyLen = over
			return r
		}()),
		plSc("planner_create_body_4mib_accepted", nil, func() Request {
			r := create(plBodyOf(`{`+mini, "", 4<<20))
			r.WantBodyLen = 4 << 20
			return r
		}()),
		plSc("planner_create_wrong_verb_put", nil, Request{Method: "PUT", Path: "/api/planner-shares", Header: plHeaders(), Body: plCreateBody}),
		plSc("planner_create_wrong_verb_get", nil, plGet("/api/planner-shares")),
		plSc("planner_create_wrong_verb_delete", nil, Request{Method: "DELETE", Path: "/api/planner-shares", Header: plHeaders()}),
	}

	// Signed-in callers are not guests; any failure to confirm a session is a guest.
	userOK := func(s Scenario) Scenario { return withUp(signedIn(s), providerUserOK) }
	list = append(list,
		userOK(plSc("planner_create_signed_in_not_guest", nil, create(plCreateBody))),
		withUp(signedIn(plSc("planner_create_session_refused_is_guest", nil, create(plCreateBody))), providerRefuses),
		withUp(signedIn(plSc("planner_create_session_provider_down_is_guest", nil, create(plCreateBody))), providerOutage),
		withUp(signedIn(plSc("planner_create_signed_in_user_without_id_is_guest", nil, create(plCreateBody))), func(f *Fake) {
			f.JSON("GET", "/auth/v1/user", 200, `{"email":"swimmer@example.test"}`)
			f.JSON("POST", "/auth/v1/token", 400, `{"error":"invalid_grant"}`)
		}),
	)
	missing := plSc("planner_create_missing_supabase_config_is_guest", nil, plWithHeaders(create(plCreateBody), "Cookie", cookieHeader(signedVars)["Cookie"]))
	missing.Env = map[string]string{"SUPABASE_URL": ""}
	for k, v := range signedVars {
		missing.Vars[k] = v
	}
	list = append(list, missing)

	// Shape check with the real random source: nothing is scripted, nothing is stored.
	shape := Scenario{
		Name: "planner_create_real_random_shape", Request: create(plCreateBody), UpstreamFields: true,
		Gen: append(plTimeGens(),
			Gen{Name: "code", Find: regexpOne(`"code":"([^"]+)"`)},
			Gen{Name: "url_code", Find: regexpOne(`share=([^"]+)"`)},
			Gen{Name: "host_id", Find: regexpOne(`"hostParticipantId":"([^"]+)"`)},
			Gen{Name: "top_id", Find: regexpOne(`^\{"participantId":"([^"]+)"`)},
			Gen{Name: "participant_id", Find: regexpOne(`"id":"([A-Za-z0-9]{16})"`)},
		),
		Rules: func() map[string]GenRule {
			rules := plTimeRules()
			code := GenRule{Pattern: `[A-HJ-NP-Z2-9]{6}`}
			id := GenRule{Pattern: `[A-HJ-NP-Z2-9]{16}`}
			rules["code"], rules["url_code"] = code, code
			rules["host_id"], rules["top_id"], rules["participant_id"] = id, id, id
			return rules
		}(),
	}
	return append(list, shape)
}

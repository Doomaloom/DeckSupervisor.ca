package contract

import (
	"regexp"
	"strings"
)

// Device share lifecycle goldens. A device share's success path needs values
// the server generates (room id, host token, six digit codes) in LATER
// requests, so each case below is a sequence of steps: step i becomes one
// ordinary scenario whose Before steps replay steps 0..i-1 (their status is
// asserted) and whose compared request is step i. Generated values are
// captured from response bodies by shape (capture_test.go) and named in the
// golden as {{VAR:ID}}, {{VAR:HOST}}, {{VAR:CODE}}...; values nobody needs
// later are {{GEN:...}} with the shapes of resRules. Nothing generated is stored.
//
// The cases themselves (resCase) were the stateful TestResultsLive cases; what
// still needs many requests or a cross-request comparison stays there.

// resShareGens lets the golden writer turn generated spots into {{GEN:name}}.
var resShareGens = []Gen{
	{Name: "id", Find: regexp.MustCompile(`"id":"([0-9a-f]{48})"`)},
	{Name: "host", Find: regexp.MustCompile(`"hostToken":"([0-9a-f]{64})"`)},
	{Name: "code", Find: regexp.MustCompile(`"code":"([0-9]{6})"`)},
	{Name: "token", Find: regexp.MustCompile(`"(?:upload|read)Token":"([0-9a-f]{64})"`)},
	{Name: "expires", Find: regexp.MustCompile(`(?:^\{|\],)"expiresAt":"(\d{4}-\d{2}-\d{2}T[0-9:.]+Z)"\}`)},
}

// resShareCaptureShape names the shape of a run value; "" means it is only
// used by a cross-request check in the live test and is not captured here.
func resShareCaptureShape(name string) string {
	switch name {
	case "ID":
		return "device-share-id"
	case "HOST":
		return "device-share-host-token"
	case "ALEX", "SAM", "CODE":
		return "device-share-code"
	}
	return ""
}

func resShareCaptures(step resStep) map[string]BodyCapture {
	out := map[string]BodyCapture{}
	for name, pattern := range step.Capture {
		if shape := resShareCaptureShape(name); shape != "" {
			out[name] = BodyCapture{Regexp: pattern, Shape: shape}
		}
	}
	return out
}

// resCaseScenarios turns every step of a case into a scenario.
func resCaseScenarios(c resCase) []Scenario {
	var list []Scenario
	for i, step := range c.Steps {
		s := Scenario{
			Name:           strings.Replace(c.Name, "res_live_", "res_share_", 1) + "_" + step.Name,
			Vars:           c.Vars,
			Env:            c.Env,
			Upstream:       c.Upstream,
			UpstreamFields: c.Fields,
			Request:        step.Req,
			Rules:          c.Rules,
			Gen:            resShareGens,
			CaptureFinal:   resShareCaptures(step),
		}
		for _, before := range c.Steps[:i] {
			s.Before = append(s.Before, Step{Request: before.Req, WantStatus: before.Want.Status, CaptureBody: resShareCaptures(before)})
		}
		list = append(list, s)
	}
	return list
}

// resShareLifecycleScenarios are the converted live cases.
func resShareLifecycleScenarios() []Scenario {
	var list []Scenario
	for _, c := range []resCase{
		resLiveUnbound(),
		resLiveBound(),
		resLiveForgedKeys(),
		resLiveCreateVariants("res_live_create_instructor_name_is_trimmed"),
		resLiveCreateVariants("res_live_create_refresh_only_cookie_sets_no_cookies"),
		resLiveCreateVariants("res_live_create_bound_roster_name_is_trimmed"),
		resLiveMintFailure("res_live_bound_redeem_mint_500", 500),
		resLiveMintFailure("res_live_bound_redeem_mint_403", 403),
		resLiveMintFailure("res_live_bound_redeem_mint_404", 404),
		resLiveMintFailure("res_live_bound_redeem_mint_drop", -1),
	} {
		list = append(list, resCaseScenarios(c)...)
	}
	return list
}

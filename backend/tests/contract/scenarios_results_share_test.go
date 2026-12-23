package contract

import (
	"regexp"
	"strings"
)

// These historical steps supply the input corpus for the guarded contract.
// Keep captures named so the frozen scenario manifest remains reproducible.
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

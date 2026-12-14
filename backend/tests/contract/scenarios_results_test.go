package contract

import (
	"fmt"
	"strings"
)

// Results family: device shares, tablet (device-token) results, browser
// results sync, grants, identities and device lesson plans. Caller policy for
// the results RPCs lives in the database (RLS and security-definer functions);
// these scenarios freeze how the handlers map every upstream outcome.

func init() { registerFamily("results", resultsScenarios) }

func resultsScenarios() []Scenario {
	var all []Scenario
	all = append(all, resShareCreateScenarios()...)
	all = append(all, resShareRedeemScenarios()...)
	all = append(all, resShareHostScenarios()...)
	all = append(all, resShareLifecycleScenarios()...)
	all = append(all, resDeviceResultsScenarios()...)
	all = append(all, resDeviceUploadScenarios()...)
	all = append(all, resBrowserResultsScenarios()...)
	all = append(all, resBrowserUploadScenarios()...)
	all = append(all, resAdminScenarios()...)
	all = append(all, resRegistryScenarios()...)
	all = append(all, resLessonPlanScenarios()...)
	all = append(all, resWrongVerbScenarios()...)
	return all
}

const resSharesPath = "/api/device-shares"

func resCreate(body string) Request { return resBrowser("POST", resSharesPath, body) }

func resShareCreateScenarios() []Scenario {
	ok := resCreateBody("", resPackage("Alex Example"))
	var list []Scenario
	add := func(name string, up func(*Fake), req Request) *Scenario {
		list = append(list, resIso(name, up, req))
		return &list[len(list)-1]
	}
	// Caller policy: only a signed-in account may create.
	add("res_share_create_no_cookies", noUpstream, resGuest("POST", resSharesPath, ok))
	add("res_share_create_invalid_body_without_cookies", noUpstream, resGuest("POST", resSharesPath, "{"))
	add("res_share_create_provider_refuses", providerRefuses, resCreate(ok))
	add("res_share_create_provider_outage", providerOutage, resCreate(ok))
	cfg := resEnv(resIso("res_share_create_config_missing", noUpstream, resCreate(ok)), "SUPABASE_URL", "")
	list = append(list, cfg)

	// Malformed bodies.
	bad := map[string]string{
		"empty":                   "",
		"not_json":                "not json",
		"truncated":               `{"packages":[`,
		"array_root":              `[]`,
		"string_root":             `"x"`,
		"session_wrong_type":      `{"sessionId":5,"packages":[]}`,
		"packages_wrong_type":     `{"packages":"x"}`,
		"package_missing":         `{"packages":[{"instructor":"Alex Example"}]}`,
		"package_null":            `{"packages":[{"instructor":"Alex Example","package":null}]}`,
		"package_not_object":      `{"packages":[{"instructor":"Alex Example","package":"x"}]}`,
		"trailing_value":          ok + ` {}`,
		"trailing_garbage":        ok + `x`,
		"two_documents":           ok + ok,
		"leading_garbage":         `x` + ok,
		"duplicate_key_last_wins": `{"packages":` + resCreateBody("", resPackage("Alex Example"))[len(`{"packages":`):len(resCreateBody("", resPackage("Alex Example")))-1] + `,"packages":[]}`,
	}
	for _, name := range resSortedKeys(bad) {
		add("res_share_create_body_"+name, providerUserOK, resCreate(bad[name]))
	}
	// Tolerated shapes: unknown fields and a null/empty object fall through to
	// the service, which refuses an empty share.
	add("res_share_create_unknown_field_ignored", providerUserOK, resCreate(`{"packages":[],"extra":1}`))
	add("res_share_create_null_body", providerUserOK, resCreate(`null`))
	add("res_share_create_empty_object", providerUserOK, resCreate(`{}`))

	// Package contract checks (all "Invalid instructor package").
	pkg := func(mutate func(string) string) Request {
		p := mutate(resPackage("Alex Example"))
		return resCreate(`{"packages":[{"instructor":"Alex Example","package":` + p + `}]}`)
	}
	for _, c := range []struct {
		name string
		fn   func(string) string
	}{
		{"schema_version_2", func(p string) string { return strings.Replace(p, `"schemaVersion":1`, `"schemaVersion":2`, 1) }},
		{"schema_version_missing", func(p string) string { return strings.Replace(p, `"schemaVersion":1,`, ``, 1) }},
		{"schema_version_string", func(p string) string { return strings.Replace(p, `"schemaVersion":1`, `"schemaVersion":"1"`, 1) }},
		{"kind_wrong", func(p string) string { return strings.Replace(p, `rec-tablet-classes`, `other`, 1) }},
		{"kind_missing", func(p string) string { return strings.Replace(p, `"kind":"rec-tablet-classes",`, ``, 1) }},
		{"instructor_mismatch", func(p string) string {
			return strings.Replace(p, `"instructor":"Alex Example"`, `"instructor":"Sam Example"`, 1)
		}},
		{"dataset_blank", func(p string) string { return strings.Replace(p, resDataset, `  `, 1) }},
		{"dataset_missing", func(p string) string { return strings.Replace(p, `"datasetId":"`+resDataset+`",`, ``, 1) }},
		{"courses_empty", func(p string) string { return p[:strings.Index(p, `"courses"`)] + `"courses":[]}` }},
		{"courses_missing", func(p string) string { return strings.Replace(p, `"courses":[`, `"xcourses":[`, 1) }},
		{"courses_1001", func(p string) string {
			return p[:strings.Index(p, `"courses"`)] + `"courses":[` + strings.TrimSuffix(strings.Repeat(`{},`, 1001), ",") + `]}`
		}},
	} {
		add("res_share_create_package_"+c.name, providerUserOK, pkg(c.fn))
	}
	add("res_share_create_instructor_blank", providerUserOK, resCreate(`{"packages":[{"instructor":"","package":`+resPackage("")+`}]}`))
	add("res_share_create_instructor_over_200_chars", providerUserOK, resCreate(resCreateBody("", resPackage(strings.Repeat("a", 201)))))
	add("res_share_create_duplicate_instructor", providerUserOK, resCreate(resCreateBody("", resPackage("Alex Example"), resPackage("Alex Example"))))
	many := make([]string, 0, 65)
	for i := 1; i <= 65; i++ {
		many = append(many, resPackage(fmt.Sprintf("Instructor %02d", i)))
	}
	add("res_share_create_65_packages", providerUserOK, resCreate(resCreateBody("", many...)))
	add("res_share_create_zero_packages", providerUserOK, resCreate(`{"packages":[]}`))
	add("res_share_create_package_over_10MiB", providerUserOK, resCreate(resCreateBody("", resPackageOfSize("Alex Example", resPackageMB+1))))

	// Binding to a session: every refusal is the same 403, including upstream outages.
	bound := func(pkgs ...string) Request { return resCreate(resCreateBody(resSession, pkgs...)) }
	one := bound(resPackage("Alex Example"))
	bindWith := func(admin, registry, roster func(*Fake)) func(*Fake) { return resUser(admin, registry, roster) }
	okAdmin, okReg, okRoster := resRPC("result_admin", 200, `{"classes":[]}`), resRPC("result_registry", 200, resRegistry), resRPC("session_instructor_roster", 200, resRoster)
	for _, status := range []int{400, 401, 403, 404, 500, 503} {
		add(fmt.Sprintf("res_share_create_bind_admin_%d", status), bindWith(resRPC("result_admin", status, resRefused), okReg, okRoster), one)
		add(fmt.Sprintf("res_share_create_bind_registry_%d", status), bindWith(okAdmin, resRPC("result_registry", status, resRefused), okRoster), one)
		add(fmt.Sprintf("res_share_create_bind_roster_%d", status), bindWith(okAdmin, okReg, resRPC("session_instructor_roster", status, resRefused)), one)
	}
	add("res_share_create_bind_admin_drop", bindWith(resRPCDrop("result_admin"), okReg, okRoster), one)
	add("res_share_create_bind_registry_null", bindWith(okAdmin, resRPC("result_registry", 200, `null`), okRoster), one)
	add("res_share_create_bind_registry_missing_dataset", bindWith(okAdmin, resRPC("result_registry", 200, `{"courses":[]}`), okRoster), one)
	add("res_share_create_bind_dataset_differs", bindWith(okAdmin, resRPC("result_registry", 200, strings.Replace(resRegistry, resDataset, "decksupervisor:other", 1)), okRoster), one)
	add("res_share_create_bind_unknown_course", bindWith(okAdmin, okReg, okRoster), bound(resPackage("Alex Example", `{"sourceId":"course-zzz","swimmers":[]}`)))
	add("res_share_create_bind_duplicate_course", bindWith(okAdmin, okReg, okRoster), bound(resPackage("Alex Example", `{"sourceId":"course-a","swimmers":[]}`, `{"sourceId":"course-a","swimmers":[]}`)))
	add("res_share_create_bind_unknown_swimmer", bindWith(okAdmin, okReg, okRoster), bound(resPackage("Alex Example", `{"sourceId":"course-a","swimmers":[{"sourceId":"swimmer-zzz"}]}`)))
	add("res_share_create_bind_duplicate_swimmer", bindWith(okAdmin, okReg, okRoster), bound(resPackage("Alex Example", `{"sourceId":"course-a","swimmers":[{"sourceId":"swimmer-a"},{"sourceId":"swimmer-a"}]}`)))
	add("res_share_create_bind_inactive_swimmer", bindWith(okAdmin, resRPC("result_registry", 200, strings.Replace(resRegistry, `"active":true`, `"active":false`, 1)), okRoster), bound(resPackage("Alex Example", `{"sourceId":"course-a","swimmers":[{"sourceId":"swimmer-a"}]}`)))
	add("res_share_create_bind_mixed_instructors", bindWith(okAdmin, okReg, okRoster), bound(resPackage("Alex Example", `{"sourceId":"course-a","swimmers":[]}`, `{"sourceId":"course-b","swimmers":[]}`)))
	add("res_share_create_bind_course_without_source_id", bindWith(okAdmin, okReg, okRoster), bound(resPackage("Alex Example", `{}`)))
	add("res_share_create_bind_roster_name_differs", bindWith(okAdmin, okReg, resRPC("session_instructor_roster", 200, `[{"id":"instructor-a","name":"Someone Else"}]`)), one)
	add("res_share_create_bind_roster_empty", bindWith(okAdmin, okReg, resRPC("session_instructor_roster", 200, `[]`)), one)
	return list
}

func resSortedKeys(m map[string]string) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	for i := 1; i < len(keys); i++ {
		for j := i; j > 0 && keys[j] < keys[j-1]; j-- {
			keys[j], keys[j-1] = keys[j-1], keys[j]
		}
	}
	return keys
}

func resRedeem(body string) Request { return resGuest("POST", "/api/device-shares/redeem", body) }

func resShareRedeemScenarios() []Scenario {
	var list []Scenario
	add := func(name string, req Request) {
		list = append(list, resIso(name, noUpstream, req))
	}
	notFound := `{"code":"000000"}`
	add("res_share_redeem_unknown_code", resRedeem(notFound))
	for name, body := range map[string]string{
		"short_code":       `{"code":"12345"}`,
		"long_code":        `{"code":"1234567"}`,
		"empty_code":       `{"code":""}`,
		"missing_code":     `{}`,
		"null_code":        `{"code":null}`,
		"null_body":        `null`,
		"spaces_trimmed":   `{"code":"  000000  "}`,
		"inner_space":      `{"code":"000 00"}`,
		"letters":          `{"code":"abcdef"}`,
		"unknown_field":    `{"code":"000000","extra":true}`,
		"six_multibyte":    `{"code":"é12345"}`,
		"wrong_type":       `{"code":123456}`,
		"not_json":         `not json`,
		"empty_body":       ``,
		"truncated":        `{"code":`,
		"array_root":       `[]`,
		"trailing_value":   notFound + ` {}`,
		"trailing_garbage": notFound + `x`,
	} {
		add("res_share_redeem_"+name, resRedeem(body))
	}
	// 64 KiB request limit: just below, at and over, with a valid shape.
	for _, c := range []struct {
		name string
		n    int
	}{{"below_64KiB", 65535}, {"at_64KiB", 65536}, {"over_64KiB", 65537}} {
		r := resRedeem(resPadTo(c.n, `{"code":"`, `"}`))
		r.WantBodyLen = c.n
		add("res_share_redeem_body_"+c.name, r)
	}
	add("res_share_redeem_ignores_session_cookies_and_makes_no_upstream_call", func() Request {
		r := resRedeem(notFound)
		r.Header["Cookie"] = cookieHeader(resVars())["Cookie"]
		return r
	}())
	// Rate limit: 20 attempts per client per minute, the 21st is refused (and stays refused).
	before := make([]Step, 20)
	for i := range before {
		before[i] = Step{Request: resRedeem(notFound), WantStatus: 404}
	}
	s := resIso("res_share_redeem_rate_limited_after_20_attempts", noUpstream, resRedeem(notFound))
	s.Before = before
	list = append(list, s)
	return list
}

func resShareHostScenarios() []Scenario {
	var list []Scenario
	for _, action := range []string{"heartbeat", "close"} {
		path := "/api/device-shares/unknown-room-id/" + action
		post := func(body string) Request { return resGuest("POST", path, body) }
		add := func(name string, req Request) {
			list = append(list, resIso("res_share_"+action+"_"+name, noUpstream, req))
		}
		add("unknown_id", post(`{"hostToken":"`+strings.Repeat("0", 64)+`"}`))
		add("unknown_id_empty_token", post(`{"hostToken":""}`))
		add("unknown_id_missing_token", post(`{}`))
		add("unknown_id_unknown_field", post(`{"hostToken":"x","extra":1}`))
		add("unknown_id_ignores_cookies", func() Request {
			r := post(`{"hostToken":"x"}`)
			r.Header["Cookie"] = cookieHeader(resVars())["Cookie"]
			return r
		}())
		for name, body := range map[string]string{
			"empty_body":       ``,
			"not_json":         `nope`,
			"truncated":        `{"hostToken":`,
			"wrong_type":       `{"hostToken":5}`,
			"null_body":        `null`,
			"array_root":       `[]`,
			"trailing_value":   `{"hostToken":"x"} {}`,
			"trailing_garbage": `{"hostToken":"x"}x`,
		} {
			add("body_"+name, post(body))
		}
		for _, c := range []struct {
			name string
			n    int
		}{{"below_64KiB", 65535}, {"at_64KiB", 65536}, {"over_64KiB", 65537}} {
			r := post(resPadTo(c.n, `{"hostToken":"`, `"}`))
			r.WantBodyLen = c.n
			add("body_"+c.name, r)
		}
		add("id_with_spaces", resGuest("POST", "/api/device-shares/a%20b/"+action, `{"hostToken":"x"}`))
		add("id_very_long", resGuest("POST", "/api/device-shares/"+strings.Repeat("a", 4000)+"/"+action, `{"hostToken":"x"}`))
	}
	return list
}

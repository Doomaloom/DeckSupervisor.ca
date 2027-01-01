package authzqa

import (
	"fmt"
	"net/url"
	"strings"
	"testing"
)

func signedIn(t *testing.T, srv string, persona string) *browser {
	t.Helper()
	b := newBrowser(t, srv)
	b.mustSignIn(persona)
	return b
}

func roleNames(t *testing.T, r reply) []string {
	t.Helper()
	if r.Status != 200 {
		t.Fatalf("account: %d %s", r.Status, r.Body)
	}
	caps := decodeJSON(t, r.Body)["capabilities"].(map[string]any)
	var out []string
	for _, x := range caps["roles"].([]any) {
		out = append(out, x.(map[string]any)["role"].(string))
	}
	return out
}

func idOf(t *testing.T, r reply, key string) string {
	t.Helper()
	if r.Status != 200 {
		t.Fatalf("expected 200, got %d %s", r.Status, r.Body)
	}
	return decodeJSON(t, r.Body)[key].(map[string]any)["id"].(string)
}

// Sign-up gives exactly one Instructor role, a retry does not duplicate it, and
// metadata or a body field never gives another role.
func TestSignUpOneInstructorRetryNoDuplicate(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	b := newBrowser(t, srv.URL)
	body := map[string]any{"email": email("newcomer"), "password": password, "role": "central_admin", "account_type": "full_time", "data": map[string]string{"role": "central_admin"}}
	if r := b.do("POST", "/api/auth/sign-up", body); r.Status != 200 {
		t.Fatalf("sign-up %d %s", r.Status, r.Body)
	}
	if got := roleNames(t, b.do("GET", "/api/account", nil)); len(got) != 1 || got[0] != "instructor" {
		t.Fatalf("roles after sign-up: %v", got)
	}
	count := func() string {
		return ownerQuery(t, "select count(*) from public.account_roles r join public.profiles p on p.id=r.account_id where p.email='"+email("newcomer")+"' and r.revoked_at is null")
	}
	if count() != "1" {
		t.Fatalf("role rows after sign-up: %s", count())
	}
	// A retry (the provider refuses a second registration) and a later
	// confirmation, disable and enable (each mirrors the account again) change nothing.
	retry := newBrowser(t, srv.URL)
	if r := retry.do("POST", "/api/auth/sign-up", body); strings.Contains(r.Body, "session") || retry.cookie("decksupervisor_access_token") != "" {
		t.Fatalf("retry gave a session: %s", r.Body)
	}
	for _, act := range []string{"confirm", "disable", "enable"} {
		if _, err := W.control("POST", "/__control/accounts/"+email("newcomer")+"/"+act, nil); err != nil {
			t.Fatal(err)
		}
	}
	if count() != "1" {
		t.Fatalf("role rows after retries: %s", count())
	}
	if ownerQuery(t, "select count(*) from public.account_roles r join public.profiles p on p.id=r.account_id where p.email='"+email("newcomer")+"'") != "1" {
		t.Fatal("any other role row exists")
	}
	// An account made with elevated user metadata is still only an Instructor.
	if _, err := W.control("POST", "/__control/accounts", map[string]any{"email": email("metarole"), "password": password,
		"user_metadata": map[string]any{"role": "central_admin", "account_type": "full_time", "roles": []string{"programmer"}}}); err != nil {
		t.Fatal(err)
	}
	if got := roleNames(t, signedIn(t, srv.URL, "metarole").do("GET", "/api/account", nil)); len(got) != 1 || got[0] != "instructor" {
		t.Fatalf("metadata role leaked: %v", got)
	}
}

// Each of the four roles signs in with the password alone and sees its own capabilities.
func TestFourRolesSignInPasswordOnly(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			for _, c := range []struct {
				persona string
				want    []string
			}{
				{"plain", []string{"instructor"}},
				{"supv", []string{"instructor", "supervisor"}},
				{"proga", []string{"instructor", "programmer"}},
				{"admin", []string{"central_admin", "instructor"}},
			} {
				b := newBrowser(t, srv.URL)
				// The only credentials the server is given are email and password.
				r := b.do("POST", "/api/auth/sign-in", map[string]string{"email": email(c.persona), "password": password})
				if r.Status != 200 {
					t.Fatalf("%s sign-in: %d %s", c.persona, r.Status, r.Body)
				}
				got := roleNames(t, b.do("GET", "/api/account", nil))
				if strings.Join(got, ",") != strings.Join(c.want, ",") {
					t.Fatalf("%s roles %v want %v", c.persona, got, c.want)
				}
			}
			// Programmer scope is visible to the screen; supervisor designation too.
			a := signedIn(t, srv.URL, "proga").do("GET", "/api/account", nil)
			if !strings.Contains(a.Body, W.ids["cedar"]) || strings.Contains(a.Body, W.ids["maple"]) {
				t.Fatalf("programmer scopes: %s", a.Body)
			}
			s := signedIn(t, srv.URL, "supv").do("GET", "/api/account", nil)
			if !strings.Contains(s.Body, `"designations":[{"programId":"`+swimming+`"}]`) {
				t.Fatalf("designations: %s", s.Body)
			}
		})
	}
}

func TestStaffLinkStatus(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			r := signedIn(t, srv.URL, "supv").do("GET", "/api/staff/link", nil)
			if r.Status != 200 || r.Body != `{"linked":true,"employmentStatus":"part_time","active":true}`+"\n" {
				t.Fatalf("linked: %d %s", r.Status, r.Body)
			}
			if strings.Contains(r.Body, "S-003") {
				t.Fatal("staff_ref leaked")
			}
			r = signedIn(t, srv.URL, "plain").do("GET", "/api/staff/link", nil)
			if r.Status != 200 || r.Body != `{"linked":false}`+"\n" {
				t.Fatalf("not linked: %d %s", r.Status, r.Body)
			}
			if r = newBrowser(t, srv.URL).do("GET", "/api/staff/link", nil); r.Status != 401 {
				t.Fatalf("anonymous: %d", r.Status)
			}
		})
	}
}

func TestCentralAdminAppointsEndsAndScopes(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	admin := signedIn(t, srv.URL, "admin")
	// A full-time staff member is appointed; a retry returns the same appointment.
	r1 := admin.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": W.ids["S-007"], "program_id": swimming})
	id := idOf(t, r1, "staffRole")
	if id2 := idOf(t, admin.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": W.ids["S-007"], "program_id": swimming}), "staffRole"); id2 != id {
		t.Fatalf("retry gave another appointment: %s %s", id, id2)
	}
	scope := idOf(t, admin.do("POST", "/api/admin/management-scopes", map[string]string{"staff_role_id": id, "centre_id": W.ids["cedar"]}), "scope")
	if scope2 := idOf(t, admin.do("POST", "/api/admin/management-scopes", map[string]string{"staff_role_id": id, "centre_id": W.ids["cedar"]}), "scope"); scope2 != scope {
		t.Fatal("scope retry duplicated")
	}
	// Both a centre and a family, or neither, is refused before the database.
	if r := admin.do("POST", "/api/admin/management-scopes", map[string]string{"staff_role_id": id}); r.Status != 400 {
		t.Fatalf("no target: %d", r.Status)
	}
	// A part-time record cannot be a programmer (database state error -> 409).
	if r := admin.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": W.ids["S-004"], "program_id": swimming}); r.Status != 409 {
		t.Fatalf("part-time programmer: %d %s", r.Status, r.Body)
	}
	for i := 0; i < 2; i++ { // ending twice is a no-op
		if r := admin.do("POST", "/api/admin/management-scopes/"+scope+"/end", map[string]string{"reason": "ended"}); r.Status != 204 {
			t.Fatalf("end scope: %d %s", r.Status, r.Body)
		}
		if r := admin.do("POST", "/api/admin/appointments/programmers/"+id+"/end", map[string]string{"reason": "ended"}); r.Status != 204 {
			t.Fatalf("end appointment: %d %s", r.Status, r.Body)
		}
	}
	if r := admin.do("POST", "/api/admin/appointments/programmers/"+id+"/end", map[string]string{"reason": "bogus"}); r.Status != 400 {
		t.Fatalf("bad reason: %d", r.Status)
	}
	if r := admin.do("POST", "/api/admin/appointments/programmers/00000000-0000-4000-8000-0000000000ff/end", map[string]string{"reason": "ended"}); r.Status != 404 {
		t.Fatalf("admin unknown id: %d", r.Status)
	}
}

func TestProgrammerCannotAppointProgrammer(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			for _, who := range []string{"proga", "supv", "plain"} {
				b := signedIn(t, srv.URL, who)
				for name, call := range map[string]func() reply{
					"appoint": func() reply {
						return b.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": W.ids["S-006"], "program_id": swimming})
					},
					"scope": func() reply {
						return b.do("POST", "/api/admin/management-scopes", map[string]string{"staff_role_id": W.ids["proga_role"], "family_id": W.ids["cedar"]})
					},
					"end-appointment": func() reply {
						return b.do("POST", "/api/admin/appointments/programmers/"+W.ids["progb_role"]+"/end", map[string]string{"reason": "ended"})
					},
					"end-scope": func() reply {
						return b.do("POST", "/api/admin/management-scopes/"+W.ids["progb_scope"]+"/end", map[string]string{"reason": "ended"})
					},
				} {
					if r := call(); r.Status != 403 || r.Body != `{"error":"not_allowed"}`+"\n" {
						t.Fatalf("%s %s: %d %s", who, name, r.Status, r.Body)
					}
				}
			}
			// Nothing changed in the database.
			if ownerQuery(t, "select count(*) from public.staff_roles where staff_id='"+W.ids["S-006"]+"'") != "0" {
				t.Fatal("a role was written")
			}
		})
	}
}

func TestSupervisorCannotDesignate(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			for _, who := range []string{"supv", "plain", "admin"} {
				r := signedIn(t, srv.URL, who).do("POST", "/api/appointments/supervisors",
					map[string]any{"staff_id": W.ids["S-008"], "program_id": swimming, "scope_id": W.ids["proga_scope"], "part_time_confirmed": true})
				if r.Status != 403 || r.Body != `{"error":"not_allowed"}`+"\n" {
					t.Fatalf("%s designate: %d %s", who, r.Status, r.Body)
				}
			}
		})
	}
}

func TestProgrammerDesignatesRevokesIdempotent(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	prog := signedIn(t, srv.URL, "proga")
	req := map[string]any{"staff_id": W.ids["S-004"], "program_id": swimming, "scope_id": W.ids["proga_scope"], "part_time_confirmed": true}
	id := idOf(t, prog.do("POST", "/api/appointments/supervisors", req), "designation")
	if again := idOf(t, prog.do("POST", "/api/appointments/supervisors", req), "designation"); again != id {
		t.Fatalf("retry changed the designation: %s %s", id, again)
	}
	if n := ownerQuery(t, "select count(*) from public.staff_roles where staff_id='"+W.ids["S-004"]+"' and role_code='supervisor'"); n != "1" {
		t.Fatalf("designation rows: %s", n)
	}
	// Go refuses an unconfirmed part-time check and a malformed id before the database.
	bad := map[string]any{"staff_id": W.ids["S-008"], "program_id": swimming, "scope_id": W.ids["proga_scope"], "part_time_confirmed": false}
	if r := prog.do("POST", "/api/appointments/supervisors", bad); r.Status != 400 {
		t.Fatalf("unconfirmed: %d", r.Status)
	}
	if r := prog.do("POST", "/api/appointments/supervisors", map[string]any{"staff_id": "x", "program_id": swimming, "scope_id": W.ids["proga_scope"], "part_time_confirmed": true}); r.Status != 400 {
		t.Fatalf("malformed: %d", r.Status)
	}
	// A full-time or unknown target is the same database refusal (409).
	for _, staff := range []string{W.ids["S-006"], "00000000-0000-4000-8000-0000000000ee"} {
		bad["staff_id"], bad["part_time_confirmed"] = staff, true
		if r := prog.do("POST", "/api/appointments/supervisors", bad); r.Status != 409 || r.Body != `{"error":"conflict"}`+"\n" {
			t.Fatalf("target %s: %d %s", staff, r.Status, r.Body)
		}
	}
	for i := 0; i < 2; i++ {
		if r := prog.do("POST", "/api/appointments/supervisors/"+id+"/revoke", map[string]string{"reason": "citywide_revocation"}); r.Status != 204 {
			t.Fatalf("revoke %d: %d %s", i, r.Status, r.Body)
		}
	}
}

// A Cedar programmer holds no authority in another programmer's scope, in another
// program, or over a designation someone else made.
func TestCedarProgrammerDeniedElsewhere(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			a := signedIn(t, srv.URL, "proga")
			deny := func(label string, r reply) {
				t.Helper()
				if r.Status != 403 || r.Body != `{"error":"not_allowed"}`+"\n" {
					t.Fatalf("%s: %d %s", label, r.Status, r.Body)
				}
			}
			deny("other programmer's scope", a.do("POST", "/api/appointments/supervisors",
				map[string]any{"staff_id": W.ids["S-008"], "program_id": swimming, "scope_id": W.ids["progb_scope"], "part_time_confirmed": true}))
			deny("another program", a.do("POST", "/api/appointments/supervisors",
				map[string]any{"staff_id": W.ids["S-008"], "program_id": W.ids["camps"], "scope_id": W.ids["proga_scope"], "part_time_confirmed": true}))
			// The other programmer cannot revoke what A designated (supv was designated by A).
			b := signedIn(t, srv.URL, "progb")
			deny("someone else's designation", b.do("POST", "/api/appointments/supervisors/"+W.ids["supv_designation"]+"/revoke", map[string]string{"reason": "ended"}))
			deny("supervisor revoking", signedIn(t, srv.URL, "supv").do("POST", "/api/appointments/supervisors/"+W.ids["supv_designation"]+"/revoke", map[string]string{}))
			if ownerQuery(t, "select revoked_at is null from public.staff_roles where id='"+W.ids["supv_designation"]+"'") != "t" {
				t.Fatal("designation was revoked")
			}
		})
	}
}

func TestRevocationEffectiveOnNextRequest(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	prog := signedIn(t, srv.URL, "proga")
	id := idOf(t, prog.do("POST", "/api/appointments/supervisors",
		map[string]any{"staff_id": W.ids["S-005"], "program_id": swimming, "scope_id": W.ids["proga_scope"], "part_time_confirmed": true}), "designation")
	holder := signedIn(t, srv.URL, "pt2") // one session, never signed in again
	if got := roleNames(t, holder.do("GET", "/api/account", nil)); strings.Join(got, ",") != "instructor,supervisor" {
		t.Fatalf("before: %v", got)
	}
	if r := prog.do("POST", "/api/appointments/supervisors/"+id+"/revoke", map[string]string{}); r.Status != 204 {
		t.Fatalf("revoke: %d", r.Status)
	}
	if got := roleNames(t, holder.do("GET", "/api/account", nil)); strings.Join(got, ",") != "instructor" {
		t.Fatalf("after revocation, same session: %v", got)
	}
}

func TestUnconfirmedAndDisabledAccounts(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	// Unconfirmed: the provider refuses the sign-in, and the database gives no shared access.
	if r := newBrowser(t, srv.URL).signIn("unconf"); r.Status != 401 {
		t.Fatalf("unconfirmed sign-in: %d %s", r.Status, r.Body)
	}
	claims := fmt.Sprintf(`{"role":"authenticated","sub":"%s"}`, W.accounts["unconf"])
	as := func(sql string) string {
		out, err := W.psql(fmt.Sprintf("begin; set local role authenticated; select set_config('request.jwt.claims','%s',true); %s; commit;", claims, sql))
		if err != nil {
			return "ERR " + err.Error()
		}
		return out
	}
	if out := as("select (public.my_capabilities())->>'emailConfirmed'"); !strings.HasSuffix(out, "false") {
		t.Fatalf("unconfirmed capabilities: %s", out)
	}
	if out := as("select (public.my_capabilities())->'roles'"); !strings.Contains(out, "instructor") || strings.Contains(out, "programmer") || strings.Contains(out, "central_admin") {
		t.Fatalf("roles: %s", out)
	}
	if out := as("select * from public.lookup_account('x@example.test','team_invite','00000000-0000-4000-8000-000000000001')"); !strings.Contains(out, "42501") && !strings.Contains(out, "not allowed") && !strings.Contains(out, "authentication required") {
		t.Fatalf("unconfirmed lookup: %s", out)
	}
	// A pending signup must leave the browser signed out until confirmation.
	if _, err := W.control("POST", "/__control/config", map[string]any{"signup_mode": "confirm"}); err != nil {
		t.Fatal(err)
	}
	defer W.control("POST", "/__control/config", map[string]any{"signup_mode": "immediate"})
	b := newBrowser(t, srv.URL)
	if r := b.do("POST", "/api/auth/sign-up", map[string]string{"email": email("later"), "password": password}); r.Status != 202 || r.Body != `{"confirmation_required":true}`+"\n" || len(r.Header.Values("Set-Cookie")) != 0 {
		t.Fatalf("unconfirmed sign-up: %d %s", r.Status, r.Body)
	}
	if r := b.do("GET", "/api/account", nil); r.Status != 401 {
		t.Fatalf("no session: %d", r.Status)
	}
	// Disabled: no sign-in; and a session open before the account was disabled gets nothing.
	if r := newBrowser(t, srv.URL).signIn("disabled"); r.Status == 200 {
		t.Fatal("disabled account signed in")
	}
	if _, err := W.control("POST", "/__control/accounts", map[string]any{"email": email("soonoff"), "password": password}); err != nil {
		t.Fatal(err)
	}
	live := signedIn(t, srv.URL, "soonoff")
	if r := live.do("GET", "/api/account", nil); r.Status != 200 {
		t.Fatalf("before disable: %d", r.Status)
	}
	if _, err := W.control("POST", "/__control/accounts/"+email("soonoff")+"/disable", nil); err != nil {
		t.Fatal(err)
	}
	if r := live.do("GET", "/api/account", nil); r.Status != 401 {
		t.Fatalf("disabled account kept access: %d %s", r.Status, r.Body)
	}
	// The database refuses a disabled account on its own as well.
	id := ownerQuery(t, "select id from public.profiles where email='"+email("soonoff")+"'")
	// my_capabilities raises 42501 for an unusable account, so psql fails.
	if out, err := W.psql(fmt.Sprintf("begin; set local role authenticated; select set_config('request.jwt.claims','{\"role\":\"authenticated\",\"sub\":\"%s\"}',true); select public.my_capabilities(); commit;", id)); err == nil || !strings.Contains(err.Error(), "authentication required") {
		t.Fatalf("disabled account read capabilities: %v %s", err, out)
	}
}

// Unknown and forbidden ids answer with byte-identical bodies.
func TestUniformDenialBodies(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			unknown := "00000000-0000-4000-8000-0000000000aa"
			for _, who := range []string{"plain", "proga", "supv"} {
				b := signedIn(t, srv.URL, who)
				type pair struct{ known, unknown reply }
				cases := map[string]pair{
					"end scope": {
						b.do("POST", "/api/admin/management-scopes/"+W.ids["progb_scope"]+"/end", map[string]string{"reason": "ended"}),
						b.do("POST", "/api/admin/management-scopes/"+unknown+"/end", map[string]string{"reason": "ended"})},
					"end appointment": {
						b.do("POST", "/api/admin/appointments/programmers/"+W.ids["progb_role"]+"/end", map[string]string{"reason": "ended"}),
						b.do("POST", "/api/admin/appointments/programmers/"+unknown+"/end", map[string]string{"reason": "ended"})},
					"appoint": {
						b.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": W.ids["S-006"], "program_id": swimming}),
						b.do("POST", "/api/admin/appointments/programmers", map[string]string{"staff_id": unknown, "program_id": swimming})},
				}
				// The appointing programmer is allowed to revoke this designation.
				// Skip the request itself so it stays live for other tests.
				if who != "proga" {
					cases["revoke"] = pair{
						b.do("POST", "/api/appointments/supervisors/"+W.ids["supv_designation"]+"/revoke", map[string]string{}),
						b.do("POST", "/api/appointments/supervisors/"+unknown+"/revoke", map[string]string{}),
					}
				}
				for name, p := range cases {
					if p.known.Status != 403 || p.known.Body != p.unknown.Body || p.known.Status != p.unknown.Status {
						t.Errorf("%s %s: known %d %q, unknown %d %q", who, name, p.known.Status, p.known.Body, p.unknown.Status, p.unknown.Body)
					}
				}
			}
			// A caller who may not look up gets the same answer for any address.
			plain := signedIn(t, srv.URL, "plain")
			a := plain.do("GET", "/api/accounts/lookup?purpose=team_invite&context="+unknown+"&email="+email("supv"), nil)
			c := plain.do("GET", "/api/accounts/lookup?purpose=team_invite&context="+unknown+"&email="+email("nobody"), nil)
			if a.Status != 403 || a.Body != c.Body || a.Status != c.Status {
				t.Fatalf("lookup denial differs: %d %q / %d %q", a.Status, a.Body, c.Status, c.Body)
			}
		})
	}
}

func TestLookupExactMatchForTeamOwner(t *testing.T) {
	// A Team owner (a programmer with an active scope) looks up one confirmed account by exact email.
	out, err := W.sh("psql", "-X", "-h", W.sock, "-p", pgPort, "-U", "postgres", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-qAt", "-c",
		fmt.Sprintf(`begin; set local role authenticated; select set_config('request.jwt.claims','{"role":"authenticated","sub":"%s"}',true);
select public.create_team('Synthetic Lookup Team', '%s', array['%s']::uuid[]); commit;`, W.accounts["proga"], swimming, W.ids["cedar"]))
	if err != nil {
		t.Fatalf("create_team: %v %s", err, out)
	}
	team := ownerQuery(t, "select id from public.teams where name='Synthetic Lookup Team'")
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			b := signedIn(t, srv.URL, "proga")
			q := func(addr string) reply {
				return b.do("GET", "/api/accounts/lookup?purpose=team_invite&context="+team+"&email="+url.QueryEscape(addr), nil)
			}
			r := q(strings.ToUpper(email("plain")))
			if r.Status != 200 || !strings.Contains(r.Body, W.accounts["plain"]) {
				t.Fatalf("exact lookup: %d %s", r.Status, r.Body)
			}
			for name, addr := range map[string]string{"unknown": email("nobody"), "unconfirmed": email("unconf"), "prefix": "plai@example.test", "wildcard": "%@example.test"} {
				if r := q(addr); r.Status != 404 || r.Body != `{"error":"not_found"}`+"\n" {
					t.Fatalf("%s: %d %s", name, r.Status, r.Body)
				}
			}
			if r := b.do("GET", "/api/accounts/lookup?purpose=nope&context="+team+"&email="+email("plain"), nil); r.Status != 400 {
				t.Fatalf("bad purpose: %d", r.Status)
			}
			if r := signedIn(t, srv.URL, "progb").do("GET", "/api/accounts/lookup?purpose=team_invite&context="+team+"&email="+email("plain"), nil); r.Status != 403 {
				t.Fatalf("not the owner: %d", r.Status)
			}
		})
	}
}

func TestProfileUpdateCannotChangeRoles(t *testing.T) {
	srv := startApp(t, "legacy", serverOpts{})
	b := signedIn(t, srv.URL, "plain")
	r := b.raw("PUT", "/api/profile", map[string]any{"first_name": "Synthetic", "last_name": "Person", "location": "Cedar", "role": "central_admin", "account_type": "full_time"}, map[string]string{"Origin": allowedOrigin})
	if r.Status != 200 || !strings.Contains(r.Body, `"first_name":"Synthetic"`) || !strings.Contains(r.Body, `"preferred_location":"Cedar"`) {
		t.Fatalf("profile: %d %s", r.Status, r.Body)
	}
	if got := roleNames(t, b.do("GET", "/api/account", nil)); len(got) != 1 {
		t.Fatalf("roles: %v", got)
	}
}

func TestLegacyRoutesNotServedInNewMode(t *testing.T) {
	for _, st := range stacks {
		t.Run(st, func(t *testing.T) {
			srv := startApp(t, st, serverOpts{})
			b := signedIn(t, srv.URL, "plain")
			for _, p := range []string{"/api/teams/example/invitable-profiles", "/api/session-reports"} {
				if r := b.do("GET", p, nil); r.Status != 501 || r.Body != `{"error":"not_available_in_new_schema_mode"}`+"\n" {
					t.Fatalf("%s: %d %s", p, r.Status, r.Body)
				}
			}
			if r := b.do("GET", "/api/health", nil); r.Status != 200 {
				t.Fatalf("health: %d", r.Status)
			}
		})
	}
}

// Package authzqa holds the end-to-end tests of M5-9: the real Go server (both
// stacks) over the fake Auth provider v2 and a real local PostgreSQL built from
// backend/migrations, joined by the small PostgREST stand-in in postgrest.py.
// Everything is local and synthetic. The cluster listens on a unix socket in a
// temp dir (port 55446); the provider, the stand-in and the servers use
// ephemeral loopback ports.
package authzqa

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

const (
	pgPort   = "55446"
	dbName   = "swimtest_authz"
	password = "Synthetic-test-only-42!"
	swimming = "00000000-0000-0000-0000-000000005001"
)

type world struct {
	root, sock, repo string
	authURL, ctl     string
	anon, service    string
	front            *httptest.Server
	procs            []*exec.Cmd
	accounts         map[string]string // persona -> account id
	ids              map[string]string // staff, scopes, centres, programs
	skip             string
	logs             *syncBuf
}

type syncBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuf) Write(p []byte) (int, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.b.Write(p) }
func (s *syncBuf) String() string              { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

var W = &world{accounts: map[string]string{}, ids: map[string]string{}, logs: &syncBuf{}}

func TestMain(m *testing.M) {
	code := 1
	log.SetOutput(W.logs)
	defer func() { W.teardown(); os.Exit(code) }()
	if err := W.setup(); err != nil {
		if strings.HasPrefix(err.Error(), "skip: ") {
			W.skip = err.Error()
			fmt.Println("authz-qa tests will skip:", W.skip)
			code = m.Run()
			return
		}
		fmt.Fprintln(os.Stderr, "authz-qa setup failed:", err)
		return
	}
	code = m.Run()
}

func need(t *testing.T) {
	t.Helper()
	if W.skip != "" {
		t.Skip(W.skip)
	}
}

func (w *world) sh(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	if err != nil {
		return out.String(), fmt.Errorf("%s: %v: %s", name, err, strings.TrimSpace(errb.String()))
	}
	return out.String(), nil
}

func (w *world) psql(sql string) (string, error) {
	out, err := w.sh("psql", "-X", "-h", w.sock, "-p", pgPort, "-U", "postgres", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-qAt", "-c", sql)
	return strings.TrimSpace(out), err
}

// ownerQuery runs SQL as the database owner and returns the single value.
func ownerQuery(t testing.TB, sql string) string {
	t.Helper()
	out, err := W.psql(sql)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func (w *world) start(name string, env []string, args ...string) (*bufio.Reader, error) {
	cmd := exec.Command(name, args...)
	cmd.Env = append(os.Environ(), env...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stderr = w.logs
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	w.procs = append(w.procs, cmd)
	return bufio.NewReader(pipe), nil
}

var listenRe = regexp.MustCompile(`listening on (http://127\.0\.0\.1:\d+)`)

func (w *world) startListening(name string, env []string, args ...string) (string, error) {
	r, err := w.start(name, env, args...)
	if err != nil {
		return "", err
	}
	done := make(chan string, 1)
	go func() {
		for {
			line, err := r.ReadString('\n')
			if m := listenRe.FindStringSubmatch(line); m != nil {
				done <- m[1]
				io.Copy(io.Discard, r)
				return
			}
			if err != nil {
				done <- ""
				return
			}
		}
	}()
	select {
	case u := <-done:
		if u == "" {
			return "", fmt.Errorf("%s did not report its address", args[0])
		}
		return u, nil
	case <-time.After(20 * time.Second):
		return "", fmt.Errorf("%s did not start", args[0])
	}
}

func (w *world) setup() error {
	for _, tool := range []string{"initdb", "pg_ctl", "psql", "python3", "bash"} {
		if _, err := exec.LookPath(tool); err != nil {
			return fmt.Errorf("skip: %s is not installed", tool)
		}
	}
	_, file, _, _ := runtime.Caller(0)
	w.repo = filepath.Join(filepath.Dir(file), "..", "..", "..")
	root, err := os.MkdirTemp("/tmp", "authz-qa.")
	if err != nil {
		return err
	}
	// Keep the short /tmp socket path required by the fixture. The larger
	// database files and logs can live on a different volume via TMPDIR.
	w.sock = root
	w.root, err = os.MkdirTemp("", "authz-pg.")
	if err != nil {
		return err
	}
	if out, err := w.sh("initdb", "-D", w.root+"/data", "-U", "postgres", "--auth=trust", "--no-locale", "--encoding=UTF8"); err != nil {
		return fmt.Errorf("initdb: %v %s", err, out)
	}
	if _, err := w.sh("pg_ctl", "-D", w.root+"/data", "-l", w.root+"/pg.log", "-o", "-k "+root+" -p "+pgPort+" -c listen_addresses=''", "-w", "start"); err != nil {
		return err
	}
	if _, err := w.sh("psql", "-X", "-h", root, "-p", pgPort, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt", "-c", "create database "+dbName); err != nil {
		return err
	}
	if out, err := w.sh("bash", filepath.Join(w.repo, "scripts/db-build.sh"), "--host", root, "--port", pgPort, "--user", "postgres", "--dbname", dbName, "--with-auth-stub"); err != nil {
		return fmt.Errorf("db-build: %v %s", err, out)
	}

	rnd := func(p string) string {
		b := make([]byte, 9)
		f, _ := os.Open("/dev/urandom")
		f.Read(b)
		f.Close()
		return p + fmt.Sprintf("%x", b)
	}
	w.anon, w.service, w.ctl = rnd("sb_publishable_"), rnd("sb_secret_"), rnd("ctl-")
	env := []string{"FAKE_AUTH_ANON_KEY=" + w.anon, "FAKE_AUTH_SERVICE_KEY=" + w.service, "FAKE_AUTH_CONTROL_TOKEN=" + w.ctl}
	w.authURL, err = w.startListening("python3", env, "-I", filepath.Join(w.repo, "backend/tests/fake-auth/provider.py"),
		"--port", "0", "--mirror-host", root, "--mirror-port", pgPort, "--mirror-db", dbName)
	if err != nil {
		return err
	}
	restURL, err := w.startListening("python3", nil, "-I", filepath.Join(w.repo, "backend/tests/authz-qa/postgrest.py"), root, pgPort, dbName, w.authURL, w.anon, w.service)
	if err != nil {
		return err
	}
	// One origin for both: the Go server has a single SUPABASE_URL.
	auth, _ := url.Parse(w.authURL)
	rest, _ := url.Parse(restURL)
	ap, rp := httputil.NewSingleHostReverseProxy(auth), httputil.NewSingleHostReverseProxy(rest)
	w.front = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/rest/") {
			rp.ServeHTTP(rw, r)
			return
		}
		ap.ServeHTTP(rw, r)
	}))
	return w.seed()
}

func (w *world) control(method, path string, body any) (map[string]any, error) {
	var rdr io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rdr = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, w.authURL+path, rdr)
	req.Header.Set("X-Control-Token", w.ctl)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	if resp.StatusCode >= 300 {
		return out, fmt.Errorf("control %s %s: %d", method, path, resp.StatusCode)
	}
	return out, nil
}

func email(persona string) string { return persona + "@example.test" }

func (w *world) seed() error {
	for _, p := range []string{"admin", "proga", "progb", "supv", "pt1", "pt2", "plain", "fulltime", "unconf", "disabled"} {
		out, err := w.control("POST", "/__control/accounts", map[string]any{"email": email(p), "password": password, "confirmed": p != "unconf"})
		if err != nil {
			return err
		}
		id, _ := out["id"].(string)
		if id == "" {
			if u, ok := out["user"].(map[string]any); ok {
				id, _ = u["id"].(string)
			}
		}
		if id == "" {
			return fmt.Errorf("no id for %s in %v", p, out)
		}
		w.accounts[p] = id
	}
	if _, err := w.control("POST", "/__control/accounts/"+email("disabled")+"/disable", nil); err != nil {
		return err
	}
	a := w.accounts
	sql := fmt.Sprintf(`
select public.provision_central_admin('%[1]s', now() + interval '1 day', 'synthetic');
insert into public.centres (name) values ('Cedar'), ('Maple');
insert into public.programs (id, code, name) values ('00000000-0000-0000-0000-000000005002', 'camps', 'Camps');
create temp table ids (k text, v uuid);
do $$
declare
  claims text := '{"role":"authenticated","sub":"%[1]s"}';
  s uuid; r uuid; cedar uuid; maple uuid;
begin
  select id into cedar from public.centres where name = 'Cedar';
  select id into maple from public.centres where name = 'Maple';
  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  s := public.admin_upsert_staff('S-001', 'Staff One', 'full_time'); perform public.admin_link_staff_account(s, '%[2]s');
  r := public.appoint_programmer(s, '%[8]s'); perform public.add_management_scope(r, cedar, null);
  s := public.admin_upsert_staff('S-002', 'Staff Two', 'full_time'); perform public.admin_link_staff_account(s, '%[3]s');
  r := public.appoint_programmer(s, '%[8]s'); perform public.add_management_scope(r, maple, null);
  s := public.admin_upsert_staff('S-003', 'Staff Three', 'part_time'); perform public.admin_link_staff_account(s, '%[4]s');
  s := public.admin_upsert_staff('S-004', 'Staff Four', 'part_time'); perform public.admin_link_staff_account(s, '%[5]s');
  s := public.admin_upsert_staff('S-005', 'Staff Five', 'part_time'); perform public.admin_link_staff_account(s, '%[6]s');
  s := public.admin_upsert_staff('S-006', 'Staff Six', 'full_time'); perform public.admin_link_staff_account(s, '%[7]s');
  s := public.admin_upsert_staff('S-007', 'Staff Seven', 'full_time');
  s := public.admin_upsert_staff('S-008', 'Staff Eight', 'part_time');
end $$;
`, a["admin"], a["proga"], a["progb"], a["supv"], a["pt1"], a["pt2"], a["fulltime"], swimming)
	if out, err := w.sh("psql", "-X", "-h", w.sock, "-p", pgPort, "-U", "postgres", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-q", "-c", sql); err != nil {
		return fmt.Errorf("seed: %v %s", err, out)
	}
	q := func(sql string) string { out, _ := w.psql(sql); return out }
	for _, ref := range []string{"S-001", "S-002", "S-003", "S-004", "S-005", "S-006", "S-007", "S-008"} {
		w.ids[ref] = q("select id from public.staff where staff_ref='" + ref + "'")
	}
	w.ids["cedar"] = q("select id from public.centres where name='Cedar'")
	w.ids["maple"] = q("select id from public.centres where name='Maple'")
	w.ids["proga_role"] = q("select r.id from public.staff_roles r where r.staff_id='" + w.ids["S-001"] + "' and r.role_code='programmer'")
	w.ids["progb_role"] = q("select r.id from public.staff_roles r where r.staff_id='" + w.ids["S-002"] + "' and r.role_code='programmer'")
	w.ids["proga_scope"] = q("select id from public.management_scopes where staff_role_id='" + w.ids["proga_role"] + "'")
	w.ids["progb_scope"] = q("select id from public.management_scopes where staff_role_id='" + w.ids["progb_role"] + "'")
	w.ids["camps"] = "00000000-0000-0000-0000-000000005002"
	// supv is designated through the real RPC as programmer A.
	des := fmt.Sprintf(`begin; set local role authenticated; select set_config('request.jwt.claims','{"role":"authenticated","sub":"%s"}',true); select public.designate_supervisor('%s','%s','%s',true); commit;`,
		a["proga"], w.ids["S-003"], swimming, w.ids["proga_scope"])
	if out, err := w.sh("psql", "-X", "-h", w.sock, "-p", pgPort, "-U", "postgres", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-qAt", "-c", des); err != nil {
		return fmt.Errorf("designate: %v %s", err, out)
	}
	w.ids["supv_designation"] = q("select r.id from public.staff_roles r where r.staff_id='" + w.ids["S-003"] + "' and r.role_code='supervisor'")
	return nil
}

func (w *world) teardown() {
	for i := len(w.procs) - 1; i >= 0; i-- {
		if p := w.procs[i].Process; p != nil {
			_ = syscall.Kill(-p.Pid, syscall.SIGTERM)
			done := make(chan struct{})
			go func(c *exec.Cmd) { _ = c.Wait(); close(done) }(w.procs[i])
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				_ = syscall.Kill(-p.Pid, syscall.SIGKILL)
			}
		}
	}
	if w.front != nil {
		w.front.Close()
	}
	if w.root != "" {
		_, _ = w.sh("pg_ctl", "-D", w.root+"/data", "-m", "immediate", "-w", "stop")
		_ = os.RemoveAll(w.root)
	}
	if w.sock != "" {
		_ = os.RemoveAll(w.sock)
	}
}

func b64key() string {
	return base64.StdEncoding.EncodeToString([]byte(rawKey))
}

const rawKey = "q7Zr1!mPx9Lw3#Tn5Vb8&Kc2Hd4Fg6Js"

#!/usr/bin/env python3
"""Drive the real backend/cmd/server binary against the fake Auth provider.

Builds the server to a temp dir, starts provider and server on ephemeral loopback
ports with a clean synthetic environment, runs sign-up, sign-in, session reads,
refresh across access-token expiry, sign-out and password recovery through the
public HTTP API, and compares every answer (status, headers, cookie attributes,
body shape, and the upstream calls the server made) with the frozen contract
goldens under backend/tests/contract/testdata/golden/auth/.

Exit 0 when every step matched. The transcript carries statuses only.
Run: python3 go_integration.py
"""
import base64
import http.client
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import parse_qsl

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.abspath(os.path.join(HERE, "..", ".."))
GOLDEN = os.path.join(BACKEND, "tests", "contract", "testdata", "golden", "auth")
PROVIDER = os.path.join(HERE, "provider.py")
ANON, SERVICE = "sb_publishable_" + secrets.token_hex(12), "sb_secret_" + secrets.token_hex(12)
CONTROL = "ctl-" + secrets.token_hex(12)
PW, PW_NEW = "Synthetic-pass-" + secrets.token_hex(3), "Synthetic-reset-" + secrets.token_hex(3)
REDIRECT = "http://localhost:3000/reset-password"
EMAIL = "swimmer@example.test"
FORBIDDEN = {8080, 5432, 5193, 18080, 18081, 18082} | set(range(55439, 55445))
secret_values = {ANON, SERVICE, CONTROL, PW, PW_NEW}
counts = {"ok": 0, "bad": 0}
notes = []


def free_port():
    while True:
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        if port not in FORBIDDEN:
            return port


def report(ok, name, detail=""):
    counts["ok" if ok else "bad"] += 1
    print("[%s] %s%s" % ("ok " if ok else "BAD", name, ("  " + detail) if detail else ""), flush=True)


class Browser:
    """A cookie jar plus HTTP calls to the server under test."""

    def __init__(self, port):
        self.port, self.jar = port, {}

    def send(self, method, path, body=None, cookies=None):
        jar = self.jar if cookies is None else cookies
        sendable = {k: v for k, (v, cpath) in jar.items() if path.startswith(cpath)}
        headers = {"Content-Type": "application/json"}
        if sendable:
            headers["Cookie"] = "; ".join("%s=%s" % kv for kv in sendable.items())
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        conn.request(method, path, body=None if body is None else json.dumps(body), headers=headers)
        res = conn.getresponse()
        raw = res.read().decode()
        set_cookies = res.msg.get_all("Set-Cookie") or []
        headers_out = {k: res.getheader(k) for k in ("Content-Type", "Cache-Control", "Vary")}
        conn.close()
        if cookies is None:
            self.apply(set_cookies)
        for raw_cookie in set_cookies:
            secret_values.add(raw_cookie.split(";")[0].split("=", 1)[1])
        secret_values.discard("")
        return res.status, raw, set_cookies, headers_out

    def apply(self, set_cookies):
        for raw_cookie in set_cookies:
            parts = [p.strip() for p in raw_cookie.split(";")]
            name, _, value = parts[0].partition("=")
            attrs = {p.split("=")[0].lower(): p.partition("=")[2] for p in parts[1:]}
            if value == "" or attrs.get("max-age") == "0":
                self.jar.pop(name, None)
            else:
                self.jar[name] = (value, attrs.get("path", "/"))

    def value(self, name):
        return self.jar.get(name, ("", ""))[0]


def shape(x):
    if isinstance(x, dict):
        return {k: shape(v) for k, v in sorted(x.items())}
    if isinstance(x, list):
        return [shape(v) for v in x]
    return "bool" if isinstance(x, bool) else "num" if isinstance(x, (int, float)) else "null" if x is None else "str"


def norm_cookie(raw):
    parts = [p.strip() for p in raw.split(";")]
    name, _, value = parts[0].partition("=")
    out = []
    for attr in parts[1:]:
        if attr.startswith("Expires=") and "1970" not in attr:
            attr = "Expires=*"
        if attr.startswith("Max-Age=") and attr != "Max-Age=0":
            attr = "Max-Age=*"
        out.append(attr)
    return "%s=%s; %s" % (name, "" if value == "" else "<v>", "; ".join(out))


def golden_sig(entry):
    pairs = parse_qsl(entry["query"], keep_blank_values=True)
    keys = sorted(k for k, _ in pairs)
    pick = lambda name: next((v for k, v in pairs if k == name), None)
    return (entry["method"], entry["path"], tuple(keys), pick("grant_type"), pick("scope"), entry["apikey"], entry["bearer"])


def log_sig(entry):
    q = entry.get("query", {})
    return (entry["method"], entry["path"], tuple(entry["query_keys"]), q.get("grant_type"), q.get("scope"), entry["apikey"], entry["bearer"])


class Harness:
    def __init__(self, provider_port, server_port):
        self.pp, self.sp = provider_port, server_port

    def ctl(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.pp, timeout=10)
        conn.request(method, "/__control" + path, body=None if body is None else json.dumps(body), headers={"X-Control-Token": CONTROL, "Content-Type": "application/json"})
        res = conn.getresponse()
        raw = res.read()
        conn.close()
        return json.loads(raw) if raw else None

    def log_len(self):
        return len(self.ctl("GET", "/log"))

    def upstream_since(self, mark):
        return [log_sig(e) for e in self.ctl("GET", "/log")[mark:]]

    def step(self, name, golden_name, browser, method, path, body=None, cookies=None, expect_upstream="golden", mark=None, status_only=False):
        """Run one request; compare with a golden. Returns (status, parsed body, raw body)."""
        if mark is None:
            mark = self.log_len()
        status, raw, set_cookies, headers = browser.send(method, path, body, cookies)
        up = self.upstream_since(mark)
        problems = []
        if golden_name:
            g = json.load(open(os.path.join(GOLDEN, golden_name + ".json")))
            if status != g["status"]:
                problems.append("status %s != golden %s" % (status, g["status"]))
            for h, v in g["headers"].items():
                if h in headers and headers[h] is not None and [headers[h]] != v:
                    problems.append("header %s" % h)
                elif h in ("Content-Type", "Cache-Control") and headers.get(h) is None:
                    problems.append("header %s missing" % h)
            if [norm_cookie(c) for c in set_cookies] != [norm_cookie(c) for c in g["setCookies"]]:
                problems.append("cookies %s != %s" % ([norm_cookie(c) for c in set_cookies], [norm_cookie(c) for c in g["setCookies"]]))
            if not status_only:
                try:
                    same = shape(json.loads(raw)) == shape(json.loads(g["body"])) if g["body"].lstrip().startswith(("{", "[")) else raw == g["body"]
                except ValueError:
                    same = raw == g["body"]
                if not same:
                    problems.append("body differs from golden shape")
            if expect_upstream == "golden":
                want = [golden_sig(u) for u in g["upstream"]]
                if up != want:
                    problems.append("upstream %s != golden %s" % ([s[:2] for s in up], [s[:2] for s in want]))
        if expect_upstream not in ("golden", None):
            if up != expect_upstream:
                problems.append("upstream %s != expected %s" % ([s[:2] for s in up], [s[:2] for s in expect_upstream]))
        label = "%s -> HTTP %s" % (name, status) + (" (golden %s)" % golden_name if golden_name else "")
        report(not problems, label, "; ".join(problems))
        try:
            parsed = json.loads(raw) if raw.strip() else None
        except ValueError:
            parsed = None
        return status, parsed, raw


def wait_ready(port, proc, what):
    deadline = time.time() + 20
    while time.time() < deadline:
        if proc.poll() is not None:
            raise SystemExit("%s exited early" % what)
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
            conn.request("GET", "/api/health" if what == "server" else "/auth/v1/health")
            if conn.getresponse().status == 200:
                return
        except OSError:
            time.sleep(0.1)
    raise SystemExit("%s did not become ready" % what)


def run():
    tmp = tempfile.mkdtemp(prefix="fake-auth-go.")
    procs = []
    try:
        binary = os.path.join(tmp, "server")
        build = subprocess.run(["go", "build", "-o", binary, "./cmd/server"], cwd=BACKEND, capture_output=True, text=True)
        if build.returncode:
            raise SystemExit("go build failed:\n" + build.stderr)
        penv = dict(os.environ, FAKE_AUTH_ANON_KEY=ANON, FAKE_AUTH_SERVICE_KEY=SERVICE, FAKE_AUTH_CONTROL_TOKEN=CONTROL)
        prov = subprocess.Popen([sys.executable, PROVIDER, "--port", "0"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=penv)
        procs.append(prov)
        pport = int(prov.stdout.readline().split("127.0.0.1:")[1].split()[0])
        wait_ready(pport, prov, "provider")
        sport = free_port()
        work = os.path.join(tmp, "app", "work")
        os.makedirs(work)
        senv = {  # clean environment: nothing inherited except PATH
            "PATH": os.environ.get("PATH", "/usr/bin"), "TMPDIR": tmp, "PORT": str(sport),
            "SUPABASE_URL": "http://127.0.0.1:%d" % pport, "SUPABASE_ANON_KEY": ANON, "SUPABASE_SERVICE_ROLE_KEY": SERVICE,
            "AUTH_RECOVERY_KEY": base64.b64encode(secrets.token_bytes(32)).decode(), "SUPABASE_RECOVERY_REDIRECT_URL": REDIRECT,
            "CUSTOM_ROSTER_PEPPER": "synthetic-pepper",
        }
        srv = subprocess.Popen([binary], cwd=work, env=senv, stdout=open(os.path.join(tmp, "server.log"), "w"), stderr=subprocess.STDOUT)
        procs.append(srv)
        wait_ready(sport, srv, "server")
        print("provider on 127.0.0.1:%d, server on 127.0.0.1:%d (ports ephemeral)" % (pport, sport))
        h = Harness(pport, sport)
        flow(h)
        log = json.dumps(h.ctl("GET", "/log"))
        leaked = [v[:4] + "..." for v in secret_values if v and v in log]
        report(not leaked, "provider request log holds no key, password, token or cookie value", str(leaked))
        report(all(e["status"] is not None for e in h.ctl("GET", "/log")), "every logged call has a status")
        srv_log = open(os.path.join(tmp, "server.log")).read()
        leaked = [v[:4] + "..." for v in (PW, PW_NEW, CONTROL, ANON, SERVICE) if v in srv_log]
        report(not leaked, "server log holds no password or key", str(leaked))
    finally:
        for p in procs:
            if p.poll() is None:
                p.send_signal(signal.SIGTERM)
        for p in procs:
            try:
                p.wait(5)
            except subprocess.TimeoutExpired:
                p.kill()
        shutil.rmtree(tmp, ignore_errors=True)


def flow(h):
    cred = lambda email=EMAIL, password=None: {"email": email, "password": password or PW}
    b = lambda: Browser(h.sp)
    print("-- sign-up")
    j1 = b()
    h.step("sign-up, immediate session", "sign_up_with_session", j1, "POST", "/api/auth/sign-up", cred())
    report(bool(j1.value("decksupervisor_access_token") and j1.value("decksupervisor_refresh_token")), "sign-up set both session cookies")
    h.step("sign-up, duplicate", "sign_up_already_registered", b(), "POST", "/api/auth/sign-up", cred())
    h.ctl("POST", "/config", {"min_password_length": 8})
    h.step("sign-up, weak password (provider minimum 8)", "sign_up_weak_password", b(), "POST", "/api/auth/sign-up", cred("weak@example.test", "abc123"))
    h.ctl("POST", "/config", {"min_password_length": 6})
    h.ctl("POST", "/config", {"signup_mode": "confirm"})
    h.step("sign-up, confirmation pending", "sign_up_confirmation_pending", b(), "POST", "/api/auth/sign-up", cred("pending@example.test"))
    st, _, raw = h.step("sign-in, unconfirmed account", None, b(), "POST", "/api/auth/sign-in", cred("pending@example.test"))
    report(st == 401 and raw == "Email not confirmed\n", "unconfirmed sign-in is a 401 carrying the provider message", repr(raw))
    mail = [e for e in h.ctl("GET", "/outbox?to=pending@example.test") if e["kind"] == "signup"]
    report(len(mail) == 1, "confirmation mail captured in the outbox")
    secret_values.add(mail[0]["token_hash"])
    conn = http.client.HTTPConnection("127.0.0.1", h.pp, timeout=10)
    conn.request("POST", "/auth/v1/verify", json.dumps({"type": "signup", "token_hash": mail[0]["token_hash"]}), {"apikey": ANON, "Content-Type": "application/json"})
    report(conn.getresponse().status == 200, "provider confirms the account (stands in for the email link)")
    conn.close()
    h.ctl("POST", "/config", {"signup_mode": "immediate"})
    h.step("sign-in, confirmed account", "sign_in_success", b(), "POST", "/api/auth/sign-in", cred("pending@example.test"))

    print("-- sign-in, session, refresh across access-token expiry")
    h.step("sign-in, wrong password", "sign_in_wrong_credentials", b(), "POST", "/api/auth/sign-in", cred(password="wrong-password-1"))
    h.step("sign-in, unknown user", "sign_in_wrong_credentials", b(), "POST", "/api/auth/sign-in", cred("nobody@example.test"))
    j1, j2 = b(), b()
    h.step("sign-in (browser 1)", "sign_in_success", j1, "POST", "/api/auth/sign-in", cred())
    h.step("sign-in (browser 2)", "sign_in_success", j2, "POST", "/api/auth/sign-in", cred())
    h.step("session read", "session_success", j1, "GET", "/api/auth/session")
    old_access, old_refresh = j1.value("decksupervisor_access_token"), j1.value("decksupervisor_refresh_token")
    stale = {"decksupervisor_refresh_token": (old_refresh, "/")}
    h.ctl("POST", "/clock", {"advance_seconds": 3601})
    h.step("session read after the access token expired (refresh happens)", "session_access_refused_refresh_succeeds", j1, "GET", "/api/auth/session")
    report(j1.value("decksupervisor_access_token") not in ("", old_access) and j1.value("decksupervisor_refresh_token") not in ("", old_refresh), "access and refresh cookies were both replaced (rotation)")
    h.step("session read with the new cookies", "session_success", j1, "GET", "/api/auth/session")
    h.ctl("POST", "/clock", {"advance_seconds": 30})
    h.step("session read with the rotated-away refresh cookie (reuse)", "session_refresh_only_refused", b(), "GET", "/api/auth/session", cookies=stale)
    h.step("reuse revoked the family: browser 1 is signed out too", None, j1, "GET", "/api/auth/session", expect_upstream=None)
    report(j1.value("decksupervisor_refresh_token") == "", "family revocation cleared browser 1's cookies (not in the goldens: GoTrue behaviour the contract fake does not model)")

    print("-- sign-out")
    h.step("session read for browser 2 (its access token expired, refresh happens)", "session_access_refused_refresh_succeeds", j2, "GET", "/api/auth/session")
    access2, refresh2 = j2.value("decksupervisor_access_token"), j2.value("decksupervisor_refresh_token")
    h.step("sign-out (local scope)", "sign_out_success", j2, "POST", "/api/auth/sign-out")
    report(j2.jar == {}, "sign-out cleared the cookies")
    conn = http.client.HTTPConnection("127.0.0.1", h.pp, timeout=10)
    conn.request("GET", "/auth/v1/user", headers={"apikey": ANON, "Authorization": "Bearer " + access2})
    report(conn.getresponse().status == 403, "provider no longer accepts the signed-out access token")
    conn.close()
    h.step("replay of the signed-out refresh cookie", "session_refresh_only_refused", b(), "GET", "/api/auth/session", cookies={"decksupervisor_refresh_token": (refresh2, "/")})
    h.step("sign-out without cookies", "sign_out_no_cookies", b(), "POST", "/api/auth/sign-out")

    print("-- provider outage")
    j3 = b()
    h.ctl("POST", "/fail", {"count": 1, "drop": True, "path_prefix": "/auth/v1/token"})
    h.step("sign-in while the provider drops the connection", "sign_in_provider_unreachable", b(), "POST", "/api/auth/sign-in", cred())
    h.step("sign-in (browser 3)", "sign_in_success", j3, "POST", "/api/auth/sign-in", cred())
    h.ctl("POST", "/clock", {"advance_seconds": 3601})
    h.ctl("POST", "/fail", {"count": 2, "status": 503, "path_prefix": "/auth/v1"})
    h.step("session read during a provider outage", "session_provider_unavailable", j3, "GET", "/api/auth/session")
    report(bool(j3.value("decksupervisor_refresh_token")), "an outage keeps the cookies")
    h.step("session read after the outage ends", "session_access_refused_refresh_succeeds", j3, "GET", "/api/auth/session")
    j4 = b()
    h.step("sign-in (browser 4, to be revoked by the reset)", "sign_in_success", j4, "POST", "/api/auth/sign-in", cred())

    print("-- recovery")
    h.step("recovery request, known address", "recovery_request_success", b(), "POST", "/api/auth/recovery/request", {"email": EMAIL})
    _, body_known, raw_known = h.step("recovery request, unknown address", "recovery_request_success", b(), "POST", "/api/auth/recovery/request", {"email": "ghost@example.test"}, expect_upstream=None)
    mails = [e for e in h.ctl("GET", "/outbox") if e["kind"] == "recovery"]
    report([m["to"] for m in mails] == [EMAIL] and mails[0]["redirect_to"] == REDIRECT, "outbox holds one recovery mail, for the known address only, with the server-selected redirect")
    t1 = mails[0]["token_hash"]
    secret_values.add(t1)
    jr = b()
    mark = h.log_len()
    h.step("recovery verify", "recovery_verify_success", jr, "POST", "/api/auth/recovery/verify", {"token_hash": t1}, mark=mark, expect_upstream=None)
    h.step("recovery status after verify", "recovery_flow_verify_then_status", jr, "GET", "/api/auth/recovery/status", mark=mark)
    h.step("recovery verify, same link again", "recovery_verify_token_hash_replay", b(), "POST", "/api/auth/recovery/verify", {"token_hash": t1},
           expect_upstream=[golden_sig(json.load(open(os.path.join(GOLDEN, "recovery_verify_token_hash_replay.json")))["upstream"][-1])])
    h.ctl("DELETE", "/outbox")
    h.step("second recovery request", "recovery_request_success", b(), "POST", "/api/auth/recovery/request", {"email": EMAIL})
    t2 = [e for e in h.ctl("GET", "/outbox") if e["kind"] == "recovery"][0]["token_hash"]
    secret_values.add(t2)
    jr2 = b()
    mark = h.log_len()
    h.step("recovery verify (second link)", "recovery_verify_success", jr2, "POST", "/api/auth/recovery/verify", {"token_hash": t2}, expect_upstream=None)
    reset = {"password": PW_NEW, "confirm_password": PW_NEW}
    before_reset = dict(jr2.jar)  # the sealed recovery cookie, to replay it after it was spent
    h.step("reset password", "recovery_flow_verify_then_reset", jr2, "POST", "/api/auth/recovery/reset", reset, mark=mark)
    # The contract fake lets a spent recovery token through to claim_recovery_grant; GoTrue has already
    # revoked its session (global sign-out), so the real provider stops the replay one call earlier.
    g = json.load(open(os.path.join(GOLDEN, "recovery_flow_reset_replay_rejected.json")))
    h.step("replay of the spent reset (documented upstream difference)", "recovery_flow_reset_replay_rejected", b(), "POST", "/api/auth/recovery/reset", reset,
           cookies=before_reset, mark=mark, expect_upstream=[golden_sig(u) for u in g["upstream"][:8]])
    print("-- after the reset")
    h.step("sign-in with the old password", "sign_in_wrong_credentials", b(), "POST", "/api/auth/sign-in", cred())
    h.step("sign-in with the new password", "sign_in_success", b(), "POST", "/api/auth/sign-in", cred(password=PW_NEW))
    st, _, _ = h.step("session of browser 3 (signed in before the reset)", None, j3, "GET", "/api/auth/session", expect_upstream=None)
    report(st == 401, "sessions from before the reset are revoked (browser 3)")
    st, _, _ = h.step("session of browser 4 (signed in before the reset)", None, j4, "GET", "/api/auth/session", expect_upstream=None)
    report(st == 401, "sessions from before the reset are revoked (browser 4)")


def main():
    try:
        run()
    except SystemExit as exc:
        if exc.code not in (0, None):
            print("ABORT: %s" % exc.code)
            counts["bad"] += 1
    print("\ngo integration: %d steps matched, %d did not" % (counts["ok"], counts["bad"]))
    return 0 if counts["bad"] == 0 and counts["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Self test for the fake Auth provider. Run: python3 selftest.py (exit 0 = all passed).

Starts the provider on an ephemeral loopback port with a frozen virtual clock,
so nothing here sleeps; time moves only through /__control/clock.
"""
import base64
import http.client
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PROVIDER = os.path.join(HERE, "provider.py")
ANON, SERVICE = "sb_publishable_" + secrets.token_hex(12), "sb_secret_" + secrets.token_hex(12)
CONTROL = "ctl-" + secrets.token_hex(12)
PW, PW2 = "Synthetic-pass-" + secrets.token_hex(3), "Synthetic-new-" + secrets.token_hex(3)
START = "2026-01-01T00:00:00Z"
results = {"pass": 0, "fail": 0, "skip": 0}
seen_secrets = {ANON, SERVICE, CONTROL, PW, PW2}


def check(name, cond, detail=""):
    results["pass" if cond else "fail"] += 1
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else "  -> " + str(detail)))
    return cond


def skip(name, why):
    results["skip"] += 1
    print("SKIP %s (%s)" % (name, why))


class Instance:
    """One provider process."""

    def __init__(self, *extra, env=None, wait=True):
        e = dict(os.environ, FAKE_AUTH_ANON_KEY=ANON, FAKE_AUTH_SERVICE_KEY=SERVICE, FAKE_AUTH_CONTROL_TOKEN=CONTROL)
        e.update(env or {})
        self.proc = subprocess.Popen([sys.executable, PROVIDER, "--port", "0", "--frozen-clock", "--start-time", START, *extra],
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=e)
        self.port = None
        if wait:
            line = self.proc.stdout.readline()
            m = re.search(r"listening on http://[0-9.]+:(\d+)", line)
            if not m:
                self.proc.kill()
                raise RuntimeError("provider did not start: " + line + self.proc.stderr.read())
            self.port = int(m.group(1))

    def call(self, method, path, body=None, key=ANON, bearer=None, control=False, headers=None):
        h = dict(headers or {})
        if key:
            h["apikey"] = key
        if bearer:
            h["Authorization"] = "Bearer " + bearer
        if control:
            h["X-Control-Token"] = CONTROL if control is True else control
        data = None if body is None else json.dumps(body)
        if data is not None:
            h["Content-Type"] = "application/json"
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request(method, path, body=data, headers=h)
            res = conn.getresponse()
            raw = res.read()
            out = json.loads(raw) if raw else None
        finally:
            conn.close()
        for token_field in ("access_token", "refresh_token"):
            if isinstance(out, dict) and out.get(token_field):
                seen_secrets.add(out[token_field])
        return res.status, out

    def ctl(self, method, path, body=None):
        status, out = self.call(method, "/__control" + path, body, key=None, control=True)
        return out if status < 300 else (status, out)

    def clock(self, seconds):
        return self.ctl("POST", "/clock", {"advance_seconds": seconds})

    def stop(self):
        if self.proc.poll() is None:
            self.proc.send_signal(signal.SIGTERM)
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        for stream in (self.proc.stdout, self.proc.stderr):
            stream.close()
        return self.proc.returncode


def claims(token):
    return json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))


def sign_up(p, email, password=None):
    return p.call("POST", "/auth/v1/signup", {"email": email, "password": password or PW})


def sign_in(p, email, password=None):
    return p.call("POST", "/auth/v1/token?grant_type=password", {"email": email, "password": password or PW})


def refresh(p, token):
    return p.call("POST", "/auth/v1/token?grant_type=refresh_token", {"refresh_token": token})


def outbox_token(p, to, kind):
    box = [e for e in p.ctl("GET", "/outbox?to=" + to) if e["kind"] == kind]
    return box[-1]["token_hash"] if box else None


def listening_addresses(pid):
    """Local addresses of the process's listening TCP sockets, from /proc (Linux)."""
    inodes = set()
    for fd in os.listdir("/proc/%d/fd" % pid):
        try:
            target = os.readlink("/proc/%d/fd/%s" % (pid, fd))
        except OSError:
            continue
        if target.startswith("socket:["):
            inodes.add(target[8:-1])
    found = []
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        if not os.path.exists(table):
            continue
        for line in open(table).read().splitlines()[1:]:
            f = line.split()
            if f[3] == "0A" and f[9] in inodes:
                found.append(f[1].rsplit(":", 1)[0])
    return found


def test_basics(p):
    print("-- safety, keys, control")
    check("bind: provider reports 127.0.0.1", p.ctl("GET", "/state")["bind"] == "127.0.0.1")
    if os.path.isdir("/proc/%d/fd" % p.proc.pid):
        addrs = listening_addresses(p.proc.pid)
        check("bind: every listening socket is loopback (/proc)", addrs and all(a == "0100007F" for a in addrs), addrs)
    else:
        skip("bind check via /proc", "no /proc")
    check("health needs no key", p.call("GET", "/auth/v1/health", key=None)[0] == 200)
    check("missing apikey -> 401", p.call("POST", "/auth/v1/token?grant_type=password", {}, key=None)[0] == 401)
    check("wrong apikey -> 401", p.call("POST", "/auth/v1/token?grant_type=password", {}, key="nope")[0] == 401)
    check("control token as apikey refused", p.call("GET", "/auth/v1/settings", key=CONTROL)[0] == 401)
    check("settings with anon key", p.call("GET", "/auth/v1/settings")[0] == 200)
    check("control without token -> 401", p.call("GET", "/__control/state", key=None)[0] == 401)
    check("control with wrong token -> 401", p.call("GET", "/__control/state", key=None, control="x" * 20)[0] == 401)
    check("control with anon key -> 401", p.call("GET", "/__control/state", key=ANON)[0] == 401)
    check("control with service key as token -> 401", p.call("GET", "/__control/state", key=None, control=SERVICE)[0] == 401)
    check("unemulated endpoint -> 404", p.call("GET", "/auth/v1/admin/audit")[0] == 404)
    check("admin DELETE not emulated -> 404", p.call("DELETE", "/auth/v1/admin/users/00000000-0000-0000-0000-000000000001", key=SERVICE)[0] == 404)
    check("malformed JSON -> 400", p.call("POST", "/auth/v1/signup", None, headers={"Content-Type": "application/json"})[0] in (400, 422))
    st, out = p.call("POST", "/auth/v1/signup", {"email": "x@gmail.com", "password": PW})
    check("real-looking email refused at sign-up (422)", st == 422 and "example.test" in out["msg"], (st, out))
    check("non-example email refused by control create", p.ctl("POST", "/accounts", {"email": "who@example.com", "password": PW})[0] == 422)
    check("non-example email refused on sign-in", sign_in(p, "who@example.org")[0] == 422)
    check("non-example email refused on recover", p.call("POST", "/auth/v1/recover", {"email": "who@example.net"})[0] == 422)
    check("*.invalid accepted", p.ctl("POST", "/accounts", {"email": "ok@anything.invalid", "password": PW})["email"] == "ok@anything.invalid")
    check("bare example.test.evil.com refused", p.ctl("POST", "/accounts", {"email": "a@example.test.evil.com"})[0] == 422)


def test_signup_signin(p):
    print("-- sign-up, sign-in, tokens")
    st, out = sign_up(p, "Immediate@Example.test")
    check("sign-up immediate: 200 with session", st == 200 and out.get("access_token") and out.get("refresh_token"), (st, out))
    check("sign-up immediate: bearer, expires_in, expires_at", out["token_type"] == "bearer" and out["expires_in"] == 3600 and out["expires_at"] == claims(out["access_token"])["exp"])
    check("sign-up: email lower-cased, confirmed", out["user"]["email"] == "immediate@example.test" and out["user"]["email_confirmed_at"])
    c = claims(out["access_token"])
    check("jwt claims: sub/email/role/aud/session_id", c["sub"] == out["user"]["id"] and c["email"] == "immediate@example.test" and c["role"] == "authenticated" and c["aud"] == "authenticated" and c["session_id"])
    check("jwt claims: iat=virtual now, exp=iat+ttl, auth_time, amr", c["iat"] == 1767225600 and c["exp"] == c["iat"] + 3600 and c["auth_time"] == c["iat"] and c["amr"][0]["method"] == "password")
    head = json.loads(base64.urlsafe_b64decode(out["access_token"].split(".")[0] + "=="))
    check("jwt header HS256", head["alg"] == "HS256" and len(out["access_token"].split(".")) == 3)
    check("duplicate sign-up -> 422 user_already_exists", sign_up(p, "immediate@example.test")[1].get("error_code") == "user_already_exists")
    st, out = p.call("POST", "/auth/v1/signup", {"email": "short@example.test", "password": "abc"})
    check("weak password -> 422 weak_password", st == 422 and out["error_code"] == "weak_password", out)
    check("sign-up without email -> 422", p.call("POST", "/auth/v1/signup", {"password": PW})[0] == 422)
    st, out = p.call("POST", "/auth/v1/signup", {"email": "meta@example.test", "password": PW, "data": {"role": "admin", "name": "N"}})
    check("user_metadata stored but role claim stays authenticated", out["user"]["user_metadata"]["role"] == "admin" and out["user"]["role"] == "authenticated" and claims(out["access_token"])["role"] == "authenticated")
    st, out = sign_in(p, "immediate@example.test")
    check("password sign-in ok", st == 200 and out["user"]["email"] == "immediate@example.test")
    st, out = sign_in(p, "immediate@example.test", "wrong-password-1")
    check("wrong password -> 400 invalid_grant, Invalid login credentials", st == 400 and out["error"] == "invalid_grant" and out["msg"] == out["error_description"] == "Invalid login credentials" and out["error_code"] == "invalid_credentials", (st, out))
    st2, out2 = sign_in(p, "nobody@example.test")
    check("unknown user: same answer as wrong password", (st2, out2) == (st, out), (st2, out2))
    check("empty credentials -> invalid credentials", p.call("POST", "/auth/v1/token?grant_type=password", {})[1]["msg"] == "Invalid login credentials")
    check("unsupported grant_type -> 400", p.call("POST", "/auth/v1/token?grant_type=pkce", {})[0] == 400)
    # user endpoint
    st, out = p.call("POST", "/auth/v1/token?grant_type=password", {"email": "immediate@example.test", "password": PW})
    tok = out["access_token"]
    st, user = p.call("GET", "/auth/v1/user", bearer=tok)
    check("GET /user with access token", st == 200 and user["id"] == out["user"]["id"] and user["email"] == "immediate@example.test")
    check("GET /user without bearer -> 401", p.call("GET", "/auth/v1/user")[0] == 401)
    check("GET /user with anon key as bearer -> 403", p.call("GET", "/auth/v1/user", bearer=ANON)[0] == 403)
    check("GET /user with tampered token -> 401", p.call("GET", "/auth/v1/user", bearer=tok[:-3] + "AAA")[0] == 401)
    check("GET /user without apikey -> 401", p.call("GET", "/auth/v1/user", key=None, bearer=tok)[0] == 401)
    check("GET /user with service apikey + user bearer ok", p.call("GET", "/auth/v1/user", key=SERVICE, bearer=tok)[0] == 200)
    # expiry with the virtual clock
    p.clock(3599)
    check("access token valid 1s before exp", p.call("GET", "/auth/v1/user", bearer=tok)[0] == 200)
    p.clock(2)
    st, out = p.call("GET", "/auth/v1/user", bearer=tok)
    check("access token expired after clock advance -> 401 bad_jwt", st == 401 and out["error_code"] == "bad_jwt", (st, out))


def test_refresh(p):
    print("-- refresh rotation and reuse")
    p.ctl("POST", "/accounts", {"email": "rot@example.test", "password": PW})
    st, s1 = sign_in(p, "rot@example.test")
    r1 = s1["refresh_token"]
    check("refresh token is opaque short string", len(r1) == 12 and "." not in r1)
    p.clock(1)  # a token issued in the same second would be byte-identical (as in GoTrue)
    st, s2 = refresh(p, r1)
    check("refresh: 200 with new access and rotated refresh token", st == 200 and s2["refresh_token"] != r1 and s2["access_token"] != s1["access_token"], st)
    check("refresh: same session_id, same auth_time", claims(s2["access_token"])["session_id"] == claims(s1["access_token"])["session_id"])
    p.clock(30)
    st, s3 = refresh(p, s2["refresh_token"])
    check("rotation chain continues", st == 200 and claims(s3["access_token"])["auth_time"] == claims(s1["access_token"])["auth_time"])
    check("auth_time unchanged by refresh while iat advances", claims(s3["access_token"])["iat"] > claims(s1["access_token"])["iat"])
    # reuse after the grace interval -> family revoked
    p.clock(11)
    st, out = refresh(p, r1)
    check("reuse of an old refresh token -> 400 Already Used", st == 400 and out["error_code"] == "refresh_token_already_used" and out["error"] == "invalid_grant", (st, out))
    st, out = refresh(p, s3["refresh_token"])
    check("reuse revoked the whole family: newest token refused", st == 400, (st, out))
    check("reuse revoked the family: access token refused (session_not_found)", p.call("GET", "/auth/v1/user", bearer=s3["access_token"])[0] == 403)
    check("unknown refresh token -> 400 not found", refresh(p, "doesnotexist")[1]["error_code"] == "refresh_token_not_found")
    check("missing refresh token -> 400", p.call("POST", "/auth/v1/token?grant_type=refresh_token", {})[0] == 400)
    # grace interval
    st, a = sign_in(p, "rot@example.test")
    st, b = refresh(p, a["refresh_token"])
    p.clock(5)
    st, c = refresh(p, a["refresh_token"])
    check("reuse inside the grace interval returns the already-rotated token", st == 200 and c["refresh_token"] == b["refresh_token"] and c["access_token"] != "", (st, c))
    st, d = refresh(p, b["refresh_token"])
    check("current token still usable after a grace reuse", st == 200 and d["refresh_token"] != b["refresh_token"])
    # configurable interval
    p.ctl("POST", "/config", {"reuse_interval": 0})
    st, a = sign_in(p, "rot@example.test")
    refresh(p, a["refresh_token"])
    check("reuse_interval 0: immediate reuse revokes", refresh(p, a["refresh_token"])[0] == 400)
    p.ctl("POST", "/config", {"reuse_interval": 10})
    # logout then refresh
    st, a = sign_in(p, "rot@example.test")
    p.call("POST", "/auth/v1/logout?scope=local", bearer=a["access_token"])
    check("refresh after logout -> 400 not found", refresh(p, a["refresh_token"])[0] == 400)
    # session limits
    p.ctl("POST", "/config", {"session_timebox": 600, "session_inactivity": 120})
    st, a = sign_in(p, "rot@example.test")
    p.clock(100)
    st, b = refresh(p, a["refresh_token"])
    check("inactivity limit: refresh inside the window ok", st == 200)
    p.clock(130)
    st, out = refresh(p, b["refresh_token"])
    check("inactivity limit: refresh after idle -> 400 session_expired", st == 400 and out["error_code"] == "session_expired", (st, out))
    check("inactivity limit: access token of that session refused", p.call("GET", "/auth/v1/user", bearer=b["access_token"])[0] == 403)
    p.ctl("POST", "/config", {"session_inactivity": 0})
    st, a = sign_in(p, "rot@example.test")
    for _ in range(5):
        p.clock(100)
        st, a = refresh(p, a["refresh_token"])
    check("timebox: still valid at 500s", st == 200)
    p.clock(101)
    st, out = refresh(p, a["refresh_token"])
    check("timebox: refresh past the absolute limit -> session_expired", st == 400 and out["error_code"] == "session_expired", (st, out))
    p.ctl("POST", "/config", {"session_timebox": 0, "session_inactivity": 0})


def test_logout(p):
    print("-- logout scopes")
    p.ctl("POST", "/accounts", {"email": "lo@example.test", "password": PW})
    def three():
        return [sign_in(p, "lo@example.test")[1] for _ in range(3)]
    a, b, c = three()
    st, _ = p.call("POST", "/auth/v1/logout?scope=local", bearer=a["access_token"])
    check("logout local: 204", st == 204)
    check("logout local: that session gone", p.call("GET", "/auth/v1/user", bearer=a["access_token"])[0] == 403)
    check("logout local: others stay", p.call("GET", "/auth/v1/user", bearer=b["access_token"])[0] == 200 and p.call("GET", "/auth/v1/user", bearer=c["access_token"])[0] == 200)
    check("logout local: its refresh token is gone", refresh(p, a["refresh_token"])[0] == 400)
    st, _ = p.call("POST", "/auth/v1/logout?scope=others", bearer=b["access_token"])
    check("logout others: 204, current stays, other revoked", st == 204 and p.call("GET", "/auth/v1/user", bearer=b["access_token"])[0] == 200 and p.call("GET", "/auth/v1/user", bearer=c["access_token"])[0] == 403)
    a, b, c = three()
    st, _ = p.call("POST", "/auth/v1/logout", bearer=a["access_token"])
    check("logout default is global: all sessions gone", st == 204 and all(p.call("GET", "/auth/v1/user", bearer=x["access_token"])[0] == 403 for x in (a, b, c)))
    a, b, c = three()
    p.call("POST", "/auth/v1/logout?scope=global", bearer=b["access_token"])
    check("logout global explicit", p.call("GET", "/auth/v1/user", bearer=a["access_token"])[0] == 403)
    check("logout bad scope -> 400", p.call("POST", "/auth/v1/logout?scope=everything", bearer=sign_in(p, "lo@example.test")[1]["access_token"])[0] == 400)
    check("logout without bearer -> 401", p.call("POST", "/auth/v1/logout?scope=local")[0] == 401)
    check("logout with expired token -> 401", (p.clock(4000), p.call("POST", "/auth/v1/logout", bearer=a["access_token"]))[1][0] == 401)


def test_confirmation(p):
    print("-- confirmation modes, disabled accounts")
    p.ctl("POST", "/config", {"signup_mode": "confirm"})
    st, out = sign_up(p, "pending@example.test")
    check("confirm mode: 200 with bare user, no session", st == 200 and "access_token" not in out and out["email"] == "pending@example.test" and out["email_confirmed_at"] is None, (st, out))
    st, out = sign_in(p, "pending@example.test")
    check("confirm mode: unconfirmed sign-in -> 400 email_not_confirmed", st == 400 and out["error_code"] == "email_not_confirmed" and out["msg"] == "Email not confirmed", (st, out))
    check("confirm mode: duplicate sign-up -> 422", sign_up(p, "pending@example.test")[0] == 422)
    token = outbox_token(p, "pending@example.test", "signup")
    check("confirm mode: confirmation mail in the outbox", bool(token) and len(token) >= 40)
    seen_secrets.add(token)
    st, out = p.call("POST", "/auth/v1/verify", {"type": "signup", "token_hash": token})
    check("verify signup: 200 with session and email_confirmed_at", st == 200 and out["access_token"] and out["user"]["email_confirmed_at"], (st, out))
    check("verify signup: amr otp", claims(out["access_token"])["amr"][0]["method"] == "otp")
    check("verify signup: single use", p.call("POST", "/auth/v1/verify", {"type": "signup", "token_hash": token})[0] == 403)
    check("after confirmation password sign-in works", sign_in(p, "pending@example.test")[0] == 200)
    # control confirm
    p.ctl("POST", "/accounts", {"email": "manual@example.test", "password": PW, "confirmed": False})
    check("control-created unconfirmed account refused at sign-in", sign_in(p, "manual@example.test")[0] == 400)
    check("control confirm", p.ctl("POST", "/accounts/manual@example.test/confirm")["email_confirmed_at"] is not None and sign_in(p, "manual@example.test")[0] == 200)
    # expired confirmation link
    sign_up(p, "late@example.test")
    token = outbox_token(p, "late@example.test", "signup")
    seen_secrets.add(token)
    p.clock(3601)
    st, out = p.call("POST", "/auth/v1/verify", {"type": "signup", "token_hash": token})
    check("expired confirmation link -> 403 otp_expired", st == 403 and out["error_code"] == "otp_expired", (st, out))
    # obfuscated duplicate
    p.ctl("POST", "/config", {"duplicate_signup": "obfuscate"})
    st, out = sign_up(p, "pending@example.test")
    check("duplicate_signup=obfuscate: looks like a new unconfirmed user", st == 200 and out["email_confirmed_at"] is None)
    p.ctl("POST", "/config", {"duplicate_signup": "error", "signup_mode": "immediate"})
    # disabled
    p.ctl("POST", "/accounts", {"email": "ban@example.test", "password": PW})
    st, ok = sign_in(p, "ban@example.test")
    check("account disabled: before, sign-in works", st == 200)
    dis = p.ctl("POST", "/accounts/ban@example.test/disable")
    check("account disabled: banned_until set", bool(dis.get("banned_until")))
    st, out = sign_in(p, "ban@example.test")
    check("account disabled: sign-in refused 403 user_banned", st == 403 and out["error_code"] == "user_banned", (st, out))
    check("account disabled: existing access token refused", p.call("GET", "/auth/v1/user", bearer=ok["access_token"])[0] == 403)
    check("account disabled: refresh refused", refresh(p, ok["refresh_token"])[0] == 403)
    sent = len(p.ctl("GET", "/outbox?to=ban@example.test"))
    p.call("POST", "/auth/v1/recover", {"email": "ban@example.test"})
    check("account disabled: no recovery mail", len(p.ctl("GET", "/outbox?to=ban@example.test")) == sent)
    p.ctl("POST", "/accounts/ban@example.test/enable")
    check("account re-enabled: sign-in works", sign_in(p, "ban@example.test")[0] == 200)
    check("unknown account -> control 404", p.ctl("POST", "/accounts/zzz@example.test/disable")[0] == 404)
    st, out = p.call("POST", "/auth/v1/admin/users", {"email": "adm@example.test", "password": PW, "email_confirm": True, "ban_duration": "none"}, key=SERVICE)
    check("admin create user with service key", st == 200 and out["email_confirmed_at"], (st, out))
    uid = out["id"]
    check("admin create with anon key -> 403", p.call("POST", "/auth/v1/admin/users", {"email": "adm2@example.test"}, key=ANON)[0] == 403)
    check("admin get/list", p.call("GET", "/auth/v1/admin/users/" + uid, key=SERVICE)[0] == 200 and len(p.call("GET", "/auth/v1/admin/users", key=SERVICE)[1]["users"]) > 3)
    st, out = p.call("PUT", "/auth/v1/admin/users/" + uid, {"ban_duration": "24h"}, key=SERVICE)
    check("admin ban 24h then the ban lapses with the clock", out["banned_until"] and sign_in(p, "adm@example.test")[0] == 403 and (p.clock(86401), sign_in(p, "adm@example.test"))[1][0] == 200)


def test_recovery(p):
    print("-- recovery")
    p.ctl("POST", "/accounts", {"email": "rec@example.test", "password": PW})
    s_a, s_b = sign_in(p, "rec@example.test")[1], sign_in(p, "rec@example.test")[1]
    st1, out1 = p.call("POST", "/auth/v1/recover?redirect_to=http%3A%2F%2Flocalhost%3A3000%2Freset-password", {"email": "rec@example.test"})
    st2, out2 = p.call("POST", "/auth/v1/recover", {"email": "ghost@example.test"})
    check("recover: identical answer for known and unknown address", (st1, out1) == (st2, out2) == (200, {}), ((st1, out1), (st2, out2)))
    box = p.ctl("GET", "/outbox")
    check("recover: one mail for the known address only", [e["to"] for e in box if e["kind"] == "recovery"] == ["rec@example.test"], box)
    mail = [e for e in box if e["kind"] == "recovery"][0]
    check("recover: outbox keeps redirect_to and expiry", mail["redirect_to"] == "http://localhost:3000/reset-password" and mail["expires_at"] > mail["created_at"])
    token = mail["token_hash"]
    seen_secrets.add(token)
    st, rs = p.call("POST", "/auth/v1/verify", {"type": "recovery", "token_hash": token})
    check("verify recovery: 200 session for the right user", st == 200 and rs["user"]["email"] == "rec@example.test" and claims(rs["access_token"])["amr"][0]["method"] == "otp", (st, rs))
    check("verify recovery: single use", p.call("POST", "/auth/v1/verify", {"type": "recovery", "token_hash": token})[0] == 403)
    check("verify with wrong type for the token -> 403", p.call("POST", "/auth/v1/verify", {"type": "signup", "token_hash": token})[0] == 403)
    check("verify unsupported type -> 400", p.call("POST", "/auth/v1/verify", {"type": "magiclink", "token_hash": "x"})[0] == 400)
    st, out = p.call("PUT", "/auth/v1/user", {"password": PW}, bearer=rs["access_token"])
    check("PUT /user same password -> 422 same_password", st == 422 and out["error_code"] == "same_password")
    check("PUT /user weak password -> 422", p.call("PUT", "/auth/v1/user", {"password": "abc"}, bearer=rs["access_token"])[0] == 422)
    check("PUT /user without bearer -> 401", p.call("PUT", "/auth/v1/user", {"password": PW2})[0] == 401)
    check("PUT /user email change not emulated -> 422", p.call("PUT", "/auth/v1/user", {"email": "other@example.test"}, bearer=rs["access_token"])[0] == 422)
    st, out = p.call("PUT", "/auth/v1/user", {"password": PW2, "data": {"nick": "x"}}, bearer=rs["access_token"])
    check("PUT /user new password: 200, metadata merged", st == 200 and out["user_metadata"]["nick"] == "x", (st, out))
    check("PUT alone does not end other sessions (GoTrue default)", p.call("GET", "/auth/v1/user", bearer=s_a["access_token"])[0] == 200)
    st, _ = p.call("POST", "/auth/v1/logout", bearer=rs["access_token"])
    check("global logout with the recovery token: 204", st == 204)
    check("old sessions revoked after reset (access)", p.call("GET", "/auth/v1/user", bearer=s_a["access_token"])[0] == 403 and p.call("GET", "/auth/v1/user", bearer=s_b["access_token"])[0] == 403)
    check("old sessions revoked after reset (refresh)", refresh(p, s_a["refresh_token"])[0] == 400)
    check("recovery session itself revoked after global logout", p.call("GET", "/auth/v1/user", bearer=rs["access_token"])[0] == 403)
    check("old password rejected", sign_in(p, "rec@example.test", PW)[0] == 400)
    check("new password accepted", sign_in(p, "rec@example.test", PW2)[0] == 200)
    # expiry and supersession
    p.call("POST", "/auth/v1/recover", {"email": "rec@example.test"})
    old = outbox_token(p, "rec@example.test", "recovery")
    p.call("POST", "/auth/v1/recover", {"email": "rec@example.test"})
    new = outbox_token(p, "rec@example.test", "recovery")
    seen_secrets.update({old, new})
    check("a newer recovery mail supersedes the older link", old != new and p.call("POST", "/auth/v1/verify", {"type": "recovery", "token_hash": old})[0] == 403)
    p.clock(3601)
    st, out = p.call("POST", "/auth/v1/verify", {"type": "recovery", "token_hash": new})
    check("expired recovery link -> 403 otp_expired", st == 403 and out["msg"] == "Email link is invalid or has expired", (st, out))
    check("garbage token_hash -> 403", p.call("POST", "/auth/v1/verify", {"type": "recovery", "token_hash": "0" * 56})[0] == 403)
    # revoke on password update option
    p.ctl("POST", "/config", {"revoke_sessions_on_password_update": True})
    x, y = sign_in(p, "rec@example.test", PW2)[1], sign_in(p, "rec@example.test", PW2)[1]
    p.call("PUT", "/auth/v1/user", {"password": PW}, bearer=x["access_token"])
    check("revoke_sessions_on_password_update ends the other sessions", p.call("GET", "/auth/v1/user", bearer=y["access_token"])[0] == 403 and p.call("GET", "/auth/v1/user", bearer=x["access_token"])[0] == 200)
    p.ctl("POST", "/config", {"revoke_sessions_on_password_update": False})
    # email rate limit
    p.ctl("POST", "/config", {"email_min_interval": 60})
    p.call("POST", "/auth/v1/recover", {"email": "rec@example.test"})
    st, out = p.call("POST", "/auth/v1/recover", {"email": "rec@example.test"})
    check("email_min_interval: second request -> 429 over_email_send_rate_limit", st == 429 and out["error_code"] == "over_email_send_rate_limit", (st, out))
    p.clock(61)
    check("email_min_interval: allowed again after the interval", p.call("POST", "/auth/v1/recover", {"email": "rec@example.test"})[0] == 200)
    p.ctl("POST", "/config", {"email_min_interval": 0})


def test_grants(p):
    print("-- minimal PostgREST recovery grant ledger")
    p.ctl("POST", "/accounts", {"email": "grant@example.test", "password": PW})
    tok = sign_in(p, "grant@example.test")[1]["access_token"]
    gid = "a" * 64
    expires = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 600))
    rpc = lambda name, body, t=tok: p.call("POST", "/rest/v1/rpc/" + name, body, bearer=t)
    check("grant register -> 204", rpc("register_recovery_grant", {"p_id": gid, "p_expires": expires})[0] == 204)
    check("grant register without a user token -> 401", p.call("POST", "/rest/v1/rpc/register_recovery_grant", {"p_id": gid, "p_expires": expires})[0] == 401)
    check("grant register with bad id -> 403", rpc("register_recovery_grant", {"p_id": "short", "p_expires": expires})[0] == 403)
    q = "/rest/v1/password_recovery_grants?id=eq.%s&select=id&state=eq.pending" % gid
    check("grant visible while pending", p.call("GET", q, bearer=tok)[1] == [{"id": gid}])
    check("grant claim -> true then false", rpc("claim_recovery_grant", {"p_id": gid})[1] is True and rpc("claim_recovery_grant", {"p_id": gid})[1] is False)
    check("grant finish failure releases it", rpc("finish_recovery_grant", {"p_id": gid, "p_success": False})[0] == 204 and rpc("claim_recovery_grant", {"p_id": gid})[1] is True)
    rpc("finish_recovery_grant", {"p_id": gid, "p_success": True})
    check("grant used: no longer pending, not claimable", p.call("GET", q, bearer=tok)[1] == [] and rpc("claim_recovery_grant", {"p_id": gid})[1] is False)
    other = sign_in(p, "rec@example.test", PW)[1]["access_token"]
    check("another user cannot claim", rpc("claim_recovery_grant", {"p_id": gid}, other)[1] is False)
    check("unknown REST path -> 404", p.call("GET", "/rest/v1/profiles", bearer=tok)[0] == 404)


def test_faults_log(p):
    print("-- outage injection, request log")
    p.ctl("POST", "/accounts", {"email": "out@example.test", "password": PW})
    p.ctl("POST", "/fail", {"count": 2, "status": 503})
    s1, _ = sign_in(p, "out@example.test")
    s2, _ = sign_in(p, "out@example.test")
    s3, _ = sign_in(p, "out@example.test")
    check("fail next 2 calls with 503, then recovers", (s1, s2, s3) == (503, 503, 200), (s1, s2, s3))
    p.ctl("POST", "/fail", {"count": 1, "status": 429, "body": {"msg": "rate limit"}, "path_prefix": "/auth/v1/user"})
    check("fault limited to a path prefix does not hit other paths", sign_in(p, "out@example.test")[0] == 200)
    st, out = p.call("GET", "/auth/v1/user", bearer=sign_in(p, "out@example.test")[1]["access_token"])
    check("fault with chosen status and body", st == 429 and out == {"msg": "rate limit"}, (st, out))
    p.ctl("POST", "/fail", {"count": 1, "drop": True})
    try:
        p.call("GET", "/auth/v1/settings")
        dropped = False
    except (http.client.HTTPException, OSError):
        dropped = True
    check("dropped connection (no response)", dropped)
    check("after the dropped call the provider answers again", p.call("GET", "/auth/v1/settings")[0] == 200)
    p.ctl("POST", "/fail", {"count": 5, "status": 500})
    p.ctl("DELETE", "/fail")
    check("fail DELETE clears pending faults", p.call("GET", "/auth/v1/settings")[0] == 200)
    log = p.ctl("GET", "/log")
    check("log: faulted calls flagged, dropped has status 'dropped'", any(e["fault"] and e["status"] == 503 for e in log) and any(e["status"] == "dropped" for e in log))
    check("log: records method, path, status, credential classes", all({"method", "path", "status", "apikey", "bearer"} <= set(e) for e in log))
    check("log: user bearer class seen, and service class", any(e["bearer"] == "user" for e in log) and any(e["apikey"] == "service" for e in log))
    check("log: control calls not logged", not any(e["path"].startswith("/__control") for e in log))
    text = json.dumps(log)
    leaked = [s[:4] + "..." for s in seen_secrets if s and s in text]
    check("log contains no token, password, key or control token", not leaked, leaked)
    check("log contains no email address", "@" not in text)
    check("outbox itself is readable only with the control token", p.call("GET", "/__control/outbox", key=None)[0] == 401)
    p.ctl("DELETE", "/log")
    check("log DELETE clears", p.ctl("GET", "/log") == [])
    p.ctl("DELETE", "/outbox")
    check("outbox DELETE clears", p.ctl("GET", "/outbox") == [])
    check("clock set to a given time", p.ctl("POST", "/clock", {"set": START})["now"].startswith("2026-01-01T00:00:00"))
    check("clock stays frozen between calls", p.ctl("GET", "/state")["now_epoch"] == p.ctl("GET", "/state")["now_epoch"])
    check("config: unknown key / wrong type refused", p.ctl("POST", "/config", {"nope": 1})[0] == 400 and p.ctl("POST", "/config", {"access_ttl": "x"})[0] == 400)
    p.ctl("POST", "/config", {"access_ttl": 60})
    st, out = sign_in(p, "out@example.test")
    check("config access_ttl applies", out["expires_in"] == 60 and claims(out["access_token"])["exp"] - claims(out["access_token"])["iat"] == 60)
    p.ctl("POST", "/config", {"access_ttl": 3600})
    check("reset clears sessions and outbox, keep_accounts keeps accounts", p.ctl("POST", "/reset", {"keep_accounts": True}) is None and p.ctl("GET", "/state")["sessions"] == 0 and p.ctl("GET", "/state")["accounts"] > 0)
    p.ctl("POST", "/reset", {})
    check("reset clears accounts", p.ctl("GET", "/state")["accounts"] == 0)


def test_running_clock():
    print("-- running (non-frozen) clock")
    e = dict(os.environ, FAKE_AUTH_ANON_KEY=ANON, FAKE_AUTH_SERVICE_KEY=SERVICE, FAKE_AUTH_CONTROL_TOKEN=CONTROL)
    proc = subprocess.Popen([sys.executable, PROVIDER, "--port", "0"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=e)
    try:
        port = int(proc.stdout.readline().split("127.0.0.1:")[1].split()[0])
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        read = lambda: (conn.request("GET", "/__control/state", headers={"X-Control-Token": CONTROL}), json.loads(conn.getresponse().read()))[1]
        a = read()
        check("default clock runs with real time", not a["frozen"] and abs(a["now_epoch"] - time.time()) < 5)
    finally:
        proc.send_signal(signal.SIGTERM)
        proc.wait(5)
        proc.stdout.close()
        proc.stderr.close()


def test_startup_refusals():
    print("-- startup safety")
    base = dict(os.environ, FAKE_AUTH_ANON_KEY=ANON, FAKE_AUTH_SERVICE_KEY=SERVICE, FAKE_AUTH_CONTROL_TOKEN=CONTROL)

    def run(args, env=None):
        return subprocess.run([sys.executable, PROVIDER, *args], env=env or base, capture_output=True, text=True, timeout=20)

    for port in (8080, 5432, 18080, 18081, 18082, 5193, 55439, 55444):
        r = run(["--port", str(port)])
        check("port %d refused" % port, r.returncode != 0 and "reserved" in r.stderr, r.stderr)
    r = run(["--port", "0", "--state-dir", "/var/not-temp-fake-auth"])
    check("state dir outside /tmp refused", r.returncode != 0 and "state-dir" in r.stderr, r.stderr)
    r = run(["--port", "0", "--state-dir", "/tmp/../var/x"])
    check("state dir via .. refused", r.returncode != 0 and "state-dir" in r.stderr, r.stderr)
    env = dict(base)
    env.pop("FAKE_AUTH_ANON_KEY")
    check("missing anon key refused", run(["--port", "0"], env).returncode != 0)
    env = dict(base, FAKE_AUTH_CONTROL_TOKEN=ANON)
    check("control token equal to a key refused", run(["--port", "0"], env).returncode != 0)
    env = dict(base, FAKE_AUTH_SERVICE_KEY=ANON)
    check("identical anon and service keys refused", run(["--port", "0"], env).returncode != 0)
    # no control token: control API does not exist
    e = dict(base)
    e.pop("FAKE_AUTH_CONTROL_TOKEN")
    proc = subprocess.Popen([sys.executable, PROVIDER, "--port", "0"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=e)
    try:
        port = int(proc.stdout.readline().split("127.0.0.1:")[1].split()[0])
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", "/__control/state", headers={"X-Control-Token": CONTROL})
        check("no control token configured: control API absent (404)", conn.getresponse().status == 404)
    finally:
        proc.send_signal(signal.SIGTERM)
        check("clean shutdown on SIGTERM (exit 0)", proc.wait(5) == 0)
        proc.stdout.close()
        proc.stderr.close()
    d = tempfile.mkdtemp(prefix="fake-auth-selftest.")
    try:
        a = Instance("--state-dir", d, "--seed-personas")
        st, out = sign_in(a, "supervisor@example.invalid", "Synthetic-test-only-42!")
        check("seed personas: old QA account signs in with the QA password and fixed id", st == 200 and out["user"]["id"] == "00000000-0000-0000-0000-000000000002", (st, out))
        a.ctl("POST", "/accounts", {"email": "kept@example.test", "password": PW})
        a.stop()
        check("state dir file is private (0600)", oct(os.stat(os.path.join(d, "accounts.json")).st_mode & 0o777) == "0o600")
        b = Instance("--state-dir", d)
        check("accounts persist across restart, sessions do not", sign_in(b, "kept@example.test")[0] == 200 and b.ctl("GET", "/state")["accounts"] == 5)
        b.stop()
    finally:
        shutil.rmtree(d, ignore_errors=True)


def free_port():
    import random
    while True:
        port = random.randint(40000, 54000)
        if port not in (5432, 5193, 18080, 18081, 18082):
            return port


def test_mirror():
    print("-- mirror writer (needs initdb/pg_ctl/psql)")
    if not all(shutil.which(x) for x in ("initdb", "pg_ctl", "psql")):
        return skip("mirror writer", "PostgreSQL binaries not on PATH")
    root = tempfile.mkdtemp(prefix="fake-auth-selftest-pg.")
    port = free_port()
    sql = lambda q: subprocess.run(["psql", "-X", "-q", "-At", "-h", root, "-p", str(port), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", q], capture_output=True, text=True).stdout.strip()
    try:
        subprocess.run(["initdb", "-D", root + "/data", "-U", "postgres", "--auth=trust", "--no-locale", "--encoding=UTF8"], capture_output=True, check=True)
        subprocess.run(["pg_ctl", "-D", root + "/data", "-o", "-k %s -p %d -c listen_addresses=''" % (root, port), "-l", root + "/pg.log", "-w", "start"], capture_output=True, check=True)
        flags = ["--mirror-host", root, "--mirror-port", str(port)]
        e = dict(os.environ, FAKE_AUTH_ANON_KEY=ANON, FAKE_AUTH_SERVICE_KEY=SERVICE, FAKE_AUTH_CONTROL_TOKEN=CONTROL)
        r = subprocess.run([sys.executable, PROVIDER, "--port", "0", *flags], env=e, capture_output=True, text=True, timeout=30)
        check("mirror: missing auth.users -> clear failure", r.returncode != 0 and "auth.users" in r.stderr and "does not exist" in r.stderr, r.stderr)
        sql("create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb, banned_until timestamptz, created_at timestamptz);")
        p = Instance(*flags)
        try:
            p.ctl("POST", "/config", {"signup_mode": "confirm"})
            sign_up(p, "mirror@example.test")
            row = sql("select email, email_confirmed_at is null, banned_until is null from auth.users where email='mirror@example.test'")
            check("mirror: sign-up appears in auth.users (unconfirmed)", row == "mirror@example.test|t|t", row)
            p.ctl("POST", "/accounts/mirror@example.test/confirm")
            check("mirror: confirmation mirrored", sql("select email_confirmed_at is not null from auth.users where email='mirror@example.test'") == "t")
            p.ctl("POST", "/accounts/mirror@example.test/disable")
            check("mirror: disable mirrored as banned_until", sql("select banned_until > now() from auth.users where email='mirror@example.test'") == "t")
            st, out = p.call("POST", "/auth/v1/signup", {"email": "meta2@example.test", "password": PW, "data": {"k": "it's"}})
            check("mirror: user metadata mirrored as jsonb", sql("select raw_user_meta_data->>'k' from auth.users where email='meta2@example.test'") == "it's")
            p.ctl("POST", "/reset", {})
            check("mirror: reset never deletes rows", sql("select count(*) from auth.users") == "2")
            sql("drop table auth.users")
            check("mirror: write failure surfaces as a 500, not a silent success", p.call("POST", "/auth/v1/signup", {"email": "m3@example.test", "password": PW})[0] == 500)
        finally:
            p.stop()
    finally:
        subprocess.run(["pg_ctl", "-D", root + "/data", "-m", "fast", "-w", "stop"], capture_output=True)
        shutil.rmtree(root, ignore_errors=True)


def guarded(fn, *args):
    """A crash inside a test group is a failure, and the remaining groups still run."""
    try:
        fn(*args)
    except Exception as exc:
        check("%s ran to completion" % fn.__name__, False, "%s: %s" % (type(exc).__name__, exc))


def main():
    p = Instance()
    try:
        guarded(test_basics, p)
        p.ctl("POST", "/reset", {})
        for group in (test_signup_signin, test_refresh, test_logout, test_confirmation, test_recovery, test_grants, test_faults_log):
            guarded(group, p)
    finally:
        code = p.stop()
    check("provider exits 0 on SIGTERM", code == 0, code)
    for group in (test_running_clock, test_startup_refusals, test_mirror):
        guarded(group)
    total = results["pass"] + results["fail"]
    print("\nfake-auth selftest: %d checks, %d passed, %d failed, %d skipped" % (total, results["pass"], results["fail"], results["skip"]))
    return 0 if results["fail"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

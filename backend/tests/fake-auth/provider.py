#!/usr/bin/env python3
"""TEST ONLY: fake Supabase Auth (GoTrue) provider, version 2.

Standard library only. Binds 127.0.0.1 only, makes no outbound network calls,
keeps state in memory and accepts only synthetic email addresses
(example.test, *.example.test, *.invalid). See README.md in this directory for
the endpoint list, the control API and the deliberate differences from GoTrue.
"""
import argparse
import base64
import datetime
import hashlib
import hmac
import http.server
import json
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from urllib.parse import parse_qs, urlparse

# Ports this tool must never use (the application, the database and the other
# local test harnesses use them).
FORBIDDEN_PORTS = {8080, 5432, 5193, 18080, 18081, 18082} | set(range(55439, 55445))
DEFAULT_PORT = 18083
BIND_HOST = "127.0.0.1"
MAX_BODY = 1 << 20
LOG_LIMIT = 5000
SEED_PASSWORD = "Synthetic-test-only-42!"  # same synthetic password as the old QA provider
FAR_FUTURE = 32503680000  # 3000-01-01
PERSONAS = {  # same synthetic accounts as backend/tests/instructor-qa
    "supervisor@example.invalid": "02",
    "instructor-a@example.invalid": "07",
    "instructor-b@example.invalid": "08",
    "unlinked@example.invalid": "09",
}

DEFAULT_CONFIG = {
    "signup_mode": "immediate",  # immediate | confirm
    "access_ttl": 3600,  # access token lifetime, seconds
    "reuse_interval": 10,  # refresh token reuse grace, seconds (GoTrue default 10)
    "recovery_ttl": 3600,  # recovery link lifetime (GoTrue mailer_otp_exp default)
    "confirm_ttl": 3600,  # signup confirmation link lifetime
    "session_timebox": 0,  # absolute session limit, seconds, 0 = off (GoTrue "timebox")
    "session_inactivity": 0,  # inactivity limit between refreshes, 0 = off
    "min_password_length": 6,
    "duplicate_signup": "error",  # error (frozen golden) | obfuscate (GoTrue with confirmation on)
    "email_min_interval": 0,  # seconds between emails to one account, 0 = off (GoTrue: 60)
    "revoke_sessions_on_password_update": False,  # GoTrue does not do this by itself
}
CONFIG_TYPES = {
    "signup_mode": ("immediate", "confirm"),
    "duplicate_signup": ("error", "obfuscate"),
    "revoke_sessions_on_password_update": bool,
}


class ApiError(Exception):
    """An error answered in GoTrue's shape (or a custom body)."""

    def __init__(self, status, error_code, msg, oauth=None, body=None):
        super().__init__(msg)
        self.status, self.error_code, self.msg, self.oauth, self.body = status, error_code, msg, oauth, body

    def payload(self):
        if self.body is not None:
            return self.body
        out = {"code": self.status, "error_code": self.error_code, "msg": self.msg}
        if self.oauth:  # token endpoint: also carry the OAuth shape the frozen goldens record
            out["error"] = self.oauth
            out["error_description"] = self.msg
        return out


# ---------------------------------------------------------------- helpers
def b64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def b64url_decode(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def iso(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def parse_time(value):
    if isinstance(value, (int, float)):
        return float(value)
    return datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()


def check_email(value):
    """Normalise an address and refuse anything that is not clearly synthetic."""
    email = str(value or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9._+\-]{1,64}@[a-z0-9.\-]{1,190}", email):
        raise ApiError(422, "validation_failed", "Unable to validate email address: invalid format")
    domain = email.rsplit("@", 1)[1]
    if not (domain == "example.test" or domain.endswith(".example.test") or domain.endswith(".invalid")):
        raise ApiError(422, "validation_failed", "fake-auth accepts only example.test or .invalid email addresses")
    return email


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(8)
    return salt.hex() + ":" + hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 2000).hex()


def verify_password(password, stored):
    if not stored or not isinstance(password, str):
        return False
    salt, _, digest = stored.partition(":")
    return hmac.compare_digest(hash_password(password, bytes.fromhex(salt)), stored)


def parse_ban(value):
    if value in (None, "none", ""):
        return None
    m = re.fullmatch(r"(\d+)(s|m|h)", str(value))
    if not m:
        raise ApiError(400, "validation_failed", "ban_duration must be 'none' or like 24h")
    return int(m.group(1)) * {"s": 1, "m": 60, "h": 3600}[m.group(2)]


def check_state_dir(path):
    real = os.path.realpath(path)
    roots = {os.path.realpath("/tmp"), os.path.realpath(tempfile.gettempdir())}
    if not any(real.startswith(root + os.sep) for root in roots):
        raise SystemExit("fake-auth: --state-dir must be under /tmp or the system temp dir, got a path outside")
    return real


class Clock:
    """Virtual clock: runs with real time unless frozen; set/advance move it."""

    def __init__(self, start=None, frozen=False):
        self.frozen = frozen
        self._set(start if start is not None else time.time())

    def _set(self, t):
        self._virt0, self._real0, self._frozen_at = t, time.time(), t

    def now(self):
        return self._frozen_at if self.frozen else self._virt0 + (time.time() - self._real0)

    def set(self, t):
        self._set(t)

    def advance(self, seconds):
        self._set(self.now() + seconds)

    def freeze(self, flag):
        t = self.now()
        self.frozen = flag
        self._set(t)


class Mirror:
    """Optional upsert of accounts into an auth.users stub table, through psql."""

    def __init__(self, host, port, user, db):
        if not (host.startswith("/") or host in ("127.0.0.1", "localhost")):
            raise SystemExit("fake-auth: --mirror-host must be a socket directory or loopback")
        self.args = ["psql", "-X", "-q", "-At", "-h", host, "-p", str(port), "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1"]

    def run(self, sql):
        try:
            res = subprocess.run(self.args + ["-f", "-"], input=sql, text=True, capture_output=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError("psql unavailable: %s" % type(exc).__name__)
        if res.returncode:
            raise RuntimeError(res.stderr.strip().splitlines()[-1] if res.stderr.strip() else "psql failed")
        return res.stdout.strip()

    def check(self):
        try:
            if self.run("select to_regclass('auth.users') is not null;") != "t":
                raise RuntimeError("table auth.users does not exist")
            cols = self.run(
                "select count(*) from information_schema.columns where table_schema='auth' and table_name='users' "
                "and column_name in ('id','email','email_confirmed_at','raw_user_meta_data','banned_until','created_at');"
            )
            if cols != "6":
                raise RuntimeError("auth.users lacks the required columns (id, email, email_confirmed_at, raw_user_meta_data, banned_until, created_at)")
        except RuntimeError as exc:
            raise SystemExit(
                "fake-auth: mirror requested but not usable: %s. The auth.users stub is created by the schema task; "
                "create it first or start without --mirror-host." % exc
            )

    def upsert(self, user):
        def lit(text):
            return "'" + str(text).replace("'", "''") + "'"

        def ts(t):
            return "null" if t is None else lit(iso(t)) + "::timestamptz"

        sql = (
            "insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data,banned_until,created_at) values (%s::uuid,%s,%s,%s::jsonb,%s,%s) "
            "on conflict (id) do update set email=excluded.email,email_confirmed_at=excluded.email_confirmed_at,"
            "raw_user_meta_data=excluded.raw_user_meta_data,banned_until=excluded.banned_until;"
        ) % (lit(user["id"]), lit(user["email"]), ts(user["email_confirmed_at"]), lit(json.dumps(user["user_metadata"])), ts(user["banned_until"]), ts(user["created_at"]))
        self.run(sql)


class Provider:
    """All provider state and behaviour; one lock serialises every request."""

    def __init__(self, anon_key, service_key, control_token, config, clock, mirror=None, state_dir=None, issuer="http://127.0.0.1/auth/v1"):
        self.anon_key, self.service_key, self.control_token = anon_key, service_key, control_token
        self.cfg = dict(config)
        self.clock, self.mirror, self.state_dir, self.issuer = clock, mirror, state_dir, issuer
        self.jwt_secret = secrets.token_bytes(32)  # per run
        self.lock = threading.RLock()
        self.bind_info = BIND_HOST
        self.reset(keep_accounts=False)

    # ---------------------------------------------------------- state
    def reset(self, keep_accounts=False):
        if not keep_accounts:
            self.users = {}
        self.sessions, self.rts, self.otps, self.outbox = {}, {}, {}, []
        self.last_email, self.grants, self.faults, self.log = {}, {}, [], []
        self.seq = 0

    def save(self):
        if not self.state_dir:
            return
        path = os.path.join(self.state_dir, "accounts.json")
        tmp = path + ".tmp"
        with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as handle:
            json.dump(list(self.users.values()), handle)
        os.replace(tmp, path)

    def load(self):
        path = os.path.join(self.state_dir, "accounts.json") if self.state_dir else None
        if path and os.path.exists(path):
            for user in json.load(open(path)):
                check_email(user["email"])
                self.users[user["id"]] = user

    def sync(self, user):
        """Persist a changed account to the optional mirror and state dir."""
        if self.mirror:
            try:
                self.mirror.upsert(user)
            except RuntimeError as exc:
                sys.stderr.write("fake-auth: mirror write failed: %s\n" % exc)
                raise ApiError(500, "mirror_failed", "fake-auth mirror write failed: %s" % exc)
        self.save()

    # ---------------------------------------------------------- accounts
    def by_email(self, email):
        for user in self.users.values():
            if user["email"] == email:
                return user
        return None

    def find(self, ref):
        return self.users.get(ref) or self.by_email(str(ref).strip().lower())

    def create_user(self, email, password, confirmed, meta=None, app_meta=None, uid=None, banned_for=None):
        now = self.clock.now()
        user = {
            "id": uid or str(uuid.uuid4()),
            "email": check_email(email),
            "password": hash_password(password) if password else None,
            "created_at": now,
            "updated_at": now,
            "email_confirmed_at": now if confirmed else None,
            "banned_until": now + banned_for if banned_for else None,
            "user_metadata": meta if isinstance(meta, dict) else {},  # stored, never trusted for roles
            "app_metadata": app_meta if isinstance(app_meta, dict) else {"provider": "email", "providers": ["email"]},
            "last_sign_in_at": None,
        }
        if user["id"] in self.users:
            raise ApiError(422, "user_already_exists", "User already registered")
        self.users[user["id"]] = user
        self.sync(user)
        return user

    def is_banned(self, user):
        return bool(user["banned_until"] and user["banned_until"] > self.clock.now())

    def user_json(self, user):
        out = {
            "id": user["id"],
            "aud": "authenticated",
            "role": "authenticated",  # never derived from user_metadata
            "email": user["email"],
            "email_confirmed_at": iso(user["email_confirmed_at"]) if user["email_confirmed_at"] else None,
            "phone": "",
            "confirmed_at": iso(user["email_confirmed_at"]) if user["email_confirmed_at"] else None,
            "last_sign_in_at": iso(user["last_sign_in_at"]) if user["last_sign_in_at"] else None,
            "app_metadata": user["app_metadata"],
            "user_metadata": user["user_metadata"],
            "identities": [{"id": user["id"], "user_id": user["id"], "provider": "email", "identity_data": {"email": user["email"], "sub": user["id"], "email_verified": bool(user["email_confirmed_at"])}}],
            "created_at": iso(user["created_at"]),
            "updated_at": iso(user["updated_at"]),
            "is_anonymous": False,
        }
        if user["banned_until"]:
            out["banned_until"] = iso(user["banned_until"])
        return out

    # ---------------------------------------------------------- tokens and sessions
    def jwt(self, claims):
        head = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
        body = b64url(json.dumps(claims, separators=(",", ":")).encode())
        sig = hmac.new(self.jwt_secret, (head + "." + body).encode(), hashlib.sha256).digest()
        return head + "." + body + "." + b64url(sig)

    def jwt_claims(self, token):
        """Signature-checked claims, or None. Expiry is checked by the caller."""
        parts = token.split(".")
        if len(parts) != 3:
            return None
        sig = hmac.new(self.jwt_secret, (parts[0] + "." + parts[1]).encode(), hashlib.sha256).digest()
        try:
            if not hmac.compare_digest(b64url(sig), parts[2]):
                return None
            claims = json.loads(b64url_decode(parts[1]))
        except (ValueError, TypeError):
            return None
        return claims if isinstance(claims, dict) else None

    def access_token(self, user, sess, now):
        return self.jwt({
            "iss": self.issuer, "aud": "authenticated", "iat": int(now), "exp": int(now) + int(self.cfg["access_ttl"]),
            "sub": user["id"], "email": user["email"], "phone": "",
            "app_metadata": user["app_metadata"], "user_metadata": user["user_metadata"],
            "role": "authenticated", "aal": "aal1",
            "amr": [{"method": sess["method"], "timestamp": int(sess["auth_time"])}],
            "session_id": sess["id"], "is_anonymous": False,
            "auth_time": int(sess["auth_time"]),  # extension: GoTrue carries this only as amr[].timestamp
        })

    def new_rt(self, sess, parent, now):
        token = secrets.token_urlsafe(9)[:12]
        self.rts[token] = {"token": token, "session_id": sess["id"], "parent": parent, "child": None, "revoked": False, "revoked_at": None}
        sess["current_rt"] = token
        return token

    def session_response(self, user, sess, refresh_token, now):
        ttl = int(self.cfg["access_ttl"])
        return {
            "access_token": self.access_token(user, sess, now), "token_type": "bearer", "expires_in": ttl,
            "expires_at": int(now) + ttl, "refresh_token": refresh_token, "user": self.user_json(user),
        }

    def start_session(self, user, method):
        now = self.clock.now()
        user["last_sign_in_at"] = now
        sess = {"id": str(uuid.uuid4()), "user_id": user["id"], "created_at": now, "refreshed_at": now, "auth_time": now, "method": method, "revoked": False}
        self.sessions[sess["id"]] = sess
        return self.session_response(user, sess, self.new_rt(sess, None, now), now)

    def drop_session(self, sid):
        self.sessions.pop(sid, None)
        for token in [t for t, rt in self.rts.items() if rt["session_id"] == sid]:
            del self.rts[token]

    def revoke_family(self, sess):
        now = self.clock.now()
        sess["revoked"] = True
        for rt in self.rts.values():
            if rt["session_id"] == sess["id"] and not rt["revoked"]:
                rt["revoked"], rt["revoked_at"] = True, now

    def session_problem(self, sess, now):
        if sess is None or sess["revoked"]:
            return ("session_not_found", "Session from session_id claim in JWT does not exist")
        box, idle = self.cfg["session_timebox"], self.cfg["session_inactivity"]
        if (box and now >= sess["created_at"] + box) or (idle and now >= sess["refreshed_at"] + idle):
            return ("session_expired", "Session expired")
        return None

    def authenticate(self, bearer):
        """Validate a user access token; return (user, session, claims)."""
        if not bearer:
            raise ApiError(401, "no_authorization", "This endpoint requires a Bearer token")
        if bearer in (self.anon_key, self.service_key):
            raise ApiError(403, "bad_jwt", "invalid claim: missing sub claim")
        claims = self.jwt_claims(bearer)
        if claims is None:
            raise ApiError(401, "bad_jwt", "invalid JWT: unable to parse or verify signature, token is malformed")
        now = self.clock.now()
        if not isinstance(claims.get("exp"), (int, float)) or claims["exp"] <= now:
            raise ApiError(401, "bad_jwt", "invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired")
        sess = self.sessions.get(claims.get("session_id"))
        problem = self.session_problem(sess, now)
        if problem:
            raise ApiError(403, problem[0], problem[1])
        user = self.users.get(claims.get("sub"))
        if user is None or sess["user_id"] != user["id"]:
            raise ApiError(403, "user_not_found", "User from sub claim in JWT does not exist")
        if self.is_banned(user):
            raise ApiError(403, "user_banned", "User is banned")
        return user, sess, claims

    def bearer_class(self, bearer):
        if not bearer:
            return "none"
        if bearer == self.anon_key:
            return "anon"
        if bearer == self.service_key:
            return "service"
        return "user" if self.jwt_claims(bearer) is not None else "invalid"

    def apikey_class(self, key):
        if not key:
            return "none"
        if hmac.compare_digest(key.encode(), self.anon_key.encode()):
            return "anon"
        if hmac.compare_digest(key.encode(), self.service_key.encode()):
            return "service"
        return "invalid"

    # ---------------------------------------------------------- mail stand-in
    def send_mail(self, user, kind, ttl, redirect_to=None):
        now = self.clock.now()
        gap = self.cfg["email_min_interval"]
        last = self.last_email.get(user["id"])
        if gap and last is not None and now - last < gap:
            raise ApiError(429, "over_email_send_rate_limit", "For security purposes, you can only request this after %d seconds." % int(gap - (now - last) + 0.999))
        self.last_email[user["id"]] = now
        for key in [k for k, o in self.otps.items() if o["user_id"] == user["id"] and o["kind"] == kind]:
            del self.otps[key]  # a newer link supersedes the older one, as in GoTrue
        token = secrets.token_hex(28)
        self.otps[token] = {"user_id": user["id"], "kind": kind, "expires_at": now + ttl}
        self.outbox.append({"id": len(self.outbox) + 1, "to": user["email"], "kind": kind, "token_hash": token, "redirect_to": redirect_to, "created_at": iso(now), "expires_at": iso(now + ttl)})

    def spend_otp(self, token_hash, kind):
        otp = self.otps.get(token_hash) if isinstance(token_hash, str) else None
        if not otp or otp["kind"] != kind or otp["expires_at"] <= self.clock.now():
            raise ApiError(403, "otp_expired", "Email link is invalid or has expired")
        del self.otps[token_hash]  # single use
        user = self.users.get(otp["user_id"])
        if user is None:
            raise ApiError(403, "otp_expired", "Email link is invalid or has expired")
        if self.is_banned(user):
            raise ApiError(403, "user_banned", "User is banned")
        return user

    # ---------------------------------------------------------- GoTrue handlers
    def h_health(self, req):
        return 200, {"version": "fake-auth-2", "name": "GoTrue", "description": "fake-auth test provider"}

    def h_settings(self, req):
        return 200, {"external": {"email": True}, "disable_signup": False, "mailer_autoconfirm": self.cfg["signup_mode"] == "immediate"}

    def h_signup(self, req):
        body = req.body
        email = check_email(body.get("email")) if body.get("email") else None
        if not email:
            raise ApiError(422, "validation_failed", "To sign up, provide your email address")
        password = body.get("password")
        if not isinstance(password, str) or not password:
            raise ApiError(422, "validation_failed", "Signup requires a valid password")
        self.check_password(password)
        existing = self.by_email(email)
        if existing:
            if self.cfg["duplicate_signup"] == "obfuscate":  # GoTrue with confirmation: looks like a new account
                fake = dict(existing, id=str(uuid.uuid4()), email_confirmed_at=None, created_at=self.clock.now())
                return 200, self.user_json(fake)
            raise ApiError(422, "user_already_exists", "User already registered")
        immediate = self.cfg["signup_mode"] == "immediate"
        user = self.create_user(email, password, immediate, meta=body.get("data"))
        if immediate:
            return 200, self.start_session(user, "password")
        self.send_mail(user, "signup", self.cfg["confirm_ttl"], req.query.get("redirect_to"))
        return 200, self.user_json(user)  # GoTrue answers with the bare user when no session exists

    def check_password(self, password):
        if len(password) < self.cfg["min_password_length"]:
            raise ApiError(422, "weak_password", "Password should be at least %d characters." % self.cfg["min_password_length"], body={
                "code": 422, "error_code": "weak_password", "msg": "Password should be at least %d characters." % self.cfg["min_password_length"],
                "weak_password": {"reasons": ["length"]}})

    def h_token(self, req):
        grant = req.query.get("grant_type")
        if grant == "password":
            return self.grant_password(req.body)
        if grant == "refresh_token":
            return self.grant_refresh(req.body)
        raise ApiError(400, "validation_failed", "unsupported grant_type", oauth="unsupported_grant_type")

    def grant_password(self, body):
        email, password = body.get("email"), body.get("password")
        invalid = ApiError(400, "invalid_credentials", "Invalid login credentials", oauth="invalid_grant")
        if not email or not isinstance(email, str) or not isinstance(password, str):
            raise invalid
        user = self.by_email(check_email(email))
        if not user or not verify_password(password, user["password"]):
            raise invalid
        if not user["email_confirmed_at"]:
            raise ApiError(400, "email_not_confirmed", "Email not confirmed", oauth="invalid_grant")
        if self.is_banned(user):
            raise ApiError(403, "user_banned", "User is banned", oauth="invalid_grant")
        return 200, self.start_session(user, "password")

    def grant_refresh(self, body):
        token = body.get("refresh_token")
        rt = self.rts.get(token) if isinstance(token, str) else None
        if not isinstance(token, str) or not token:
            raise ApiError(400, "validation_failed", "refresh_token required", oauth="invalid_request")
        if rt is None:
            raise ApiError(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found", oauth="invalid_grant")
        sess = self.sessions.get(rt["session_id"])
        now = self.clock.now()
        user = self.users.get(sess["user_id"]) if sess else None
        if rt["revoked"]:
            child = self.rts.get(rt["child"]) if rt["child"] else None
            inside = rt["revoked_at"] is not None and now - rt["revoked_at"] < self.cfg["reuse_interval"]
            if sess and not sess["revoked"] and user and child and not child["revoked"] and child["token"] == sess["current_rt"] and inside:
                # Grace window: a parallel refresh with the just-rotated token gets a fresh
                # access token and the same new refresh token (GoTrue reuse interval).
                return 200, self.session_response(user, sess, child["token"], now)
            if sess:
                self.revoke_family(sess)  # reuse detection
            raise ApiError(400, "refresh_token_already_used", "Invalid Refresh Token: Already Used", oauth="invalid_grant")
        problem = self.session_problem(sess, now)
        if problem:
            if sess:
                self.drop_session(sess["id"])
            raise ApiError(400, "session_expired", "Invalid Refresh Token: Session Expired", oauth="invalid_grant")
        if user is None:
            raise ApiError(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found", oauth="invalid_grant")
        if self.is_banned(user):
            raise ApiError(403, "user_banned", "User is banned", oauth="invalid_grant")
        rt["revoked"], rt["revoked_at"] = True, now
        new = self.new_rt(sess, token, now)
        rt["child"] = new
        sess["refreshed_at"] = now
        return 200, self.session_response(user, sess, new, now)

    def h_get_user(self, req):
        user, _, _ = self.authenticate(req.bearer)
        return 200, self.user_json(user)

    def h_put_user(self, req):
        user, sess, _ = self.authenticate(req.bearer)
        body = req.body
        if "email" in body and body["email"] not in (None, user["email"]):
            raise ApiError(422, "validation_failed", "fake-auth does not emulate email change")
        if "password" in body:
            password = body["password"]
            if not isinstance(password, str) or not password:
                raise ApiError(422, "validation_failed", "password must be a non-empty string")
            self.check_password(password)
            if verify_password(password, user["password"]):
                raise ApiError(422, "same_password", "New password should be different from the old password.")
            user["password"] = hash_password(password)
            if self.cfg["revoke_sessions_on_password_update"]:
                for sid in [s for s, v in self.sessions.items() if v["user_id"] == user["id"] and s != sess["id"]]:
                    self.drop_session(sid)
        if isinstance(body.get("data"), dict):
            user["user_metadata"].update(body["data"])
        user["updated_at"] = self.clock.now()
        self.sync(user)
        return 200, self.user_json(user)

    def h_logout(self, req):
        user, sess, _ = self.authenticate(req.bearer)
        scope = req.query.get("scope", "global")
        if scope not in ("global", "local", "others"):
            raise ApiError(400, "validation_failed", "Logout scope must be one of 'global', 'local', 'others'")
        for sid in [s for s, v in self.sessions.items() if v["user_id"] == user["id"]]:
            if scope == "global" or (scope == "local" and sid == sess["id"]) or (scope == "others" and sid != sess["id"]):
                self.drop_session(sid)
        return 204, None

    def h_recover(self, req):
        email = check_email(req.body.get("email"))
        user = self.by_email(email)
        if user and not self.is_banned(user):
            self.send_mail(user, "recovery", self.cfg["recovery_ttl"], req.query.get("redirect_to"))
        return 200, {}  # identical for known and unknown addresses

    def h_verify(self, req):
        kind = req.body.get("type")
        if kind not in ("recovery", "signup") or not req.body.get("token_hash"):
            raise ApiError(400, "validation_failed", "fake-auth verify supports type recovery|signup with token_hash")
        user = self.spend_otp(req.body["token_hash"], kind)
        if not user["email_confirmed_at"]:
            user["email_confirmed_at"] = self.clock.now()  # GoTrue confirms the address on both link types
            self.sync(user)
        return 200, self.start_session(user, "otp")

    # ---------------------------------------------------------- admin (service key)
    def require_service(self, req):
        if req.apikey != "service" or req.bearer_class_ not in ("none", "service"):
            raise ApiError(403, "not_admin", "User not allowed")

    def h_admin_list(self, req):
        self.require_service(req)
        users = sorted(self.users.values(), key=lambda u: u["created_at"])
        per = max(1, min(int(req.query.get("per_page", 50) or 50), 1000))
        page = max(1, int(req.query.get("page", 1) or 1))
        return 200, {"users": [self.user_json(u) for u in users[(page - 1) * per:page * per]], "aud": "authenticated"}

    def h_admin_get(self, req):
        self.require_service(req)
        user = self.users.get(req.groups[0])
        if not user:
            raise ApiError(404, "user_not_found", "User not found")
        return 200, self.user_json(user)

    def h_admin_create(self, req):
        self.require_service(req)
        body = req.body
        password = body.get("password")
        if password:
            self.check_password(password)
        ban = parse_ban(body.get("ban_duration"))
        user = self.create_user(body.get("email"), password, bool(body.get("email_confirm")), body.get("user_metadata"), body.get("app_metadata") or None, banned_for=ban)
        return 200, self.user_json(user)

    def h_admin_update(self, req):
        self.require_service(req)
        user = self.users.get(req.groups[0])
        if not user:
            raise ApiError(404, "user_not_found", "User not found")
        self.patch_user(user, req.body.get("password"), req.body.get("email_confirm"), req.body.get("ban_duration", "keep"), req.body.get("user_metadata"))
        return 200, self.user_json(user)

    def patch_user(self, user, password=None, confirm=None, ban="keep", meta=None):
        now = self.clock.now()
        if password:
            self.check_password(password)
            user["password"] = hash_password(password)
        if confirm is True and not user["email_confirmed_at"]:
            user["email_confirmed_at"] = now
        if confirm is False:
            user["email_confirmed_at"] = None
        if ban != "keep":
            seconds = parse_ban(ban)
            user["banned_until"] = now + seconds if seconds else None
        if isinstance(meta, dict):
            user["user_metadata"].update(meta)
        user["updated_at"] = now
        self.sync(user)

    # ---------------------------------------------------------- minimal PostgREST (synthetic)
    # Only the one-use recovery grant ledger the backend's password reset needs
    # (backend/supabase_recovery.sql). Not a PostgREST replacement.
    def rest_user(self, req):
        try:
            return self.authenticate(req.bearer)[0]
        except ApiError as exc:
            message = "JWT expired" if "expired" in exc.msg else "JWSError JWSInvalidSignature"
            raise ApiError(401, "PGRST301", message, body={"code": "PGRST301", "details": None, "hint": None, "message": message})

    def h_rpc_register(self, req):
        user = self.rest_user(req)
        gid, expires = req.body.get("p_id"), req.body.get("p_expires")
        try:
            life = parse_time(expires) - time.time()  # the Go server stamps wall time; keep only the lifetime
        except (ValueError, TypeError):
            life = 0
        if not isinstance(gid, str) or len(gid) != 64 or life <= 0 or life > 15 * 60 + 5:
            raise ApiError(403, "42501", "insufficient_privilege", body={"code": "42501", "details": None, "hint": None, "message": "insufficient_privilege"})
        now = self.clock.now()
        for key in [k for k, g in self.grants.items() if g["expires_at"] < now]:
            del self.grants[key]
        if gid in self.grants:
            raise ApiError(409, "23505", "duplicate", body={"code": "23505", "details": None, "hint": None, "message": "duplicate key value violates unique constraint"})
        self.grants[gid] = {"user_id": user["id"], "expires_at": now + life, "state": "pending"}
        return 204, None

    def own_grant(self, req, gid, state):
        user = self.rest_user(req)
        grant = self.grants.get(gid)
        ok = grant and grant["user_id"] == user["id"] and grant["expires_at"] > self.clock.now() and (state is None or grant["state"] == state)
        return grant if ok else None

    def h_rpc_claim(self, req):
        grant = self.own_grant(req, req.body.get("p_id"), "pending")
        if grant:
            grant["state"] = "claimed"
        return 200, bool(grant)

    def h_rpc_finish(self, req):
        grant = self.own_grant(req, req.body.get("p_id"), "claimed")
        if grant:
            grant["state"] = "used" if req.body.get("p_success") else "pending"
        return 204, None

    def h_grants(self, req):
        gid = req.query.get("id", "")[3:] if req.query.get("id", "").startswith("eq.") else None
        want = req.query.get("state", "")[3:] if req.query.get("state", "").startswith("eq.") else None
        grant = self.own_grant(req, gid, want) if gid else None
        return 200, [{"id": gid}] if grant else []

    # ---------------------------------------------------------- control API
    def control(self, req):
        sub, m = req.path[len("/__control"):], req.method
        body = req.body
        if sub == "/state" and m == "GET":
            return 200, {
                "now": iso(self.clock.now()), "now_epoch": self.clock.now(), "frozen": self.clock.frozen, "bind": self.bind_info,
                "config": self.cfg, "accounts": len(self.users), "sessions": len(self.sessions), "outbox": len(self.outbox),
                "pending_faults": [dict(f) for f in self.faults], "mirror": bool(self.mirror),
            }
        if sub == "/clock" and m == "POST":
            if "set" in body:
                self.clock.set(parse_time(body["set"]))
            if "advance_seconds" in body:
                self.clock.advance(float(body["advance_seconds"]))
            if "frozen" in body:
                self.clock.freeze(bool(body["frozen"]))
            return 200, {"now": iso(self.clock.now()), "now_epoch": self.clock.now(), "frozen": self.clock.frozen}
        if sub == "/config" and m == "POST":
            for key, value in body.items():
                if key not in DEFAULT_CONFIG:
                    raise ApiError(400, "validation_failed", "unknown config key %s" % key)
                allowed = CONFIG_TYPES.get(key)
                if isinstance(allowed, tuple) and value not in allowed:
                    raise ApiError(400, "validation_failed", "%s must be one of %s" % (key, allowed))
                if allowed is bool and not isinstance(value, bool):
                    raise ApiError(400, "validation_failed", "%s must be a boolean" % key)
                if allowed is None and (isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0):
                    raise ApiError(400, "validation_failed", "%s must be a non-negative number" % key)
                self.cfg[key] = value
            return 200, self.cfg
        if sub == "/outbox":
            if m == "GET":
                to = req.query.get("to")
                return 200, [e for e in self.outbox if not to or e["to"] == to.lower()]
            if m == "DELETE":
                self.outbox.clear()
                return 204, None
        if sub == "/log":
            if m == "GET":
                return 200, self.log
            if m == "DELETE":
                self.log.clear()
                return 204, None
        if sub == "/fail":
            if m == "POST":
                fault = {"count": int(body.get("count", 1)), "status": int(body.get("status", 503)), "drop": bool(body.get("drop", False)),
                         "path_prefix": str(body.get("path_prefix", "")), "method": str(body.get("method", "")).upper(), "body": body.get("body")}
                if fault["count"] < 1 or not 100 <= fault["status"] <= 599:
                    raise ApiError(400, "validation_failed", "count must be >= 1 and status 100-599")
                self.faults.append(fault)
                return 200, {"pending": len(self.faults)}
            if m == "DELETE":
                self.faults.clear()
                return 204, None
        if sub == "/reset" and m == "POST":
            self.reset(keep_accounts=bool(body.get("keep_accounts")))
            self.cfg.update(DEFAULT_CONFIG if not body.get("keep_config") else {})
            return 204, None
        if sub == "/sessions" and m == "GET":
            return 200, [{"id": s["id"], "user_id": s["user_id"], "created_at": iso(s["created_at"]), "refreshed_at": iso(s["refreshed_at"]), "revoked": s["revoked"]} for s in self.sessions.values()]
        if sub == "/accounts":
            if m == "GET":
                return 200, [self.user_json(u) for u in self.users.values()]
            if m == "POST":
                user = self.create_user(body.get("email"), body.get("password"), bool(body.get("confirmed", True)), body.get("user_metadata"), body.get("app_metadata") or None, uid=body.get("id"), banned_for=parse_ban(body.get("ban_duration")))
                return 200, self.user_json(user)
        match = re.fullmatch(r"/accounts/([^/]+)/(confirm|disable|enable)", sub)
        if match and m == "POST":
            user = self.find(match.group(1))
            if not user:
                raise ApiError(404, "user_not_found", "no such account")
            if match.group(2) == "confirm":
                self.patch_user(user, confirm=True)
            elif match.group(2) == "disable":
                user["banned_until"] = FAR_FUTURE  # soft-disable: accounts are never deleted
                self.patch_user(user)
            else:
                self.patch_user(user, ban="none")
            return 200, self.user_json(user)
        raise ApiError(404, "not_found", "fake-auth: control endpoint not found")


ROUTES = [
    ("GET", r"/auth/v1/health", "h_health", "open"),
    ("GET", r"/auth/v1/settings", "h_settings", "key"),
    ("POST", r"/auth/v1/signup", "h_signup", "key"),
    ("POST", r"/auth/v1/token", "h_token", "key"),
    ("GET", r"/auth/v1/user", "h_get_user", "key"),
    ("PUT", r"/auth/v1/user", "h_put_user", "key"),
    ("POST", r"/auth/v1/logout", "h_logout", "key"),
    ("POST", r"/auth/v1/recover", "h_recover", "key"),
    ("POST", r"/auth/v1/verify", "h_verify", "key"),
    ("GET", r"/auth/v1/admin/users", "h_admin_list", "key"),
    ("POST", r"/auth/v1/admin/users", "h_admin_create", "key"),
    ("GET", r"/auth/v1/admin/users/([0-9a-f-]{36})", "h_admin_get", "key"),
    ("PUT", r"/auth/v1/admin/users/([0-9a-f-]{36})", "h_admin_update", "key"),
    ("POST", r"/rest/v1/rpc/register_recovery_grant", "h_rpc_register", "key"),
    ("POST", r"/rest/v1/rpc/claim_recovery_grant", "h_rpc_claim", "key"),
    ("POST", r"/rest/v1/rpc/finish_recovery_grant", "h_rpc_finish", "key"),
    ("GET", r"/rest/v1/password_recovery_grants", "h_grants", "key"),
]


class Request:
    def __init__(self, method, path, query, headers, body):
        self.method, self.path, self.query, self.headers, self.body = method, path, query, headers, body
        self.groups, self.apikey, self.bearer, self.bearer_class_ = (), "none", "", "none"


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    provider = None  # set by main()

    def log_message(self, *args):
        pass

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = lambda self: self.serve()

    def reply(self, status, payload):
        data = b"" if status == 204 or payload is None else json.dumps(payload).encode()
        self.send_response(status)
        if data:
            self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def drop(self):
        self.close_connection = True
        try:
            self.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def serve(self):
        p = self.provider
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            self.close_connection = True
            return self.reply(413, {"code": 413, "error_code": "request_too_large", "msg": "body too large"})
        raw = self.rfile.read(length) if length else b""
        url = urlparse(self.path)
        path = url.path.rstrip("/") or "/"
        query = {k: v[0] for k, v in parse_qs(url.query, keep_blank_values=True).items()}
        req = Request(self.command, path, query, self.headers, {})
        with p.lock:
            if path.startswith("/__control"):
                return self.serve_control(p, req, raw)
            entry = {"seq": p.seq + 1, "t": iso(p.clock.now()), "method": self.command, "path": path,
                     "query_keys": sorted(query), "apikey": "none", "bearer": "none", "status": None, "fault": False}
            for key in ("grant_type", "scope", "type"):  # plain enumerations, never secrets
                if key in query:
                    entry.setdefault("query", {})[key] = query[key]
            p.seq += 1
            p.log.append(entry)
            del p.log[:-LOG_LIMIT]
            authz = self.headers.get("Authorization", "")
            req.bearer = authz[7:].strip() if authz.lower().startswith("bearer ") else ""
            req.apikey = p.apikey_class(self.headers.get("apikey"))
            req.bearer_class_ = p.bearer_class(req.bearer)
            entry["apikey"], entry["bearer"] = req.apikey, req.bearer_class_
            for fault in p.faults:
                if fault["count"] > 0 and path.startswith(fault["path_prefix"]) and (not fault["method"] or fault["method"] == self.command):
                    fault["count"] -= 1
                    p.faults[:] = [f for f in p.faults if f["count"] > 0]
                    entry["fault"], entry["status"] = True, "dropped" if fault["drop"] else fault["status"]
                    if fault["drop"]:
                        return self.drop()
                    body = fault["body"] if fault["body"] is not None else {"code": fault["status"], "error_code": "unexpected_failure", "msg": "fake-auth injected failure"}
                    return self.reply(fault["status"], body)
            try:
                status, payload = self.dispatch(p, req, raw)
            except ApiError as exc:
                status, payload = exc.status, exc.payload()
            except Exception as exc:  # a bug in the fake must not look like a provider answer
                sys.stderr.write("fake-auth: internal error %s\n" % type(exc).__name__)
                status, payload = 500, {"code": 500, "error_code": "unexpected_failure", "msg": "fake-auth internal error"}
            entry["status"] = status
            self.reply(status, payload)

    def dispatch(self, p, req, raw):
        route, other_method = None, False
        for method, pattern, name, access in ROUTES:
            m = re.fullmatch(pattern, req.path)
            if m and method == req.method:
                route, req.groups = (name, access), m.groups()
                break
            other_method = other_method or bool(m)
        if route is None:
            raise ApiError(404, "not_found", "fake-auth: endpoint not emulated")
        if route[1] == "key" and req.apikey in ("none", "invalid"):
            if req.apikey == "none":
                raise ApiError(401, "no_api_key", "No API key found in request", body={"message": "No API key found in request", "hint": "No `apikey` request-header or url param was found."})
            raise ApiError(401, "invalid_api_key", "Invalid authentication credentials", body={"message": "Invalid authentication credentials"})
        if req.method in ("POST", "PUT", "PATCH"):
            try:
                req.body = json.loads(raw) if raw.strip() else {}
            except ValueError:
                raise ApiError(400, "bad_json", "Could not parse request body as JSON")
            if not isinstance(req.body, dict):
                raise ApiError(400, "bad_json", "Request body must be a JSON object")
        return getattr(p, route[0])(req)

    def serve_control(self, p, req, raw):
        token = self.headers.get("X-Control-Token", "")
        if not p.control_token:
            return self.reply(404, {"code": 404, "error_code": "not_found", "msg": "fake-auth: endpoint not emulated"})
        if not hmac.compare_digest(token.encode(), p.control_token.encode()):
            return self.reply(401, {"code": 401, "error_code": "control_token_required", "msg": "control token missing or wrong"})
        try:
            req.body = json.loads(raw) if raw.strip() else {}
            if not isinstance(req.body, dict):
                raise ValueError
            status, payload = p.control(req)
        except ApiError as exc:
            status, payload = exc.status, exc.payload()
        except (ValueError, TypeError):
            status, payload = 400, {"code": 400, "error_code": "bad_json", "msg": "bad control request"}
        self.reply(status, payload)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64


def bind(port):
    """Bind loopback only; with port 0 take an ephemeral port that is not reserved."""
    if port in FORBIDDEN_PORTS:
        raise SystemExit("fake-auth: port %d is reserved for other local tools" % port)
    for _ in range(50):
        try:
            server = Server((BIND_HOST, port), Handler)
        except OSError as exc:
            raise SystemExit("fake-auth: cannot bind %s:%d (%s)" % (BIND_HOST, port, exc.strerror))
        if server.server_address[1] not in FORBIDDEN_PORTS:
            return server
        server.server_close()
        if port:
            break
    raise SystemExit("fake-auth: no usable port")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Fake Supabase Auth provider (test only; loopback only).")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT, help="loopback port (default %d; 0 = ephemeral)" % DEFAULT_PORT)
    ap.add_argument("--anon-key", default=os.environ.get("FAKE_AUTH_ANON_KEY"))
    ap.add_argument("--service-key", default=os.environ.get("FAKE_AUTH_SERVICE_KEY"))
    ap.add_argument("--control-token", default=os.environ.get("FAKE_AUTH_CONTROL_TOKEN"), help="enables /__control; must differ from both keys")
    ap.add_argument("--state-dir", help="persist accounts here (must be under /tmp or the system temp dir)")
    ap.add_argument("--frozen-clock", action="store_true", help="virtual time moves only through the control API")
    ap.add_argument("--start-time", help="initial virtual time, ISO 8601 or epoch seconds")
    ap.add_argument("--seed-personas", action="store_true", help="create the four synthetic QA accounts (password is the QA synthetic one)")
    ap.add_argument("--mirror-host", help="psql socket directory or loopback host: mirror accounts into auth.users")
    ap.add_argument("--mirror-port", type=int, default=5432)
    ap.add_argument("--mirror-user", default="postgres")
    ap.add_argument("--mirror-db", default="postgres")
    for key, value in DEFAULT_CONFIG.items():
        flag = "--" + key.replace("_", "-")
        if isinstance(value, bool):
            ap.add_argument(flag, action="store_true")
        elif isinstance(value, str):
            ap.add_argument(flag, default=value, choices=CONFIG_TYPES[key])
        else:
            ap.add_argument(flag, type=float if isinstance(value, float) else int, default=value)
    args = ap.parse_args(argv)
    if not args.anon_key or not args.service_key:
        raise SystemExit("fake-auth: set FAKE_AUTH_ANON_KEY and FAKE_AUTH_SERVICE_KEY (synthetic values, they differ from each other)")
    if args.anon_key == args.service_key:
        raise SystemExit("fake-auth: the anon and service keys must differ")
    if args.control_token and (len(args.control_token) < 16 or args.control_token in (args.anon_key, args.service_key)):
        raise SystemExit("fake-auth: the control token must be at least 16 characters and differ from both keys")
    state_dir = None
    if args.state_dir:
        state_dir = check_state_dir(args.state_dir)
        os.makedirs(state_dir, mode=0o700, exist_ok=True)
    mirror = Mirror(args.mirror_host, args.mirror_port, args.mirror_user, args.mirror_db) if args.mirror_host else None
    if mirror:
        mirror.check()
    config = {key: getattr(args, key) for key in DEFAULT_CONFIG}
    clock = Clock(parse_time(args.start_time) if args.start_time else None, args.frozen_clock)
    server = bind(args.port)
    port = server.server_address[1]
    provider = Provider(args.anon_key, args.service_key, args.control_token, config, clock, mirror, state_dir, "http://%s:%d/auth/v1" % (BIND_HOST, port))
    provider.bind_info = server.server_address[0]
    Handler.provider = provider
    try:
        provider.load()
        if args.seed_personas:
            for email, number in PERSONAS.items():
                if provider.by_email(email) is None:
                    provider.create_user(email, SEED_PASSWORD, True, uid="00000000-0000-0000-0000-0000000000" + number)
    except ApiError as exc:
        raise SystemExit("fake-auth: seeding failed: %s" % exc.msg)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
    signal.signal(signal.SIGINT, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
    print("fake-auth listening on http://%s:%d (signup=%s, control=%s, mirror=%s)" % (BIND_HOST, port, config["signup_mode"], "on" if args.control_token else "off", "on" if mirror else "off"), flush=True)
    server.serve_forever()
    server.server_close()
    print("fake-auth stopped", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""TEST ONLY: local Supabase gateway for new-schema QA (fake-auth + PostgREST over PG).

Standard library only. Binds 127.0.0.1 only, makes no outbound network calls,
and proxies /auth/v1/* and /__control/* to fake-auth while serving public-schema
/rest/v1/* endpoints against disposable local PostgreSQL via psql over unix socket.
Never logs tokens, passwords, emails, or request/response bodies.
"""

import argparse
import hmac
import http.client
import http.server
import json
import os
import re
import signal
import subprocess
import sys
import threading
from urllib.parse import parse_qs, urlparse

BIND_HOST = "127.0.0.1"
FORBIDDEN_HTTP_PORTS = {5432, 8080, 5193, 18080, 18081, 18082} | set(range(55439, 55445))
FORBIDDEN_PG_PORTS = {5432} | set(range(55439, 55444))
DEFAULT_PORT = 18083
DEFAULT_AUTH_URL = "http://127.0.0.1:18086"
DEFAULT_PG_PORT = 55444
DEFAULT_PG_USER = "postgres"
DEFAULT_PG_DB = "swimtest_qa"
MAX_BODY = 4 << 20

IDENT_RE = re.compile(r"^[a-z][a-z0-9_]*$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
REPORT_VERSION_PAIR_RE = re.compile(r"and\(template_id\.eq\.([0-9a-f-]+),version_no\.eq\.([1-9][0-9]*)\)")

HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
}


class PgError(Exception):
    def __init__(self, code, message, details=None, hint=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details
        self.hint = hint


class RestError(Exception):
    def __init__(self, status, code, message, details=None, hint=None, raw_body=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.hint = hint
        self.raw_body = raw_body

    def payload(self):
        if self.raw_body is not None:
            return self.raw_body
        return {
            "code": self.code,
            "message": self.message,
            "details": self.details,
            "hint": self.hint,
        }


def quote_lit(value):
    return "'" + str(value).replace("'", "''") + "'"


def quote_ident(name):
    if not IDENT_RE.fullmatch(name):
        raise RestError(400, "PGRST100", "invalid identifier")
    return '"' + name + '"'


def report_or_filter(table, value):
    """Support the two fixed report filters emitted by the candidate."""
    if table == "report_templates":
        match = re.fullmatch(r"\(centre_id\.eq\.([0-9a-f-]+),family_id\.in\.\(([0-9a-f,-]+)\)\)", value)
        if match:
            centre, raw_families = match.groups()
            families = raw_families.split(",")
            if UUID_RE.fullmatch(centre) and all(UUID_RE.fullmatch(family) for family in families):
                family_ids = ", ".join(quote_lit(family) for family in families)
                return f"(centre_id = {quote_lit(centre)} or family_id in ({family_ids}))"
    elif table == "report_template_versions" and value.startswith("(") and value.endswith(")"):
        pairs = list(REPORT_VERSION_PAIR_RE.finditer(value[1:-1]))
        if (pairs and ",".join(pair.group(0) for pair in pairs) == value[1:-1]
                and all(UUID_RE.fullmatch(pair[1]) for pair in pairs)):
            clauses = [f"(template_id = {quote_lit(pair[1])} and version_no = {pair[2]})" for pair in pairs]
            return "(" + " or ".join(clauses) + ")"
    raise RestError(400, "PGRST100", "unsupported report filter")


def validate_public_name(raw_name, kind="resource"):
    """Strictly allow unqualified public identifiers only; refuse app_private.* or any schema prefix."""
    if not raw_name or raw_name.startswith("app_private.") or raw_name.startswith("app_private"):
        if "." in raw_name or raw_name == "app_private":
            raise RestError(403, "42501", "schema app_private is not exposed")
    if "." in raw_name:
        raise RestError(404, "PGRST106", f"non-public schema {kind} is not exposed")
    if not IDENT_RE.fullmatch(raw_name):
        raise RestError(404, "PGRST106", f"invalid {kind} name")
    return raw_name


def postgrest_status(code, authenticated=True):
    """Map PostgreSQL SQLSTATE to PostgREST HTTP status (matching instructor-qa & authz/errors.go)."""
    if code == "42501":
        return 403 if authenticated else 401
    if code == "P0001":
        return 400
    if code == "P0002":
        return 404
    if code in {"23503", "23505"}:
        return 409
    if code in {"40001", "55000"}:
        return 409
    if code == "25006":
        return 405
    if code in {"42883", "42P01"}:
        return 404
    if code in {"42P17", "53400"}:
        return 500
    if code.startswith("PT") and re.fullmatch(r"PT[0-9]{3}", code):
        return int(code[2:])
    if code[:2] in {"08", "53"}:
        return 503
    if code[:2] in {"0L", "0P", "28"}:
        return 403
    if code[:2] in {"09", "25", "2D", "38", "39", "3B", "40", "54", "55", "57", "58", "F0", "HV", "P0", "XX"}:
        return 500
    return 400


def parse_pg_error(stderr_text):
    m = re.search(
        r"^(?:psql:[^\n]*?:\s+)?ERROR:\s+([0-9A-Z]{5}):\s+(.*?)(?=^(?:DETAIL|HINT|CONTEXT|QUERY|LOCATION|STATEMENT):|\Z)",
        stderr_text,
        re.M | re.S,
    )
    if not m:
        return None
    code = m.group(1)
    msg = m.group(2).strip()
    detail_m = re.search(
        r"^(?:psql:[^\n]*?:\s+)?DETAIL:\s+(.*?)(?=^(?:HINT|CONTEXT|QUERY|LOCATION|STATEMENT):|\Z)",
        stderr_text,
        re.M | re.S,
    )
    hint_m = re.search(
        r"^(?:psql:[^\n]*?:\s+)?HINT:\s+(.*?)(?=^(?:CONTEXT|QUERY|LOCATION|STATEMENT):|\Z)",
        stderr_text,
        re.M | re.S,
    )
    details = detail_m.group(1).strip() if detail_m else None
    hint = hint_m.group(1).strip() if hint_m else None
    return PgError(code, msg, details, hint)


class Gateway:
    def __init__(self, auth_host, auth_port, pg_host, pg_port, pg_user, pg_db, anon_key, service_key):
        self.auth_host = auth_host
        self.auth_port = auth_port
        self.pg_args = [
            "psql",
            "-X",
            "-q",
            "-At",
            "-h",
            pg_host,
            "-p",
            str(pg_port),
            "-U",
            pg_user,
            "-d",
            pg_db,
            "-v",
            "ON_ERROR_STOP=1",
            "-v",
            "VERBOSITY=verbose",
            "-f",
            "-",
        ]
        self.anon_key = anon_key
        self.service_key = service_key

    def run_sql(self, sql, role=None, claims=None):
        prefix = "begin;\n"
        if role:
            prefix += f"set local role {quote_ident(role)};\n"
        if claims is not None:
            prefix += f"set local request.jwt.claims = {quote_lit(json.dumps(claims))};\n"
        full_sql = prefix + sql + ";\ncommit;\n"
        try:
            proc = subprocess.run(self.pg_args, input=full_sql, text=True, capture_output=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RestError(503, "08006", f"database unavailable: {type(exc).__name__}")
        if proc.returncode != 0:
            pg_err = parse_pg_error(proc.stderr)
            if pg_err:
                raise pg_err
            raise RestError(500, "XX000", "database query failed")
        lines = [line for line in proc.stdout.splitlines() if line.strip()]
        if not lines:
            return None
        return json.loads(lines[-1])

    def check_db(self):
        res = self.run_sql("select to_jsonb(1)")
        if res != 1:
            raise RuntimeError("unexpected database probe result")

    def verify_bearer(self, bearer):
        """Verify bearer token via fake-auth GET /auth/v1/user."""
        conn = http.client.HTTPConnection(self.auth_host, self.auth_port, timeout=10)
        try:
            conn.request(
                "GET",
                "/auth/v1/user",
                headers={
                    "apikey": self.anon_key,
                    "Authorization": "Bearer " + bearer,
                },
            )
            resp = conn.getresponse()
            raw = resp.read()
        except (OSError, http.client.HTTPException):
            raise RestError(503, "503", "auth verification unavailable")
        finally:
            conn.close()

        if resp.status >= 500:
            raise RestError(503, "503", "auth verification unavailable")
        if resp.status != 200:
            msg = "JWSError JWSInvalidSignature"
            try:
                err_obj = json.loads(raw)
                if isinstance(err_obj, dict) and "expired" in str(err_obj.get("msg", "")).lower():
                    msg = "JWT expired"
            except ValueError:
                pass
            raise RestError(401, "PGRST301", msg)
        try:
            user = json.loads(raw)
        except ValueError:
            raise RestError(401, "PGRST301", "JWSError JWSInvalidSignature")
        uid = str(user.get("id", "")).lower()
        if not UUID_RE.fullmatch(uid):
            raise RestError(401, "PGRST301", "JWSError JWSInvalidSignature")
        return uid

    def authenticate_rest(self, headers):
        apikey = headers.get("apikey", "")
        if not apikey:
            raise RestError(
                401,
                "no_api_key",
                "No API key found in request",
                raw_body={
                    "message": "No API key found in request",
                    "hint": "No `apikey` request-header or url param was found.",
                },
            )
        is_anon = hmac.compare_digest(apikey.encode(), self.anon_key.encode())
        is_service_key = hmac.compare_digest(apikey.encode(), self.service_key.encode())
        if not (is_anon or is_service_key):
            raise RestError(
                401,
                "invalid_api_key",
                "Invalid authentication credentials",
                raw_body={"message": "Invalid authentication credentials"},
            )

        authz = headers.get("Authorization", "")
        bearer = authz[7:].strip() if authz.lower().startswith("bearer ") else ""
        if authz and not bearer:
            raise RestError(401, "PGRST301", "JWSError JWSInvalidSignature")

        if bearer:
            if hmac.compare_digest(bearer.encode(), self.service_key.encode()):
                if not is_service_key:
                    raise RestError(401, "PGRST301", "JWSError JWSInvalidSignature")
                return "service_role", {"role": "service_role"}, True
            uid = self.verify_bearer(bearer)
            return "authenticated", {"sub": uid, "role": "authenticated"}, True

        if is_service_key:
            return "service_role", {"role": "service_role"}, True
        return "anon", {"role": "anon"}, False

    def lookup_public_proc(self, fn_name, arg_keys):
        rows = self.run_sql(
            "select coalesce(jsonb_agg(jsonb_build_object("
            "'retset', p.proretset, "
            "'rettype', pg_catalog.format_type(p.prorettype, null), "
            "'arg_names', coalesce(p.proargnames, '{}'::text[]), "
            "'arg_types', coalesce((select array_agg(pg_catalog.format_type(t, null) order by u.ord) "
            "from unnest(p.proargtypes) with ordinality as u(t, ord)), '{}'::text[])"
            ")), '[]'::jsonb) "
            "from pg_catalog.pg_proc p "
            "join pg_catalog.pg_namespace n on n.oid = p.pronamespace "
            f"where n.nspname = 'public' and p.proname = {quote_lit(fn_name)}"
        )
        if not rows:
            raise RestError(404, "PGRST202", f"Could not find the function public.{fn_name} in the schema cache")
        key_set = set(arg_keys)
        for candidate in rows:
            names = set(candidate.get("arg_names") or [])
            if key_set.issubset(names):
                return candidate
        return rows[0]

    def public_relation_exists(self, table_name):
        res = self.run_sql(
            "select to_jsonb(exists("
            "select 1 from pg_catalog.pg_class c "
            "join pg_catalog.pg_namespace n on n.oid = c.relnamespace "
            f"where n.nspname = 'public' and c.relname = {quote_lit(table_name)} "
            "and c.relkind in ('r', 'p', 'v', 'm', 'f')"
            "))"
        )
        return bool(res)

    def format_rpc_value(self, value, pg_type):
        if value is None:
            return "null"
        if isinstance(value, bool):
            return "true" if value else "false"
        if isinstance(value, (int, float)):
            if pg_type in ("text", "character varying", "varchar"):
                return quote_lit(str(value))
            # PostgreSQL resolves a bare weekday literal as integer and cannot
            # select a function whose corresponding argument is smallint.
            if pg_type == "smallint" and isinstance(value, int):
                return f"{value}::smallint"
            return str(value)
        if isinstance(value, dict):
            return quote_lit(json.dumps(value)) + "::jsonb"
        if isinstance(value, list):
            if pg_type and pg_type.endswith("[]"):
                elem_type = pg_type[:-2]
                if not value:
                    return f"'{{}}'::{pg_type}"
                items = ",".join(self.format_rpc_value(item, elem_type) for item in value)
                return f"ARRAY[{items}]::{pg_type}"
            return quote_lit(json.dumps(value)) + "::jsonb"
        return quote_lit(str(value))

    def handle_rpc(self, method, raw_name, body_bytes, role, claims, authenticated):
        if method != "POST":
            raise RestError(405, "405", "method not allowed for rpc")
        fn_name = validate_public_name(raw_name, "function")
        try:
            body = json.loads(body_bytes) if body_bytes.strip() else {}
        except ValueError:
            raise RestError(400, "PGRST102", "Invalid JSON body")
        if not isinstance(body, dict):
            raise RestError(400, "PGRST102", "JSON body must be an object")
        for key in body:
            if not IDENT_RE.fullmatch(key):
                raise RestError(400, "PGRST100", "invalid parameter name")

        meta = self.lookup_public_proc(fn_name, body.keys())
        arg_names = meta.get("arg_names") or []
        arg_types = meta.get("arg_types") or []
        type_map = {name: arg_types[idx] for idx, name in enumerate(arg_names) if idx < len(arg_types)}

        formatted_args = ", ".join(
            f"{quote_ident(k)} => {self.format_rpc_value(v, type_map.get(k, ''))}"
            for k, v in body.items()
        )
        call_expr = f"public.{quote_ident(fn_name)}({formatted_args})"

        try:
            if meta.get("retset"):
                data = self.run_sql(
                    f"select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from {call_expr} r",
                    role=role,
                    claims=claims,
                )
                return 200, data
            if meta.get("rettype") == "void":
                self.run_sql(f"select {call_expr}", role=role, claims=claims)
                return 204, None
            data = self.run_sql(
                f"select coalesce(to_jsonb({call_expr}), 'null'::jsonb)",
                role=role,
                claims=claims,
            )
            return 200, data
        except PgError as exc:
            raise RestError(postgrest_status(exc.code, authenticated), exc.code, exc.message, exc.details, exc.hint)

    def build_filters(self, query):
        filters = []
        for k, vals in query.items():
            if k in {"select", "order", "limit", "offset", "on_conflict"}:
                continue
            col = quote_ident(k)
            for v in vals:
                if v.startswith("eq."):
                    filters.append(f"{col} = {quote_lit(v[3:])}")
                elif v.startswith("neq."):
                    filters.append(f"{col} <> {quote_lit(v[4:])}")
                elif v.startswith("gt."):
                    filters.append(f"{col} > {quote_lit(v[3:])}")
                elif v.startswith("gte."):
                    filters.append(f"{col} >= {quote_lit(v[4:])}")
                elif v.startswith("lt."):
                    filters.append(f"{col} < {quote_lit(v[3:])}")
                elif v.startswith("lte."):
                    filters.append(f"{col} <= {quote_lit(v[4:])}")
                elif v == "is.null":
                    filters.append(f"{col} is null")
                elif v == "not.is.null":
                    filters.append(f"{col} is not null")
                elif v == "is.true":
                    filters.append(f"{col} is true")
                elif v == "is.false":
                    filters.append(f"{col} is false")
                elif v.startswith("ilike."):
                    filters.append(f"{col} ilike {quote_lit(v[6:].replace('*', '%'))}")
                elif v.startswith("like."):
                    filters.append(f"{col} like {quote_lit(v[5:].replace('*', '%'))}")
                elif v.startswith("in.(") and v.endswith(")"):
                    inner = v[4:-1]
                    if inner == "":
                        filters.append("false")
                    else:
                        items = ",".join(quote_lit(item) for item in inner.split(","))
                        filters.append(f"{col} in ({items})")
                else:
                    raise RestError(400, "PGRST100", "unsupported filter")
        return (" where " + " and ".join(filters)) if filters else ""

    def format_col_value(self, value):
        if value is None:
            return "null"
        if isinstance(value, bool):
            return "true" if value else "false"
        if isinstance(value, (dict, list)):
            return quote_lit(json.dumps(value))
        return quote_lit(value)

    def handle_table(self, method, raw_table, query, headers, body_bytes, role, claims, authenticated):
        table = validate_public_name(raw_table, "relation")
        if not self.public_relation_exists(table):
            raise RestError(404, "42P01", f'relation "public.{table}" does not exist')

        # Fixed PostgREST relationship shapes used by the Team reads. All
        # subqueries execute in the caller's transaction with the same RLS.
        projection_override = None
        extra = []
        query = query.copy()
        selection = query.get("select", [""])[0]
        team_fields = "id,name,program_id,team_centres(centre_id,centres(name))"
        member_fields = team_fields + ",team_members!inner(account_id)"
        if method == "GET" and table == "teams" and selection in (team_fields, member_fields):
            projection_override = """id, name, program_id,
                (select coalesce(jsonb_agg(jsonb_build_object('centre_id', tc.centre_id,
                    'centres', jsonb_build_object('name', c.name)) order by tc.centre_id), '[]')
                 from public.team_centres tc join public.centres c on c.id = tc.centre_id
                 where tc.team_id = teams.id) as team_centres"""
            if selection == member_fields:
                match = query.pop("team_members.account_id", [])
                if len(match) != 1 or not match[0].startswith("eq.") or not UUID_RE.fullmatch(match[0][3:]):
                    raise RestError(400, "PGRST100", "expected one member account")
                member = quote_lit(match[0][3:])
                extra.append(f"exists (select 1 from public.team_members m where m.team_id = teams.id and m.account_id = {member})")
        elif method == "GET" and table == "team_members" and selection == "team_id,role,teams(name)":
            projection_override = """team_id, role,
                (select jsonb_build_object('name', t.name) from public.teams t
                 where t.id = team_members.team_id) as teams"""
        elif method == "GET" and table == "staff_identity_link_holds" and selection == "id,reason,createdAt:created_at":
            projection_override = 'id, reason, created_at as "createdAt"'
        if method == "GET" and table == "family_centres" and query.get("or") == ["(effective_to.is.null,effective_to.gt.now)"]:
            query.pop("or")
            extra.append("(effective_to is null or effective_to > now())")
        if method == "GET" and table in {"report_templates", "report_template_versions"} and "or" in query:
            values = query.pop("or")
            if len(values) != 1:
                raise RestError(400, "PGRST100", "unsupported report filter")
            extra.append(report_or_filter(table, values[0]))
        if method == "GET" and table == "coverage_requests" and "or" in query:
            values = query.pop("or")
            match = len(values) == 1 and re.fullmatch(
                r"\(arranger_account_id\.eq\.([0-9a-f-]+),substitute_account_id\.eq\.\1\)", values[0]
            )
            if not match or not UUID_RE.fullmatch(match[1]):
                raise RestError(400, "PGRST100", "unsupported coverage filter")
            account = quote_lit(match[1])
            extra.append(f"(arranger_account_id = {account} or substitute_account_id = {account})")
        where = self.build_filters(query)
        if extra:
            where += (" and " if where else " where ") + " and ".join(extra)
        rel = f"public.{quote_ident(table)}"
        prefer_tokens = {
            tok.strip().lower()
            for hdr in headers.get_all("Prefer", [])
            for tok in hdr.split(",")
            if tok.strip()
        }
        return_rep = "return=representation" in prefer_tokens

        try:
            if method == "GET":
                select_raw = query.get("select", ["*"])[0].strip()
                if projection_override:
                    projection = projection_override
                elif select_raw == "*" or select_raw == "":
                    projection = "*"
                else:
                    cols = [quote_ident(c.strip()) for c in select_raw.split(",") if c.strip()]
                    if not cols:
                        raise RestError(400, "PGRST100", "invalid select clause")
                    projection = ", ".join(cols)

                order_clause = ""
                if "order" in query and query["order"][0].strip():
                    order_parts = []
                    for item in query["order"][0].split(","):
                        segs = [s.strip() for s in item.split(".") if s.strip()]
                        if not segs:
                            continue
                        part = quote_ident(segs[0])
                        for mod in segs[1:]:
                            if mod in {"asc", "desc"}:
                                part += " " + mod
                            elif mod == "nullsfirst":
                                part += " nulls first"
                            elif mod == "nullslast":
                                part += " nulls last"
                            else:
                                raise RestError(400, "PGRST100", "invalid order modifier")
                        order_parts.append(part)
                    if order_parts:
                        order_clause = " order by " + ", ".join(order_parts)

                try:
                    limit_val = min(max(int(query.get("limit", ["1000"])[0]), 0), 1000)
                except ValueError:
                    raise RestError(400, "PGRST100", "invalid limit")
                limit_clause = f" limit {limit_val}"

                offset_clause = ""
                if "offset" in query:
                    try:
                        offset_val = max(int(query["offset"][0]), 0)
                    except ValueError:
                        raise RestError(400, "PGRST100", "invalid offset")
                    offset_clause = f" offset {offset_val}"

                rows = self.run_sql(
                    f"select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from "
                    f"(select {projection} from {rel}{where}{order_clause}{limit_clause}{offset_clause}) r",
                    role=role,
                    claims=claims,
                )
                accept = headers.get("Accept", "")
                if "application/vnd.pgrst.object+json" in accept:
                    if not isinstance(rows, list) or len(rows) != 1:
                        raise RestError(406, "PGRST116", f"The result contains {len(rows) if isinstance(rows, list) else 0} rows")
                    return 200, rows[0]
                return 200, rows

            if method == "PATCH":
                try:
                    body = json.loads(body_bytes) if body_bytes.strip() else {}
                except ValueError:
                    raise RestError(400, "PGRST102", "Invalid JSON body")
                if not isinstance(body, dict) or not body:
                    raise RestError(400, "PGRST102", "PATCH body must be a non-empty JSON object")
                assignments = ", ".join(f"{quote_ident(k)} = {self.format_col_value(v)}" for k, v in body.items())
                rows = self.run_sql(
                    f"with changed as (update {rel} set {assignments}{where} returning *) "
                    "select coalesce(jsonb_agg(to_jsonb(changed)), '[]'::jsonb) from changed",
                    role=role,
                    claims=claims,
                )
                if return_rep:
                    return 200, rows
                return 204, None

            if method == "POST":
                try:
                    body = json.loads(body_bytes) if body_bytes.strip() else {}
                except ValueError:
                    raise RestError(400, "PGRST102", "Invalid JSON body")
                items = body if isinstance(body, list) else [body]
                if not items or not all(isinstance(row, dict) and row for row in items):
                    raise RestError(400, "PGRST102", "POST body must be a non-empty JSON object or array")
                keys = list(items[0].keys())
                cols_sql = ", ".join(quote_ident(k) for k in keys)
                values_sql = ", ".join(
                    "(" + ", ".join(self.format_col_value(row.get(k)) for k in keys) + ")"
                    for row in items
                )
                conflict_sql = ""
                if "on_conflict" in query and query["on_conflict"][0].strip():
                    conflict_cols = [quote_ident(c.strip()) for c in query["on_conflict"][0].split(",") if c.strip()]
                    if "resolution=merge-duplicates" in prefer_tokens or True:
                        updates = ", ".join(f"{quote_ident(k)} = excluded.{quote_ident(k)}" for k in keys)
                        conflict_sql = f" on conflict ({', '.join(conflict_cols)}) do update set {updates}"
                rows = self.run_sql(
                    f"with changed as (insert into {rel} ({cols_sql}) values {values_sql}{conflict_sql} returning *) "
                    "select coalesce(jsonb_agg(to_jsonb(changed)), '[]'::jsonb) from changed",
                    role=role,
                    claims=claims,
                )
                if return_rep:
                    return 201, rows
                return 201, None

            if method == "DELETE":
                rows = self.run_sql(
                    f"with changed as (delete from {rel}{where} returning *) "
                    "select coalesce(jsonb_agg(to_jsonb(changed)), '[]'::jsonb) from changed",
                    role=role,
                    claims=claims,
                )
                if return_rep:
                    return 200, rows
                return 204, None

            raise RestError(405, "405", "method not allowed")
        except PgError as exc:
            raise RestError(postgrest_status(exc.code, authenticated), exc.code, exc.message, exc.details, exc.hint)


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    gateway = None

    def log_message(self, *args):
        # Never log URLs, tokens, emails, or request metadata to stdout/stderr.
        pass

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = lambda self: self.serve()

    def send_json(self, status, payload):
        data = b"" if status == 204 or payload is None else json.dumps(payload).encode()
        self.send_response(status)
        if data:
            self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD" and data:
            self.wfile.write(data)

    def proxy_to_auth(self, path_with_query, body):
        gw = self.gateway
        fwd_headers = {}
        for k, v in self.headers.items():
            lk = k.lower()
            if lk in HOP_BY_HOP or lk in {"host", "content-length"}:
                continue
            fwd_headers[k] = v
        if body:
            fwd_headers["Content-Length"] = str(len(body))

        conn = http.client.HTTPConnection(gw.auth_host, gw.auth_port, timeout=15)
        try:
            conn.request(self.command, path_with_query, body=body if body else None, headers=fwd_headers)
            resp = conn.getresponse()
            resp_body = resp.read()
            resp_headers = resp.getheaders()
            status = resp.status
        except (OSError, http.client.HTTPException):
            return self.send_json(503, {"code": 503, "error_code": "upstream_unavailable", "msg": "fake-auth unavailable"})
        finally:
            conn.close()

        self.send_response(status)
        for k, v in resp_headers:
            lk = k.lower()
            if lk in HOP_BY_HOP or lk in {"content-length", "server", "date"}:
                continue
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(resp_body)))
        self.end_headers()
        if self.command != "HEAD" and resp_body:
            self.wfile.write(resp_body)

    def serve(self):
        gw = self.gateway
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            return self.send_json(400, {"code": "400", "message": "invalid Content-Length", "details": None, "hint": None})
        if length < 0 or length > MAX_BODY:
            return self.send_json(413, {"code": "413", "message": "request body too large", "details": None, "hint": None})
        body = self.rfile.read(length) if length else b""

        parsed = urlparse(self.path)
        path = parsed.path

        if path.startswith("/auth/v1/") or path == "/auth/v1" or path.startswith("/__control/") or path == "/__control":
            path_with_query = path + ("?" + parsed.query if parsed.query else "")
            return self.proxy_to_auth(path_with_query, body)

        if path.startswith("/rest/v1/"):
            try:
                for profile_hdr in ("Accept-Profile", "Content-Profile"):
                    val = self.headers.get(profile_hdr, "").strip()
                    if val and val != "public":
                        if val == "app_private":
                            raise RestError(403, "42501", "schema app_private is not exposed")
                        raise RestError(404, "PGRST106", "non-public schema is not exposed")

                role, claims, authenticated = gw.authenticate_rest(self.headers)
                subpath = path[len("/rest/v1/") :]
                if subpath.startswith("rpc/"):
                    raw_name = subpath[len("rpc/") :]
                    status, payload = gw.handle_rpc(self.command, raw_name, body, role, claims, authenticated)
                    return self.send_json(status, payload)

                if "/" in subpath or not subpath:
                    raise RestError(404, "PGRST106", "invalid rest path")
                query = parse_qs(parsed.query, keep_blank_values=True)
                status, payload = gw.handle_table(
                    self.command, subpath, query, self.headers, body, role, claims, authenticated
                )
                return self.send_json(status, payload)
            except RestError as exc:
                return self.send_json(exc.status, exc.payload())
            except Exception:
                return self.send_json(500, {"code": "XX000", "message": "gateway internal error", "details": None, "hint": None})

        return self.send_json(404, {"code": "not_found", "message": "endpoint not found"})


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64


def main(argv=None):
    ap = argparse.ArgumentParser(description="Test-only local Supabase gateway for new-schema QA.")
    ap.add_argument("--port", type=int, default=int(os.environ.get("SCHEMA_QA_GATEWAY_PORT", DEFAULT_PORT)))
    ap.add_argument("--auth-url", default=os.environ.get("SCHEMA_QA_AUTH_URL", DEFAULT_AUTH_URL))
    ap.add_argument("--pg-host", default=os.environ.get("SCHEMA_QA_PG_HOST") or os.environ.get("PGHOST"))
    ap.add_argument("--pg-port", type=int, default=int(os.environ.get("SCHEMA_QA_PG_PORT") or os.environ.get("PGPORT") or DEFAULT_PG_PORT))
    ap.add_argument("--pg-user", default=os.environ.get("SCHEMA_QA_PG_USER") or os.environ.get("PGUSER") or DEFAULT_PG_USER)
    ap.add_argument("--pg-db", default=os.environ.get("SCHEMA_QA_PG_DB") or os.environ.get("PGDATABASE") or DEFAULT_PG_DB)
    ap.add_argument("--anon-key", default=os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("FAKE_AUTH_ANON_KEY"))
    ap.add_argument("--service-key", default=os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("FAKE_AUTH_SERVICE_KEY"))
    args = ap.parse_args(argv)

    if args.port in FORBIDDEN_HTTP_PORTS:
        raise SystemExit(f"schema-qa gateway: port {args.port} is reserved")
    if args.pg_port in FORBIDDEN_PG_PORTS:
        raise SystemExit(f"schema-qa gateway: pg port {args.pg_port} is reserved")
    if not args.pg_host or not (args.pg_host.startswith("/") or args.pg_host in ("127.0.0.1", "localhost")):
        raise SystemExit("schema-qa gateway: --pg-host must be a unix socket directory or loopback")
    auth_parsed = urlparse(args.auth_url)
    if auth_parsed.scheme != "http" or auth_parsed.hostname not in ("127.0.0.1", "localhost") or not auth_parsed.port:
        raise SystemExit("schema-qa gateway: --auth-url must be http://127.0.0.1:<port> or http://localhost:<port>")
    if not args.anon_key or not args.service_key or args.anon_key == args.service_key:
        raise SystemExit("schema-qa gateway: distinct --anon-key and --service-key are required")

    gw = Gateway(
        auth_host=auth_parsed.hostname,
        auth_port=auth_parsed.port,
        pg_host=args.pg_host,
        pg_port=args.pg_port,
        pg_user=args.pg_user,
        pg_db=args.pg_db,
        anon_key=args.anon_key,
        service_key=args.service_key,
    )
    gw.check_db()

    Handler.gateway = gw
    server = Server((BIND_HOST, args.port), Handler)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
    signal.signal(signal.SIGINT, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
    print(
        f"schema-qa gateway listening on http://{BIND_HOST}:{server.server_address[1]} "
        f"(auth=http://{auth_parsed.hostname}:{auth_parsed.port}, db={args.pg_db})",
        flush=True,
    )
    server.serve_forever()
    server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

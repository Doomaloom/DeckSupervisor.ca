"""TEST ONLY. A copy-and-extend of the idea in ../instructor-qa/provider.py (which is untouched):
the smallest PostgREST stand-in the authz tests need, over a real local PostgreSQL built from
backend/migrations. It serves
  POST /rest/v1/rpc/<function>   any function of schema public (result shape read from pg_proc)
  GET  /rest/v1/<table>?col=eq.v&select=a,b&limit=n   allow-listed tables and Team relationships
The caller's token is checked by asking the fake Auth provider (GET /auth/v1/user); its claims are
then set as request.jwt.claims and the session runs as role authenticated, so the database policies
and the RPCs' own checks decide, as under PostgREST. No external connection; loopback only.

usage: postgrest.py SOCKET_DIR PG_PORT DBNAME AUTH_URL API_KEY   (prints its URL, port 0 = ephemeral)
"""
import base64, json, re, subprocess, sys, urllib.request, urllib.error
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

SOCK, PGPORT, DB, AUTH, KEY = sys.argv[1:6]
SERVICE_KEY = sys.argv[6] if len(sys.argv) > 6 else None
assert SOCK.startswith('/tmp/') and DB.startswith('swimtest_') and PGPORT != '5432'
TABLES = {
    'profiles', 'password_recovery_grants', 'teams', 'team_members', 'team_invites',
    'centres', 'programs', 'families', 'family_centres', 'staff_roles', 'sessions', 'session_public_fields',
    'session_instructors', 'classes', 'centre_pools', 'shifts', 'duties', 'coverage_requests',
    'coverage_meetings', 'coverage_events', 'coverage_history', 'meetings',
    'schematics', 'request_assignments', 'enrolments',
    'custom_roster_groups', 'custom_roster_group_classes', 'custom_roster_members',
    'roster_class_level_edits', 'roster_enrolment_level_edits', 'print_baselines', 'print_updates',
    'handoffs', 'handoff_classes', 'handoff_events',
}


def quote(v):
    return "'" + str(v).replace("'", "''") + "'"


def ident(v):
    if not re.fullmatch('[a-z_]+', v):
        raise ValueError('bad identifier')
    return '"' + v + '"'


class PgError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


def status_for(code, authed=True):
    if code == '42501':
        return 403 if authed else 401
    if code == 'P0001':
        return 400
    if code == 'P0002':
        return 404
    if code in ('23503', '23505', '23P01', '40001', '55000'):
        return 409
    if code in ('42883', '42P01'):
        return 404
    if code[:2] in ('08', '53'):
        return 503
    if code[:2] in ('09', '25', '2D', '38', '39', '3B', '40', '54', '55', '57', '58', 'F0', 'HV', 'P0', 'XX'):
        return 500
    return 400


def psql(sql, claims=None):
    pre = 'begin;'
    if claims is not None:
        role = 'service_role' if claims.get('role') == 'service_role' else 'authenticated'
        pre += 'set local role %s;select set_config(%s,%s,true);' % (role, quote('request.jwt.claims'), quote(json.dumps(claims)))
    run = subprocess.run(['psql', '-X', '-h', SOCK, '-p', PGPORT, '-U', 'postgres', '-d', DB, '-v', 'ON_ERROR_STOP=1',
                          '-v', 'VERBOSITY=verbose', '-qAt', '-c', pre + sql + ';commit;'], text=True, capture_output=True)
    if run.returncode:
        m = re.search(r'^ERROR:  ([0-9A-Z]{5}): (.*?)(?=^(?:DETAIL|HINT|CONTEXT|QUERY|LOCATION|STATEMENT):|\Z)', run.stderr, re.M | re.S)
        if m:
            raise PgError(m.group(1), m.group(2).strip())
        raise ValueError('psql failed')
    lines = [l for l in run.stdout.strip().splitlines() if l not in ('BEGIN', 'COMMIT', 'SET')]
    return lines[-1] if lines else ''


def format_rpc_value(v, pg_type=None):
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        if pg_type in ('text', 'character varying', 'varchar'):
            return quote(str(v))
        return str(v)
    if isinstance(v, dict):
        return quote(json.dumps(v)) + '::jsonb'
    if isinstance(v, list):
        if pg_type and pg_type.endswith('[]'):
            elem_type = pg_type[:-2]
            if not v:
                return "'{}'::" + pg_type
            return 'array[' + ','.join(format_rpc_value(x, elem_type) for x in v) + ']::' + pg_type
        return quote(json.dumps(v)) + '::jsonb'
    return quote(v)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, value, status=200):
        body = b'' if status == 204 else json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def claims(self):
        tok = self.headers.get('Authorization', '').removeprefix('Bearer ').strip()
        apikey = self.headers.get('apikey', '').strip()
        if SERVICE_KEY and apikey == SERVICE_KEY and (not tok or tok == SERVICE_KEY):
            return {'role': 'service_role'}
        if tok.count('.') != 2:
            return None
        req = urllib.request.Request(AUTH + '/auth/v1/user', headers={'Authorization': 'Bearer ' + tok, 'apikey': KEY})
        try:
            urllib.request.urlopen(req, timeout=5).read()
        except (urllib.error.URLError, OSError):
            return None
        p = tok.split('.')[1]
        return json.loads(base64.urlsafe_b64decode(p + '=' * (-len(p) % 4)))

    def do_POST(self):
        self.handle_any()

    do_GET = do_PUT = do_PATCH = do_DELETE = do_POST

    def handle_any(self):
        claims = None
        try:
            claims = self.claims()
            if claims is None:
                return self.send({'code': 'PGRST301', 'message': 'JWT invalid'}, 401)
            u = urlparse(self.path)
            raw_q = parse_qs(u.query)
            q = {k: v[0] for k, v in raw_q.items()}
            raw = self.rfile.read(int(self.headers.get('Content-Length', '0')) or 0)
            body = json.loads(raw) if raw else {}
            if u.path.startswith('/rest/v1/rpc/'):
                name = ident(u.path.rsplit('/', 1)[1])
                fn_name = name.strip('"')
                procs_raw = psql(
                    "select coalesce(jsonb_agg(jsonb_build_object("
                    "'retset', p.proretset, "
                    "'rettype', pg_catalog.format_type(p.prorettype, null), "
                    "'arg_names', coalesce(p.proargnames, '{}'::text[]), "
                    "'arg_types', coalesce((select array_agg(pg_catalog.format_type(t, null) order by u.ord) "
                    "from unnest(p.proargtypes) with ordinality as u(t, ord)), '{}'::text[])"
                    ")), '[]'::jsonb) "
                    "from pg_catalog.pg_proc p "
                    "join pg_catalog.pg_namespace n on n.oid = p.pronamespace "
                    "where n.nspname = 'public' and p.proname = %s" % quote(fn_name))
                procs = json.loads(procs_raw) if procs_raw else []
                if not procs:
                    return self.send({'code': '42883', 'message': 'no such function'}, 404)
                key_set = set(body.keys())
                proc = next((c for c in procs if key_set.issubset(set(c.get('arg_names') or []))), procs[0])
                retset = proc['retset']
                rtype = proc['rettype']
                arg_types = dict(zip(proc.get('arg_names') or [], proc.get('arg_types') or []))
                args = ','.join(ident(k) + '=>' + format_rpc_value(v, arg_types.get(k)) for k, v in body.items())
                call = 'public.%s(%s)' % (name, args)
                if rtype == 'void':
                    psql('select %s' % call, claims)
                    return self.send(None, 204)
                if retset:
                    out = psql("select coalesce(jsonb_agg(to_jsonb(r)),'[]') from %s r" % call, claims)
                else:
                    out = psql('select to_jsonb(%s)' % call, claims)
                return self.send(json.loads(out) if out else None)
            table = u.path.rsplit('/', 1)[1]
            if table not in TABLES:
                return self.send({'message': 'unsupported'}, 404)
            member = q.pop('team_members.account_id', None)
            raw_q.pop('team_members.account_id', None)
            where = []
            for k, vals in raw_q.items():
                if k in ('select', 'order', 'limit', 'offset', 'or') or (table == 'family_centres' and k == 'effective_from'):
                    continue
                for v in vals:
                    if v.startswith('eq.'):
                        where.append(ident(k) + '=' + quote(v[3:]))
                    elif v.startswith('neq.'):
                        where.append(ident(k) + '<>' + quote(v[4:]))
                    elif v.startswith('gte.'):
                        where.append(ident(k) + '>=' + quote(v[4:]))
                    elif v.startswith('gt.'):
                        where.append(ident(k) + '>' + quote(v[3:]))
                    elif v.startswith('lte.'):
                        where.append(ident(k) + '<=' + quote(v[4:]))
                    elif v.startswith('lt.'):
                        where.append(ident(k) + '<' + quote(v[3:]))
                    elif v == 'is.null':
                        where.append(ident(k) + ' is null')
                    elif v == 'not.is.null':
                        where.append(ident(k) + ' is not null')
                    elif v.startswith('in.(') and v.endswith(')'):
                        items = [x for x in v[4:-1].split(',') if x != '']
                        where.append((ident(k) + ' in (' + ','.join(quote(x) for x in items) + ')') if items else 'false')
            prefer = self.headers.get('Prefer', '')
            if self.command == 'POST':
                cols_sql = ','.join(ident(k) for k in body.keys())
                vals_sql = ','.join(format_rpc_value(v) for v in body.values())
                sql = "with c as (insert into %s (%s) values (%s) returning *) select coalesce(jsonb_agg(to_jsonb(c)),'[]') from c" % (ident(table), cols_sql, vals_sql)
                rows = json.loads(psql(sql, claims))
                return self.send(rows if 'return=representation' in prefer else None, 201 if 'return=representation' in prefer else 204)
            if self.command == 'PATCH':
                sets = ','.join(ident(k) + '=' + format_rpc_value(v) for k, v in body.items())
                sql = "with c as (update %s set %s%s returning *) select coalesce(jsonb_agg(to_jsonb(c)),'[]') from c" % (ident(table), sets, (' where ' + ' and '.join(where)) if where else '')
                rows = json.loads(psql(sql, claims))
                return self.send(rows if 'return=representation' in prefer else None, 200 if 'return=representation' in prefer else 204)
            if self.command == 'DELETE':
                sql = "with c as (delete from %s%s returning *) select coalesce(jsonb_agg(to_jsonb(c)),'[]') from c" % (ident(table), (' where ' + ' and '.join(where)) if where else '')
                rows = json.loads(psql(sql, claims))
                return self.send(rows if 'return=representation' in prefer else None, 200 if 'return=representation' in prefer else 204)
            if self.command != 'GET':
                return self.send({'message': 'unsupported'}, 404)
            cols = []
            for raw_col in q.get('select', '*').split(','):
                raw_col = raw_col.strip()
                if re.fullmatch('[a-z_]+', raw_col):
                    cols.append(ident(raw_col))
                elif ':' in raw_col:
                    alias, col = raw_col.split(':', 1)
                    if re.fullmatch('[A-Za-z_][A-Za-z0-9_]*', alias) and re.fullmatch('[a-z_]+', col):
                        cols.append(ident(col) + ' as "' + alias + '"')
            sel = ','.join(cols) if cols else '*'
            if table == 'teams':
                sel = """id,name,program_id,(select coalesce(jsonb_agg(jsonb_build_object(
                    'centre_id',tc.centre_id,'centres',jsonb_build_object('name',c.name))),'[]')
                    from team_centres tc join centres c on c.id=tc.centre_id
                    where tc.team_id=teams.id) as team_centres"""
                if member:
                    where.append("exists(select 1 from team_members m where m.team_id=teams.id and m.account_id=" + quote(member[3:]) + ")")
            if table == 'team_members' and 'teams(name)' in q.get('select', ''):
                sel += ",(select jsonb_build_object('name',t.name) from teams t where t.id=team_members.team_id) as teams"
            if table == 'family_centres':
                where.append("effective_from <= now() and (effective_to is null or effective_to > now())")
            order_sql = ''
            if q.get('order'):
                order_parts = []
                for item in q['order'].split(','):
                    item = item.strip()
                    if not item:
                        continue
                    segs = item.split('.')
                    col = ident(segs[0])
                    dir_sql = ' ' + segs[1] if len(segs) > 1 and segs[1] in ('asc', 'desc') else ''
                    order_parts.append(col + dir_sql)
                if order_parts:
                    order_sql = ' order by ' + ','.join(order_parts)
            limit = min(max(int(q.get('limit', '100')), 0), 500)
            offset = max(int(q.get('offset', '0')), 0)
            sql = "select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (select %s from %s%s%s limit %d offset %d) r" % (
                sel, ident(table), (' where ' + ' and '.join(where)) if where else '', order_sql, limit, offset)
            return self.send(json.loads(psql(sql, claims)))
        except PgError as e:
            self.send({'code': e.code, 'message': e.message, 'details': None, 'hint': None}, status_for(e.code, claims is not None))
        except Exception as e:  # never echo internals
            self.send({'code': 'PGRST000', 'message': 'stand-in error'}, 400)


srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
print('postgrest-standin listening on http://127.0.0.1:%d' % srv.server_address[1], flush=True)
srv.serve_forever()

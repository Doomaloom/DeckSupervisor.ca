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
assert SOCK.startswith('/tmp/') and DB.startswith('swimtest_') and PGPORT != '5432'
TABLES = {'profiles', 'password_recovery_grants', 'teams', 'team_members', 'team_invites', 'centres', 'family_centres'}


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
    if code in ('23503', '23505'):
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
        pre += 'set local role authenticated;select set_config(%s,%s,true);' % (quote('request.jwt.claims'), quote(json.dumps(claims)))
    run = subprocess.run(['psql', '-X', '-h', SOCK, '-p', PGPORT, '-U', 'postgres', '-d', DB, '-v', 'ON_ERROR_STOP=1',
                          '-v', 'VERBOSITY=verbose', '-qAt', '-c', pre + sql + ';commit;'], text=True, capture_output=True)
    if run.returncode:
        m = re.search(r'^ERROR:  ([0-9A-Z]{5}): (.*?)(?=^(?:DETAIL|HINT|CONTEXT|QUERY|LOCATION|STATEMENT):|\Z)', run.stderr, re.M | re.S)
        if m:
            raise PgError(m.group(1), m.group(2).strip())
        raise ValueError('psql failed')
    lines = [l for l in run.stdout.strip().splitlines() if l not in ('BEGIN', 'COMMIT', 'SET')]
    return lines[-1] if lines else ''


def literal(v):
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, list):
        return 'array[' + ','.join(quote(x) for x in v) + ']::uuid[]'
    if isinstance(v, dict):
        return quote(json.dumps(v))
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
        tok = self.headers.get('Authorization', '').removeprefix('Bearer ')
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
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            raw = self.rfile.read(int(self.headers.get('Content-Length', '0')) or 0)
            body = json.loads(raw) if raw else {}
            if u.path.startswith('/rest/v1/rpc/'):
                name = ident(u.path.rsplit('/', 1)[1])
                info = psql("select p.proretset::text||','||p.prorettype::regtype::text from pg_proc p "
                            "where p.proname=%s and p.pronamespace='public'::regnamespace limit 1" % quote(name.strip('"')))
                if not info:
                    return self.send({'code': '42883', 'message': 'no such function'}, 404)
                retset, rtype = info.split(',', 1)
                args = ','.join(ident(k) + '=>' + literal(v) for k, v in body.items())
                call = 'public.%s(%s)' % (name, args)
                if rtype == 'void':
                    psql('select %s' % call, claims)
                    return self.send(None, 204)
                if retset == 'true':
                    out = psql("select coalesce(jsonb_agg(to_jsonb(r)),'[]') from %s r" % call, claims)
                else:
                    out = psql('select to_jsonb(%s)' % call, claims)
                return self.send(json.loads(out) if out else None)
            table = u.path.rsplit('/', 1)[1]
            if table not in TABLES or self.command != 'GET':
                return self.send({'message': 'unsupported'}, 404)
            member = q.pop('team_members.account_id', None)
            where = [ident(k) + '=' + quote(v[3:]) for k, v in q.items() if v.startswith('eq.')]
            cols = [c for c in q.get('select', '*').split(',') if re.fullmatch('[a-z_]+', c)]
            sel = ','.join(ident(c) for c in cols) if cols else '*'
            if table == 'teams':
                sel = """id,name,program_id,(select coalesce(jsonb_agg(jsonb_build_object(
                    'centre_id',tc.centre_id,'centres',jsonb_build_object('name',c.name))),'[]')
                    from team_centres tc join centres c on c.id=tc.centre_id
                    where tc.team_id=teams.id) as team_centres"""
                if member:
                    where.append("exists(select 1 from team_members m where m.team_id=teams.id and m.account_id=" + quote(member[3:]) + ")")
            if table == 'team_members' and 'teams(name)' in q.get('select',''):
                sel += ",(select jsonb_build_object('name',t.name) from teams t where t.id=team_members.team_id) as teams"
            if table == 'family_centres':
                where.append("effective_from <= now() and (effective_to is null or effective_to > now())")
                if q.get('family_id','').startswith('in.('):
                    where.append("family_id in (" + ','.join(quote(x) for x in q['family_id'][4:-1].split(',')) + ")")
            sql = "select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (select %s from %s%s limit %d) r" % (
                sel, ident(table), (' where ' + ' and '.join(where)) if where else '', min(int(q.get('limit', '100')), 100))
            return self.send(json.loads(psql(sql, claims)))
        except PgError as e:
            self.send({'code': e.code, 'message': e.message, 'details': None, 'hint': None}, status_for(e.code, claims is not None))
        except Exception as e:  # never echo internals
            self.send({'code': 'PGRST000', 'message': 'stand-in error'}, 400)


srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
print('postgrest-standin listening on http://127.0.0.1:%d' % srv.server_address[1], flush=True)
srv.serve_forever()

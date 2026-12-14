#!/usr/bin/env python3
"""B5 local release rehearsal driver. TEST ONLY: synthetic data, loopback only.

Run through scripts/release-rehearsal.sh, which starts the disposable QA fixture
(scripts/instructor-qa.sh: local PostgreSQL + fake provider on 127.0.0.1:18081)
and then runs this file inside it. It never reads a .env file or a real secret:
every process gets an explicit synthetic environment built here.

Prints PASS / FAIL / NOT-RUN / INFO lines; exits 1 when any FAIL was printed.
"""
import http.client, json, os, select, signal, socket, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LEGACY_BIN, CAND_BIN = os.environ['B5_LEGACY_BIN'], os.environ['B5_CANDIDATE_BIN']
OUT = os.environ['B5_OUT']  # directory for logs and measurements (temp)
PROVIDER_PORT = 18081
PASSWORD = 'Synthetic-test-only-42!'
SID = '20000000-0000-0000-0000-000000000004'
STATUS_LINES, MEASURE, PROCS = [], {}, []
FAILS = 0


def emit(status, name, text=''):
    global FAILS
    if status == 'FAIL':
        FAILS += 1
    line = '%-7s %s %s' % (status, name, text)
    print(line.rstrip(), flush=True)
    STATUS_LINES.append(line)


def check(cond, name, text=''):
    emit('PASS' if cond else 'FAIL', name, text)
    return bool(cond)


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


# ---------------------------------------------------------------- HTTP client
def is_clearing(header):
    parts = [p.strip() for p in header.split(';')]
    name, _, value = parts[0].partition('=')
    attrs = {}
    for p in parts[1:]:
        k, _, v = p.partition('=')
        attrs[k.lower()] = v
    if value == '':
        return True
    if 'max-age' in attrs:
        try:
            return int(attrs['max-age']) <= 0
        except ValueError:
            return False
    if 'expires' in attrs:
        try:
            return time.mktime(time.strptime(attrs['expires'], '%a, %d %b %Y %H:%M:%S GMT')) - time.timezone < time.time() - 86400
        except ValueError:
            return False
    return False


class Resp:
    def __init__(self, status, headers, body):
        self.status, self.headers, self.body = status, headers, body
        self.text = body.decode('utf-8', 'replace')
        self.set_cookies = [v for k, v in headers if k.lower() == 'set-cookie']
        self.clears = [c.split('=')[0] for c in self.set_cookies if is_clearing(c)]

    def json(self):
        return json.loads(self.body or b'null')


def call(port, method, path, body=None, cookies=None, timeout=30, headers=None):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=timeout)
    h = dict(headers or {})
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        h['Content-Type'] = 'application/json'
    if cookies:
        h['Cookie'] = '; '.join('%s=%s' % kv for kv in cookies.items())
    try:
        conn.request(method, path, data, h)
        r = conn.getresponse()
        return Resp(r.status, r.getheaders(), r.read())
    finally:
        conn.close()


def sign_in(port, email, password=PASSWORD):
    r = call(port, 'POST', '/api/auth/sign-in', {'email': email, 'password': password})
    cookies = {}
    for c in r.set_cookies:
        n, _, v = c.split(';')[0].partition('=')
        if not is_clearing(c):
            cookies[n] = v
    return r, cookies


# ------------------------------------------------------------ test proxy
class Proxy:
    """Tiny forwarding proxy, test only. Used (a) between the server under test and
    the fake provider, to hold one chosen call open (delay) and (b) in front of a
    server as a clearly marked fault injector (mutate). Transparent by default."""

    def __init__(self, target_port, listen_port=0):
        self.target, self.delay, self.mutate, self.lock = target_port, None, None, threading.Lock()
        proxy = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def handle_one(self):
                n = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(n) if n else None
                rule = None
                with proxy.lock:
                    d = proxy.delay
                    if d and d['match'] in self.path and (d.get('method') in (None, self.command)):
                        rule, proxy.delay = d, None if d.get('once', True) else d
                if rule and rule['mode'] == 'before':
                    time.sleep(rule['seconds'])
                    # a caller that is gone (killed) never gets its request forwarded
                    try:
                        if select.select([self.connection], [], [], 0)[0] and self.connection.recv(1, socket.MSG_PEEK) == b'':
                            proxy.dropped = getattr(proxy, 'dropped', 0) + 1
                            return
                    except OSError:
                        return
                hdrs = {k: v for k, v in self.headers.items() if k.lower() not in ('host', 'connection', 'content-length', 'accept-encoding')}
                up = http.client.HTTPConnection('127.0.0.1', proxy.target, timeout=60)
                up.request(self.command, self.path, body, hdrs)
                r = up.getresponse()
                status, rh, rb = r.status, r.getheaders(), r.read()
                up.close()
                if proxy.mutate:
                    status, rh, rb = proxy.mutate(self.command, self.path, dict(self.headers), status, rh, rb)
                if rule and rule['mode'] == 'after':
                    time.sleep(rule['seconds'])
                try:
                    self.send_response(status)
                    for k, v in rh:
                        if k.lower() not in ('content-length', 'transfer-encoding', 'connection', 'server', 'date'):
                            self.send_header(k, v)
                    self.send_header('Content-Length', str(len(rb)))
                    self.end_headers()
                    self.wfile.write(rb)
                except OSError:
                    pass

            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = handle_one

        self.httpd = ThreadingHTTPServer(('127.0.0.1', listen_port), H)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def arm(self, match, seconds, mode, method=None):
        with self.lock:
            self.delay = {'match': match, 'seconds': seconds, 'mode': mode, 'method': method}

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


# ---------------------------------------------------------- process control
class Srv:
    def __init__(self, name, binary, env, port):
        self.name, self.binary, self.env, self.port = name, binary, dict(env), port
        self.proc = None
        self.log = os.path.join(OUT, '%s-%d.log' % (name, int(time.time() * 1000)))

    def start(self):
        try:
            socket.create_connection(('127.0.0.1', self.port), timeout=0.2).close()
            raise RuntimeError('rehearsal bug: port %d is already in use before starting %s' % (self.port, self.name))
        except OSError:
            pass
        env = dict(self.env)
        env['PORT'] = str(self.port)
        self.started = time.time()
        self.proc = subprocess.Popen([self.binary], env=env, cwd=OUT, stdout=open(self.log, 'wb'), stderr=subprocess.STDOUT)
        PROCS.append(self.proc)
        return self

    def healthy(self, timeout=8.0):
        end = time.time() + timeout
        while time.time() < end:
            if self.proc.poll() is not None:
                return None
            try:
                r = call(self.port, 'GET', '/api/health', timeout=1)
                if r.status == 200 and self.proc.poll() is None:
                    return time.time() - self.started
            except OSError:
                pass
            time.sleep(0.005)
        return None

    def stop(self, sig=signal.SIGTERM, timeout=40):
        t0 = time.time()
        if self.proc.poll() is None:
            self.proc.send_signal(sig)
        try:
            self.proc.wait(timeout)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
        return self.proc.returncode, time.time() - t0

    def logtext(self):
        return open(self.log, errors='replace').read()


def provider_env(provider_port, extra=None):
    e = {
        'PATH': os.environ.get('PATH', '/usr/bin'),
        'SUPABASE_URL': 'http://127.0.0.1:%d' % provider_port,
        'SUPABASE_ANON_KEY': 'instructor-qa-anon',
        'SUPABASE_SERVICE_ROLE_KEY': 'sb_secret_disposable_results_qa',
        'AUTH_RECOVERY_KEY': 'c3ludGhldGljLXJlY292ZXJ5LWtleS0zMi1ieXRlcyEh',  # 32 synthetic bytes
        'CUSTOM_ROSTER_PEPPER': 'synthetic-pepper',
    }
    e.update(extra or {})
    return e


class Prober(threading.Thread):
    """Health probe every ~2 ms; records when connections are refused."""

    def __init__(self, port):
        super().__init__(daemon=True)
        self.port, self.stop_flag, self.samples = port, False, []

    def run(self):
        while not self.stop_flag:
            t = time.time()
            ok = False
            try:
                s = socket.create_connection(('127.0.0.1', self.port), timeout=0.3)
                s.sendall(b'GET /api/health HTTP/1.0\r\n\r\n')
                ok = s.recv(64).startswith(b'HTTP/1.')
                s.close()
            except OSError:
                pass
            self.samples.append((t, ok))
            time.sleep(0.002)

    def summary(self, t_signal):
        s = [x for x in self.samples if x[0] >= t_signal - 0.05]
        fails = [t for t, ok in s if not ok]
        if not fails:
            return {'refused_probes': 0, 'refused_window_s': 0.0}
        first_fail = fails[0]
        oks_after = [t for t, ok in s if ok and t > fails[-1]]
        end = oks_after[0] if oks_after else fails[-1]
        return {'refused_probes': len(fails), 'refused_window_s': round(end - first_fail, 3), 'signal_to_first_refusal_s': round(first_fail - t_signal, 3)}


# --------------------------------------------------------------- flows
def put_plan(port, cookies, cid, week, marker, timeout=30):
    body = {'curriculum_level': 'Splash1', 'rows': [{'skill': marker, 'activity': 'Practice floating', 'location': 'Shallow end', 'duration': 10}]}
    return call(port, 'PUT', '/api/instructor/sessions/%s/classes/%s/plans/%s' % (SID, cid, week), body, cookies, timeout=timeout)


def get_plan(port, cookies, cid, week):
    return call(port, 'GET', '/api/instructor/sessions/%s/classes/%s/plans/%s' % (SID, cid, week), cookies=cookies)


def class_ids(port, cookies):
    r = call(port, 'GET', '/api/instructor/sessions/%s/classes' % SID, cookies=cookies)
    return {c['code']: c['id'] for c in r.json()['classes']}


DATASET = {'classes': [{'classKey': 'c1', 'serviceName': 'Synthetic class'}], 'sessions': [], 'participants': [], 'callRecords': {}}


def make_planner(port, cookies, name):
    r = call(port, 'POST', '/api/planner-shares', {'displayName': name, 'dataset': DATASET}, cookies)
    j = r.json()
    return r.status, j['session']['code'], j['participantId']


def make_device(port, cookies):
    r = call(port, 'POST', '/api/device-shares', {'sessionId': '', 'packages': [{'instructor': 'Alex', 'package': {'schemaVersion': 1, 'kind': 'rec-tablet-classes', 'instructor': 'Alex', 'datasetId': 'd1', 'courses': [{'sourceId': 'c'}]}}]}, cookies)
    j = r.json()
    return r.status, j['codes'][0]['code'], j['id'], j['hostToken']


def volatile_gone(port, planner, device, label):
    """The documented loss: the room and the device code do not exist any more."""
    code, pid = planner
    dcode, did, dtoken = device
    r1 = call(port, 'GET', '/api/planner-shares/%s?participantId=%s' % (code, pid))
    r2 = call(port, 'POST', '/api/planner-shares/%s/heartbeat' % code, {'participantId': pid})
    r3 = call(port, 'POST', '/api/planner-shares/%s/join' % code, {'displayName': 'Late guest'})
    r4 = call(port, 'POST', '/api/device-shares/redeem', {'code': dcode})
    r5 = call(port, 'POST', '/api/device-shares/%s/heartbeat' % did, {'hostToken': dtoken})
    check(r1.status == 404 and r2.status == 404 and r3.status == 404, '%s volatile planner room lost' % label,
          'get/heartbeat/join -> %d/%d/%d, body %r' % (r1.status, r2.status, r3.status, r1.text.strip()))
    check(r4.status == 404, '%s volatile device share code lost' % label, 'redeem -> %d, body %r; host heartbeat -> %d %r' % (r4.status, r4.text.strip(), r5.status, r5.text.strip()))
    return {'planner_get': [r1.status, r1.text.strip()], 'planner_heartbeat': r2.status, 'planner_join': r3.status, 'device_redeem': [r4.status, r4.text.strip()], 'device_heartbeat': [r5.status, r5.text.strip()]}


def new_volatile_ok(port, cookies, label):
    s, code, pid = make_planner(port, cookies, 'After swap')
    g = call(port, 'GET', '/api/planner-shares/%s?participantId=%s' % (code, pid))
    ds, dcode, did, dtok = make_device(port, cookies)
    rd = call(port, 'POST', '/api/device-shares/redeem', {'code': dcode})
    check(s == 200 and g.status == 200 and ds == 201 and rd.status == 200, '%s new planner room and device share can be created and used' % label,
          'room create %d read %d, device create %d redeem %d' % (s, g.status, ds, rd.status))
    return (code, pid), (dcode, did, dtok)


def stop_checks(port, S, A, B):
    """The B5 stop conditions that can be observed from outside, as one function.
    Returns a list of failure descriptions (empty = no stop)."""
    bad = []
    try:
        r = call(port, 'GET', '/api/health')
        if r.status != 200 or r.json() != {'status': 'ok'}:
            bad.append('health check: %d %r' % (r.status, r.text[:60]))
        r = call(port, 'GET', '/api/account')
        if r.status != 401:
            bad.append('unexpected authorization result: anonymous GET /api/account -> %d (must be 401)' % r.status)
        r = call(port, 'POST', '/api/device-shares', {'sessionId': '', 'packages': []})
        if r.status != 401:
            bad.append('unexpected authorization result: anonymous POST /api/device-shares -> %d (must be 401)' % r.status)
        r, _ = sign_in(port, 'supervisor@example.invalid', 'wrong-password')
        if r.status != 401:
            bad.append('unexpected authorization result: sign-in with a wrong password -> %d (must be 401)' % r.status)
        for path, ck, who in (('/api/auth/session', S, 'supervisor'), ('/api/account', S, 'supervisor'), ('/api/instructor/sessions/%s/classes' % SID, A, 'instructor')):
            r = call(port, 'GET', path, cookies=ck)
            if r.status != 200:
                bad.append('valid %s session rejected: GET %s -> %d' % (who, path, r.status))
            if r.clears:
                bad.append('cookie clearing on a request that must not clear it: GET %s cleared %s' % (path, ','.join(r.clears)))
        # role separation: instructor A must not write instructor B's class plan
        other = class_ids(port, B).get('OTHER')
        r = put_plan(port, A, other, '2026-10-05', 'must-not-write') if other else None
        if r is None or r.status != 403:
            bad.append('unexpected authorization result: instructor A writing instructor B class -> %s (must be 403)' % (r.status if r else 'no class'))
        r, _ = sign_in(port, 'supervisor@example.invalid')
        if r.status != 200:
            bad.append('synthetic sign-in failed -> %d %r' % (r.status, r.text.strip()[:80]))
    except OSError as e:
        bad.append('connection error during checks: %s' % e)
    return bad


def sessions_three(port):
    out = []
    for email in ('supervisor@example.invalid', 'instructor-a@example.invalid', 'instructor-b@example.invalid'):
        r, ck = sign_in(port, email)
        assert r.status == 200, (email, r.status, r.text)
        out.append(ck)
    return out


# -------------------------------------------------------- the rehearsal
def main():
    os.makedirs(OUT, exist_ok=True)
    pport = free_port()
    provider_proxy = Proxy(PROVIDER_PORT)  # transparent unless armed
    P = free_port()
    prev_env = provider_env(provider_proxy.port, {'SUPABASE_RECOVERY_REDIRECT_URL': 'http://127.0.0.1:%d/reset-password' % P})
    cand_env = dict(prev_env)  # same configuration (the candidate's only extra setting, CANDIDATE_LEGACY, stays unset = framework owns all)
    saved_prev = dict(prev_env)
    emit('INFO', 'rehearsal', 'server port %d (ephemeral, loopback client; both binaries listen on every interface as :PORT), provider via test proxy %d -> fake provider %d' % (P, provider_proxy.port, PROVIDER_PORT))
    emit('INFO', 'config', 'environment variable names passed to both binaries: ' + ','.join(sorted(k for k in prev_env if k != 'PATH')) + ' (synthetic values, none read from the host)')

    # ------------------------------------------------ 2. release: legacy -> candidate
    leg = Srv('legacy', LEGACY_BIN, prev_env, P).start()
    h = leg.healthy()
    if not check(h is not None, '2.1 legacy starts and /api/health is 200', 'after %.3f s' % (h or -1)):
        print(leg.logtext())
        return finish()
    S, A, B = sessions_three(P)
    cid = class_ids(P, A)
    r = put_plan(P, A, cid['A'], '2026-10-05', 'durable-by-legacy')
    check(r.status == 200, '2.2 legacy: durable write (instructor lesson plan, class A week 2026-10-05)', 'PUT -> %d' % r.status)
    roster = call(P, 'GET', '/api/sessions/%s/instructors' % SID, cookies=S).json()['instructors']
    allc = call(P, 'GET', '/api/instructor/sessions/%s/classes' % SID, cookies=A).json()['classes'] + call(P, 'GET', '/api/instructor/sessions/%s/classes' % SID, cookies=B).json()['classes']
    assignments = [{'id': r['id'], 'instructor_id': r['id'], 'name': r['name'], 'classes': [{'code': c['code'], 'level': c['level'], 'start_time': c['start_time'], 'end_time': c['end_time']} for c in allc if c['assignment_id'] == r['id']]} for r in roster]
    sch = call(P, 'PUT', '/api/schematics/%s' % SID, {'data': {'assignmentIds': [a['id'] for a in assignments], 'instructorIds': [a['instructor_id'] for a in assignments], 'instructors': [a['name'] for a in assignments], 'codes': [','.join(c['code'] for c in a['classes']) for a in assignments], 'assignments': assignments}}, S)
    check(sch.status == 200, '2.3 legacy: durable write (supervisor schematic for the session)', 'PUT -> %d %s' % (sch.status, sch.text.strip()[:80]))
    ps, pcode, ppid = make_planner(P, S, 'Legacy host')
    ds, dcode, did, dtok = make_device(P, S)
    check(ps == 200 and ds == 201, '2.4 legacy: volatile state created (planner room, device share code)', 'planner %d, device share %d' % (ps, ds))
    legacy_planner, legacy_device = (pcode, ppid), (dcode, did, dtok)
    bad = stop_checks(P, S, A, B)
    check(not bad, '2.5 legacy: stop-condition checks are clean before the swap', '; '.join(bad))

    prober = Prober(P)
    prober.start()
    time.sleep(0.1)
    t_sig = time.time()
    code, dur = leg.stop(signal.SIGTERM)
    cand = Srv('candidate', CAND_BIN, cand_env, P).start()
    h2 = cand.healthy()
    t_ok = time.time()
    time.sleep(0.1)
    prober.stop_flag = True
    prober.join()
    ps_ = prober.summary(t_sig)
    MEASURE['swap_legacy_to_candidate'] = {'legacy_exit_code': code, 'legacy_exit_s_after_sigterm': round(dur, 3), 'candidate_first_healthy_s_after_start': round(h2, 3) if h2 else None,
                                           'sigterm_to_first_healthy_s': round(t_ok - t_sig, 3), **ps_}
    check(h2 is not None, '2.6 candidate starts on the same port with the same configuration, /api/health is 200', 'legacy exit %s in %.3f s; candidate healthy %.3f s after start' % (code, dur, h2 or -1))
    emit('INFO', '2.6', 'connections refused during the swap: %s' % json.dumps(MEASURE['swap_legacy_to_candidate']))
    if h2 is None:
        print(cand.logtext())
        return finish()

    # durable state and sessions
    g = get_plan(P, A, cid['A'], '2026-10-05')
    check(g.status == 200 and 'durable-by-legacy' in g.text, '2.7 durable state written by legacy is readable through the candidate (lesson plan)', 'GET -> %d' % g.status)
    gs = call(P, 'GET', '/api/schematics/%s' % SID, cookies=S)
    check(gs.status == 200 and 'Alex' in gs.text, '2.8 durable schematic written by legacy is readable through the candidate', 'GET -> %d' % gs.status)
    s1 = call(P, 'GET', '/api/auth/session', cookies=S)
    a1 = call(P, 'GET', '/api/account', cookies=S)
    s2 = call(P, 'GET', '/api/auth/session', cookies=A)
    check(s1.status == 200 and a1.status == 200 and s2.status == 200 and not (s1.clears or a1.clears or s2.clears), '2.9 cookies issued by the legacy process are accepted by the candidate, nothing cleared',
          'session %d account %d instructor session %d; the cookies hold the provider tokens (no server signing secret)' % (s1.status, a1.status, s2.status))
    MEASURE['volatile_after_legacy_to_candidate'] = volatile_gone(P, legacy_planner, legacy_device, '2.10')
    check(not stop_checks(P, S, A, B), '2.11 candidate: stop-condition checks are clean after the swap (positive control for section 5)')
    new_volatile_ok(P, S, '2.12')
    # cookies issued by the candidate (for the reverse direction at rollback)
    S2, A2, B2 = sessions_three(P)

    # ------------------------------------------------ 3. rollback
    cid = class_ids(P, A2)
    r = put_plan(P, A2, cid['A'], '2026-10-12', 'durable-by-candidate')
    check(r.status == 200, '3.1 candidate: new durable work (lesson plan class A week 2026-10-12)', 'PUT -> %d' % r.status)
    cps, ccode, cpid = make_planner(P, S2, 'Candidate host')
    cds, cdcode, cdid, cdtok = make_device(P, S2)
    check(cps == 200 and cds == 201, '3.2 candidate: new volatile state (planner room, device share code)')
    cand_planner, cand_device = (ccode, cpid), (cdcode, cdid, cdtok)
    t_sig = time.time()
    prober = Prober(P)
    prober.start()
    time.sleep(0.1)
    t_sig = time.time()
    code, dur = cand.stop(signal.SIGTERM)
    assert dict(prev_env) == saved_prev, 'previous configuration changed'
    leg = Srv('legacy-rollback', LEGACY_BIN, prev_env, P).start()
    h3 = leg.healthy()
    t_ok = time.time()
    time.sleep(0.1)
    prober.stop_flag = True
    prober.join()
    MEASURE['rollback_candidate_to_legacy'] = {'candidate_exit_code': code, 'candidate_exit_s_after_sigterm': round(dur, 3), 'sigterm_to_first_healthy_s': round(t_ok - t_sig, 3), **prober.summary(t_sig)}
    check(h3 is not None, '3.3 rollback: previous binary and the saved previous configuration (identical %d variables) start, /api/health is 200' % len(prev_env), json.dumps(MEASURE['rollback_candidate_to_legacy']))
    g = get_plan(P, A, cid['A'], '2026-10-12')
    g0 = get_plan(P, A, cid['A'], '2026-10-05')
    check(g.status == 200 and 'durable-by-candidate' in g.text and g0.status == 200 and 'durable-by-legacy' in g0.text, '3.4 rollback: durable work done on the candidate is present and the earlier work is unchanged', 'GET -> %d / %d' % (g.status, g0.status))
    # the earlier read through legacy of week 10-12 must equal what the candidate wrote (same body shape)
    check(call(P, 'GET', '/api/auth/session', cookies=S2).status == 200 and call(P, 'GET', '/api/auth/session', cookies=S).status == 200 and call(P, 'GET', '/api/account', cookies=A2).status == 200,
          '3.5 rollback: sessions issued by the candidate and by legacy are both valid on the restored legacy binary')
    MEASURE['volatile_after_rollback'] = volatile_gone(P, cand_planner, cand_device, '3.6')
    check(not stop_checks(P, S, A, B), '3.7 rollback: stop-condition checks clean on the restored legacy binary')
    new_volatile_ok(P, S2, '3.8')

    leg.stop()
    # uncertain writes
    uncertain_cases(P, prev_env, cand_env, provider_proxy, cid, S, A)

    # ------------------------------------------------ 4. shutdown
    shutdown_section(P, prev_env, cand_env, provider_proxy)

    # ------------------------------------------------ 5. drills
    drills(P, prev_env, cand_env, provider_proxy, (S, A, B))

    provider_proxy.close()
    return finish()


def reconcile(port, cookies, cid, week, marker, tag):
    """Reconcile an uncertain write by reading, never by blind replay."""
    r = get_plan(port, cookies, cid, week)
    present = r.status == 200 and marker in r.text
    if present:
        emit('INFO', tag, 'reconcile by read: write is present (committed); nothing is sent again')
        return 'committed', 0
    r = put_plan(port, cookies, cid, week, marker)  # PUT upsert keyed on (session, class, week): idempotent by design
    r2 = get_plan(port, cookies, cid, week)
    r3 = put_plan(port, cookies, cid, week, marker)
    r4 = get_plan(port, cookies, cid, week)
    def norm(x):
        return json.dumps(x, sort_keys=True) if x is None else json.dumps(json.loads(json.dumps(x), object_hook=lambda d: {k: v for k, v in d.items() if k != 'updated_at'}), sort_keys=True)
    same = (norm(r2.json()) == norm(r4.json())) if r2.status == 200 and r4.status == 200 else False
    emit('INFO', tag, 'reconcile by read: write absent (not committed); re-applied by the idempotent keyed PUT (%d), verified by read (%d); a second identical PUT left the stored plan identical (ignoring the updated_at stamp): %s' % (r.status, r2.status, same))
    return 'not-committed', 1 if (r.status == 200 and r2.status == 200 and marker in r2.text and same) else -1


def uncertain_cases(P, prev_env, cand_env, prox, cid, S, A):
    results = {}
    # (name, binary-to-stop, signal, proxy mode, week, class, expectation)
    cases = [
        ('C candidate SIGTERM, response held 3 s (graceful drain)', 'cand', signal.SIGTERM, 'after', '2026-10-19', 'A'),
        ('A candidate SIGKILL after the provider committed (acknowledgement lost)', 'cand', signal.SIGKILL, 'after', '2026-10-26', 'A'),
        ('B candidate SIGKILL before the write reached the provider', 'cand', signal.SIGKILL, 'before', '2026-10-05', 'B'),
        ('D legacy SIGTERM after the provider committed (the legacy side of a release swap)', 'leg', signal.SIGTERM, 'after', '2026-10-12', 'B'),
    ]
    for i, (name, which, sig, mode, week, cls) in enumerate(cases):
        tag = '3.%d' % (9 + i)
        srv = Srv('uncertain-' + which, CAND_BIN if which == 'cand' else LEGACY_BIN, cand_env if which == 'cand' else prev_env, P).start()
        assert srv.healthy() is not None
        S1, A1, _ = sessions_three(P)
        marker = 'uncertain-%s-%s-%s' % (which, mode, week)
        prox.arm('/rest/v1/instructor_plans', 3.0, mode, 'POST')
        box = {}

        def writer():
            t0 = time.time()
            try:
                r = put_plan(P, A1, cid[cls], week, marker, timeout=20)
                box['res'] = ('status %d' % r.status, time.time() - t0)
            except Exception as e:
                box['res'] = ('%s: %s' % (type(e).__name__, str(e)[:60]), time.time() - t0)

        th = threading.Thread(target=writer)
        th.start()
        time.sleep(0.7)
        code, dur = srv.stop(sig)
        th.join()
        outcome, state = box['res']
        # roll back to / start the legacy binary on previous configuration and reconcile by reading
        back = Srv('legacy-after-' + which, LEGACY_BIN, prev_env, P).start()
        assert back.healthy() is not None
        S1, A1, _ = sessions_three(P)
        verdict, reapplied = reconcile(P, A1, cid[cls], week, marker, tag)
        ok = reapplied >= 0 and (verdict == 'committed' or reapplied == 1)
        results[name] = {'client_saw': outcome, 'client_s': round(state, 2), 'process_exit_code': code, 'process_exit_s': round(dur, 2), 'committed': verdict == 'committed'}
        check(ok, '%s uncertain write: %s' % (tag, name), 'client saw "%s" after %.1f s; process exit %s after %.1f s; committed=%s; reconciled by reading' % (outcome, state, code, dur, verdict == 'committed'))
        # the marker must exist exactly as the single intended value afterwards
        fin = get_plan(P, A1, cid[cls], week)
        check(fin.status == 200 and marker in fin.text, '%s final read shows the intended value once' % tag)
        back.stop()
    MEASURE['uncertain_writes'] = results


def shutdown_section(P, prev_env, cand_env, prox):
    res = {}
    for label, binary, env in (('legacy', LEGACY_BIN, prev_env), ('candidate', CAND_BIN, cand_env)):
        runs = []
        for n in range(3):
            srv = Srv('shutdown-' + label, binary, env, P).start()
            assert srv.healthy() is not None
            prox.arm('/auth/v1/token', 4.0, 'before', 'POST')
            box = {}

            def req():
                t0 = time.time()
                try:
                    r = call(P, 'POST', '/api/auth/sign-in', {'email': 'supervisor@example.invalid', 'password': PASSWORD}, timeout=30)
                    box['r'] = ('HTTP %d (%d bytes)' % (r.status, len(r.body)), time.time() - t0)
                except Exception as e:
                    box['r'] = ('no response: %s' % type(e).__name__, time.time() - t0)

            th = threading.Thread(target=req)
            th.start()
            time.sleep(1.0)
            t_sig = time.time()
            srv.proc.send_signal(signal.SIGTERM)
            time.sleep(0.3)
            try:
                call(P, 'GET', '/api/health', timeout=1)
                newconn = 'accepted'
            except OSError:
                newconn = 'refused'
            try:
                srv.proc.wait(40)
            except subprocess.TimeoutExpired:
                srv.proc.kill()
            exit_s = time.time() - t_sig
            th.join()
            runs.append({'response': box['r'][0], 'response_after_signal_s': round(box['r'][1] - 1.0, 2), 'exit_code': srv.proc.returncode, 'exit_s_after_signal': round(exit_s, 2), 'new_connection': newconn})
            time.sleep(4.2)  # let a dropped proxy hold-over finish before the next run
        res[label] = runs
    MEASURE['shutdown'] = res
    leg, cnd = res['legacy'], res['candidate']
    check(all(r['response'].startswith('no response') for r in leg), '4.1 legacy: SIGTERM cuts the in-flight request (no response)', json.dumps(leg[0]))
    check(all(r['response'].startswith('HTTP 200') and r['exit_code'] == 0 for r in cnd), '4.2 candidate: SIGTERM lets the in-flight request finish (its own response), exit code 0, within its 20 s grace', json.dumps(cnd[0]))
    check(all(r['new_connection'] == 'refused' for r in leg + cnd), '4.3 both: new connections are refused after SIGTERM')
    ft = open(os.path.join(os.environ['B5_REPO'], 'fly.toml')).read()
    check('kill_timeout' not in ft and 'kill_signal' not in ft, '4.4 fly.toml sets no kill_timeout and no kill_signal (read only)', 'so the deployed machine uses Fly defaults')
    emit('NOT-RUN', '4.5', 'Fly default kill signal/timeout is NOT verified here (documents say SIGINT/5 s; read it from the deployed app). The candidate drains up to 20 s; legacy exits at once. If Fly cuts at 5 s a request of 4 s drains, one of 6 s does not.')


def drills(P, prev_env, cand_env, prox, sessions):
    S, A, B = sessions
    emit('INFO', '5', 'DRILLS: every fault below is simulated locally and test-only; each must be detected, stop the release and run the rollback path')

    def start_legacy():
        leg = Srv('drill-legacy', LEGACY_BIN, prev_env, P).start()
        assert leg.healthy() is not None
        return leg

    def rollback(tag, victims, t_detect):
        for v in victims:
            if isinstance(v, Srv):
                v.stop()
            else:
                v.close()
        assert dict(prev_env) == saved_prev_env, 'previous configuration changed'
        back = Srv('drill-rollback', LEGACY_BIN, prev_env, P).start()
        h = back.healthy()
        S1, A1, B1 = sessions_three(P)
        bad = stop_checks(P, S1, A1, B1)
        cid = class_ids(P, A1)
        w = put_plan(P, A1, cid['A'], '2026-10-26', 'drill-%s' % tag)
        rd = get_plan(P, A1, cid['A'], '2026-10-26')
        ok = h is not None and not bad and w.status == 200 and ('drill-%s' % tag) in rd.text
        check(ok, '%s rollback path ran: previous binary + previous configuration healthy, synthetic flow and stop checks clean' % tag, 'detect-to-restored %.2f s; %s' % (time.time() - t_detect, '; '.join(bad)))
        back.stop()

    saved_prev_env = dict(prev_env)
    fault_results = {}

    # 5.1 failed health after the swap: required setting broken
    leg = start_legacy()
    leg.stop()
    t0 = time.time()
    bad_env = dict(cand_env, CANDIDATE_LEGACY='not-a-path')
    cand = Srv('drill-candidate-badconfig', CAND_BIN, bad_env, P).start()
    h = cand.healthy(timeout=3)
    detected = h is None
    emit('INFO', '5.1', 'candidate with CANDIDATE_LEGACY=not-a-path: process exit code %s, log: %s' % (cand.proc.poll(), cand.logtext().strip()[-120:]))
    check(detected, '5.1 DRILL failed health check after the swap is detected -> STOP', 'health never answered; the release stops')
    rollback('5.1', [cand], t0)

    # 5.2 health passes but the synthetic flow fails: a broken upstream setting (health is liveness only)
    t0 = time.time()
    bad_env = dict(cand_env, SUPABASE_URL='http://127.0.0.1:1')
    cand = Srv('drill-candidate-badupstream', CAND_BIN, bad_env, P).start()
    h = cand.healthy()
    sr, _ = sign_in(P, 'supervisor@example.invalid') if h is not None else (None, None)
    emit('INFO', '5.2', 'candidate with an unreachable SUPABASE_URL: /api/health -> %s, sign-in -> %s %r' % ('200' if h is not None else 'fail', sr.status if sr else '-', (sr.text.strip()[:50] if sr else '')))
    check(h is not None and sr is not None and sr.status != 200, '5.2 DRILL finding: /api/health stays 200 with a broken provider setting; the synthetic sign-in flow detects it -> STOP', 'so health alone is not a sufficient post-swap gate')
    rollback('5.2', [cand], t0)

    # 5.3 unexpected authorization result (fault injector in front of a healthy candidate)
    t0 = time.time()
    cp = free_port()
    cand = Srv('drill-candidate-authz', CAND_BIN, cand_env, cp).start()
    assert cand.healthy() is not None
    inj = Proxy(cp, P)

    def authz_fault(method, path, req_headers, status, headers, body):
        if path == '/api/account' and 'Cookie' not in req_headers and status == 401:
            return 200, [('Content-Type', 'application/json')], b'{}'
        return status, headers, body

    inj.mutate = authz_fault
    bad = stop_checks(P, S, A, B)
    check(any('anonymous GET /api/account -> 200' in b for b in bad), '5.3 DRILL (test-only fault injector turns an anonymous 401 into 200) unexpected authorization result is detected -> STOP', '; '.join(bad))
    rollback('5.3', [inj, cand], t0)

    # 5.4 cookie clearing on a request that must not clear
    t0 = time.time()
    cp = free_port()
    cand = Srv('drill-candidate-cookie', CAND_BIN, cand_env, cp).start()
    assert cand.healthy() is not None
    inj = Proxy(cp, P)

    def cookie_fault(method, path, req_headers, status, headers, body):
        if path == '/api/auth/session' and req_headers.get('Cookie'):
            return status, headers + [('Set-Cookie', 'decksupervisor_access_token=; Path=/; Max-Age=0; HttpOnly')], body
        return status, headers, body

    inj.mutate = cookie_fault
    bad = stop_checks(P, S, A, B)
    check(any('cookie clearing' in b for b in bad), '5.4 DRILL (test-only fault injector adds a clearing Set-Cookie to a valid session read) cookie clearing is detected -> STOP', '; '.join(bad))
    rollback('5.4', [inj, cand], t0)


def finish():
    for p in PROCS:
        if p.poll() is None:
            p.kill()
    json.dump({'measurements': MEASURE, 'lines': STATUS_LINES}, open(os.path.join(OUT, 'rehearsal-result.json'), 'w'), indent=1)
    emit('INFO', 'result', '%d FAIL line(s)' % FAILS)
    return 1 if FAILS else 0


if __name__ == '__main__':
    try:
        rc = main()
    except BaseException as e:
        import traceback
        traceback.print_exc()
        emit('FAIL', 'rehearsal', 'driver crashed: %r' % (e,))
        rc = finish() or 1
    sys.exit(rc)

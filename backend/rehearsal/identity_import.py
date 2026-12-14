#!/usr/bin/env python3
"""Identity importer driver (M5-8 rehearsal). Python 3 standard library plus the psql client only.

Reads an explicit links file (CSV), validates it, and calls the schema's importer functions
begin_identity_import / import_staff_link / finish_identity_import AS service_role (SET ROLE, so
no superuser bypass: the session proves it is a non-superuser before the first row).

Matching is by stable id only: provider + subject = account id, exactly as the file says. The
driver never looks at names or emails and never reads the old database. The schema decides
(applied / unchanged / held:<reason>) and is the only writer.

Resumable and idempotent: the run digest is the SHA-256 of the input bytes. begin_identity_import
resumes the open run of the same digest (so a driver that was killed and lost its state file finds
its run again) and refuses a different digest while a run is open; --abandon-running abandons the
open run first (explicit, audited by the schema; nothing it applied is undone). The state file
(run id, digest, rows done) is only a progress note, never needed for correctness. Rows already
linked answer 'unchanged', held rows answer with their open hold's reason without a second hold
row, so a rerun converges and a replay changes nothing. After the rows, the baseline step
(import_account_baselines) gives every account in Auth its profile and Instructor role, in
batches; finish_identity_import refuses to complete the run before that step is done.

Input columns (Q3): staff_ref, display_name, employment_status, provider, subject, account_id,
verified_at. A row that fails validation is rejected here, counted, and never sent.

Exit codes: 0 complete; 2 usage or unsafe target; 3 database error (run closed as interrupted);
75 abrupt stop requested with --stop-after (no cleanup on purpose: simulates a kill).
"""
import argparse
import csv
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime

COLUMNS = ["staff_ref", "display_name", "employment_status", "provider", "subject", "account_id", "verified_at"]
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")
END = "@@END@@"


def die(code, msg):
    sys.stderr.write("identity_import: %s\n" % msg)
    sys.exit(code)


def clean_env():
    # Same idea as scripts/db-build.sh: only the explicit flags decide the target.
    return {k: v for k, v in os.environ.items() if not k.startswith("PG")}


class Psql:
    """One long-lived psql session. Statements go in on stdin, answers are read up to a marker."""

    def __init__(self, host, port, dbname, user="postgres"):
        self.proc = subprocess.Popen(
            ["psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-h", host, "-p", str(port), "-U", user, "-d", dbname],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, bufsize=1, env=clean_env())

    def run(self, sql):
        try:
            self.proc.stdin.write(sql.rstrip().rstrip(";") + ";\n\\echo " + END + "\n")
            self.proc.stdin.flush()
        except BrokenPipeError:
            pass
        lines = []
        while True:
            line = self.proc.stdout.readline()
            if line == "":
                raise RuntimeError("psql ended: " + " | ".join(lines)[:400])
            line = line.rstrip("\n")
            if line == END:
                return lines
            lines.append(line)

    def close(self):
        try:
            self.proc.stdin.close()
        except Exception:
            pass
        try:
            self.proc.wait(timeout=10)
        except Exception:
            self.proc.kill()


def lit(value):
    return "'" + str(value).replace("'", "''") + "'"


def validate_row(raw):
    """Return (clean_row, None) or (None, reason). No database access."""
    r = {k: (raw.get(k) or "").strip() for k in COLUMNS}
    if not (1 <= len(r["staff_ref"]) <= 64) or CTRL_RE.search(r["staff_ref"]):
        return None, "bad staff_ref"
    if not (1 <= len(r["display_name"]) <= 100) or CTRL_RE.search(r["display_name"]):
        return None, "bad display_name"
    if r["employment_status"] not in ("full_time", "part_time"):
        return None, "bad employment_status"
    if not re.match(r"^[a-z_]{2,30}$", r["provider"]):
        return None, "bad provider"
    if not (1 <= len(r["subject"]) <= 200) or CTRL_RE.search(r["subject"]):
        return None, "bad subject"
    if not UUID_RE.match(r["account_id"]):
        return None, "bad account_id"
    r["account_id"] = r["account_id"].lower()
    try:
        ts = datetime.fromisoformat(r["verified_at"].replace("Z", "+00:00"))
    except ValueError:
        return None, "bad verified_at"
    if ts.tzinfo is None:
        return None, "verified_at needs a time zone"
    r["verified_at"] = ts.isoformat()
    return r, None


def read_links(path):
    with open(path, "rb") as fh:
        data = fh.read()
    digest = hashlib.sha256(data).hexdigest()
    text = data.decode("utf-8")
    reader = csv.DictReader(text.splitlines())
    if reader.fieldnames != COLUMNS:
        die(2, "links file header must be exactly: " + ",".join(COLUMNS))
    valid, rejected = [], []
    for n, raw in enumerate(reader, start=2):
        row, why = validate_row(raw)
        if row is None:
            rejected.append((n, why))  # line number and reason only: never the row's content
        else:
            valid.append(row)
    return digest, valid, rejected


def write_state(path, state):
    tmp = path + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(state, fh)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--host", required=True, help="unix socket directory (absolute path)")
    ap.add_argument("--port", required=True, type=int)
    ap.add_argument("--dbname", required=True)
    ap.add_argument("--links", required=True)
    ap.add_argument("--state-file", required=True)
    ap.add_argument("--summary-json")
    ap.add_argument("--abandon-running", action="store_true",
                    help="abandon an open run of ANOTHER input before beginning (explicit; the schema audits it)")
    ap.add_argument("--stop-after", type=int, help="exit abruptly (75) after this many valid rows, without closing the run")
    ap.add_argument("--row-delay", type=float, default=0.0, help="seconds to wait after each row (lets a test kill the process mid-run)")
    ap.add_argument("--negative-control-variant", choices=["email-match"],
                    help="NEGATIVE CONTROL ONLY: resolve the account by e-mail derived from the display name")
    a = ap.parse_args()

    if not a.host.startswith("/"):
        die(2, "host must be a unix socket directory")
    if a.port == 5432:
        die(2, "port 5432 refused")
    if not re.match(r"^swimtest_[A-Za-z0-9_]+$", a.dbname):
        die(2, "database name must start with swimtest_")

    digest, rows, rejected = read_links(a.links)
    counts = {"rows_read": len(rows) + len(rejected), "rejected_invalid": len(rejected), "rows_sent": 0,
              "applied": 0, "unchanged": 0, "held": 0}

    db = Psql(a.host, a.port, a.dbname)
    lookup = Psql(a.host, a.port, a.dbname) if a.negative_control_variant else None
    try:
        db.run("set role service_role")
        who = db.run("select current_user || ':' || (select rolsuper::text from pg_roles where rolname = current_user)")
        if who != ["service_role:false"]:
            die(2, "not running as a non-superuser service_role: %r" % who)

        prev = None
        if os.path.exists(a.state_file):
            try:
                with open(a.state_file) as fh:
                    prev = json.load(fh)
            except ValueError:
                prev = None  # a torn or missing state file changes nothing: the schema knows the open run

        try:
            run = db.run("select public.begin_identity_import(%s)" % lit(digest))[0]
        except RuntimeError as exc:
            if "still open" not in str(exc):
                raise
            if not a.abandon_running:
                die(3, "another import run is still open for a different input; resume it with that input "
                       "or rerun with --abandon-running")
            db.close()
            db = Psql(a.host, a.port, a.dbname)
            db.run("set role service_role")
            abandoned = db.run("select public.abandon_identity_import()")[0]
            sys.stderr.write("identity_import: abandoned open run %s\n" % abandoned)
            run = db.run("select public.begin_identity_import(%s)" % lit(digest))[0]
        if prev and prev.get("run") == run and prev.get("status") == "running":
            sys.stderr.write("identity_import: resuming run after %d rows\n" % int(prev.get("done", 0)))
        state = {"run": run, "digest": digest, "status": "running", "done": 0, "total": len(rows)}
        write_state(a.state_file, state)

        for i, r in enumerate(rows, start=1):
            account_id, subject = r["account_id"], r["subject"]
            if a.negative_control_variant == "email-match":
                slug = ".".join(re.sub(r"[^a-z0-9 ]", "", r["display_name"].lower()).split())
                found = lookup.run("select id from auth.users where lower(email) = %s order by created_at limit 1"
                                   % lit(slug + "@example.test"))
                account_id = found[0] if found else "00000000-0000-0000-0000-000000000000"
                subject = account_id
            try:
                out = db.run(
                    "select public.import_staff_link(%s::uuid, %s, %s, %s, %s, %s, %s::uuid, %s::timestamptz)"
                    % (lit(run), lit(r["staff_ref"]), lit(r["display_name"]), lit(r["employment_status"]),
                       lit(r["provider"]), lit(subject), lit(account_id), lit(r["verified_at"])))
            except RuntimeError as exc:
                sys.stderr.write("identity_import: database error on row %d: %s\n" % (i, exc))
                counts["failed_row"] = i
                try:
                    closer = Psql(a.host, a.port, a.dbname)
                    closer.run("set role service_role")
                    closer.run("select public.finish_identity_import(%s::uuid, 'interrupted', %s::jsonb)" % (lit(run), lit(json.dumps({"rows_done": i - 1}))))
                    closer.close()
                except Exception:
                    pass
                state.update(status="interrupted", done=i - 1)
                write_state(a.state_file, state)
                if a.summary_json:
                    with open(a.summary_json, "w") as fh:
                        json.dump(counts, fh, sort_keys=True)
                sys.exit(3)
            result = out[0] if out else ""
            counts["rows_sent"] += 1
            if result == "applied" or result == "unchanged":
                counts[result] += 1
            elif result.startswith("held:"):
                counts["held"] += 1
                key = "held_" + result[5:]
                counts[key] = counts.get(key, 0) + 1
            else:
                die(3, "unexpected importer answer on row %d" % i)
            state["done"] = i
            write_state(a.state_file, state)
            if a.stop_after is not None and i >= a.stop_after:
                sys.stderr.write("identity_import: --stop-after %d: exiting abruptly, run left open\n" % i)
                sys.stderr.flush()
                os._exit(75)
            if a.row_delay:
                time.sleep(a.row_delay)

        while True:
            step = json.loads(db.run("select public.import_account_baselines(%s::uuid, 500)" % lit(run))[0])
            if step["done"]:
                break
        counts["baseline_accounts"] = step["totals"]["accounts"]
        counts["baseline_profiles_created"] = step["totals"]["profiles_created"]
        counts["baseline_roles_created"] = step["totals"]["roles_created"]
        db.run("select public.finish_identity_import(%s::uuid, 'complete', %s::jsonb)" % (lit(run), lit(json.dumps(counts))))
        state.update(status="complete")
        write_state(a.state_file, state)
        if a.summary_json:
            with open(a.summary_json, "w") as fh:
                json.dump(counts, fh, sort_keys=True)
        print(json.dumps(counts, sort_keys=True))
    finally:
        db.close()
        if lookup:
            lookup.close()


if __name__ == "__main__":
    main()

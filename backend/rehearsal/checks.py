#!/usr/bin/env python3
"""Assertions of the identity-only rehearsal (M5-8). Python 3 standard library plus psql/pg_dump.

  checks.py new    ...   assertions over the NEW databases after import, interruption, rerun, replay
  checks.py legacy ...   pause writes / switch back on the OLD database, with new work present

Every check prints one labelled line:
  PASS     <label>
  FAIL     <label>: <detail>
  SKIPPED (table not built yet)  <label>      (counted separately; a skip is never a pass)
  FINDING  <label>: <detail>                 (a gap in the schema/importer worth a change; not a failure)
Exit code 1 if any FAIL, else 0. Connections are unix sockets only (explicit --host directory).
"""
import argparse
import json
import os
import re
import subprocess
import sys

ACC = lambda n: "00000000-0000-4000-8000-%012d" % n
counts = {"PASS": 0, "FAIL": 0, "SKIPPED": 0, "FINDING": 0}


def emit(kind, label, detail=""):
    counts[kind] += 1
    if kind == "SKIPPED":
        print("SKIPPED (table not built yet)  %s" % label)
    elif kind == "PASS":
        print("PASS     %s" % label)
    else:
        print("%-8s %s%s" % (kind, label, (": " + detail) if detail else ""))
    sys.stdout.flush()


def check(cond, label, detail=""):
    emit("PASS" if cond else "FAIL", label, "" if cond else detail)
    return bool(cond)


def clean_env():
    return {k: v for k, v in os.environ.items() if not k.startswith("PG")}


class Db:
    def __init__(self, host, port, name):
        self.host, self.port, self.name = host, str(port), name
        if not host.startswith("/") or self.port == "5432":
            raise SystemExit("unix socket directory and a port other than 5432 are required")

    def _base(self, cmd="psql"):
        return [cmd, "-X", "-h", self.host, "-p", self.port, "-U", "postgres", "-d", self.name]

    def run(self, sql, check_rc=True, stdin=None):
        p = subprocess.run(self._base() + ["-At", "-F", "|", "-v", "ON_ERROR_STOP=1", "-c", sql],
                           capture_output=True, text=True, env=clean_env(), input=stdin)
        if check_rc and p.returncode != 0:
            raise RuntimeError("psql failed: " + p.stderr.strip()[:300])
        return p

    def q(self, sql):
        out = self.run(sql).stdout.strip("\n")
        return [line.split("|") for line in out.split("\n")] if out else []

    def scalar(self, sql):
        rows = self.q(sql)
        return rows[0][0] if rows else None

    def script(self, text):
        """Run a multi-statement script in one session; returns (rc, combined output)."""
        p = subprocess.run(self._base() + ["-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                           capture_output=True, text=True, env=clean_env(), input=text)
        return p.returncode, (p.stdout + p.stderr)

    def file_out(self, path):
        p = subprocess.run(self._base() + ["-At", "-v", "ON_ERROR_STOP=1", "-f", path],
                           capture_output=True, text=True, env=clean_env())
        if p.returncode != 0:
            raise RuntimeError("psql failed: " + p.stderr.strip()[:300])
        return p.stdout

    def dump(self):
        p = subprocess.run(["pg_dump", "-h", self.host, "-p", self.port, "-U", "postgres", "-d", self.name,
                            "--no-owner"], capture_output=True, text=True, env=clean_env())
        if p.returncode != 0:
            raise RuntimeError("pg_dump failed: " + p.stderr.strip()[:300])
        return canonical_dump(p.stdout)


def canonical_dump(text):
    """pg_dump 17+/18 writes a random \\restrict / \\unrestrict token on every run: drop those two lines."""
    return re.sub(r"^\\(?:un)?restrict [^\n]*\n", "", text, flags=re.M)


def load_json(path):
    with open(path) as fh:
        return json.load(fh)


def read(path):
    with open(path) as fh:
        return fh.read()


# ---------------------------------------------------------------------------------------------------
# NEW database checks
# ---------------------------------------------------------------------------------------------------
INSTRUCTOR_ONLY_TABLES = [  # identity-block tables that must be empty after the import
    "teams", "team_centres", "team_members", "team_invites", "staff_roles", "management_scopes",
    "supervisor_designations", "staff_regular_lists", "password_recovery_grants",
]
LATER_BLOCK_TABLES = [  # tables of later blocks (M5-3..M5-6): zero rows when they exist, else a skip
    "sessions", "classes", "session_instructors", "shifts", "meetings", "duties", "coverage_requests",
    "coverage_meetings", "coverage_events", "schematics", "request_assignments", "lesson_plans",
    "enrolments", "enrolment_aliases", "custom_roster_groups", "custom_roster_group_classes",
    "custom_roster_members", "roster_class_level_edits", "roster_enrolment_level_edits",
    "print_baselines", "print_updates", "session_notes", "result_datasets", "result_courses",
    "result_enrollments", "result_grants", "result_records", "result_history", "result_operations",
    "result_conflicts", "report_templates",
    "report_template_drafts", "report_template_versions", "report_submissions", "report_card_count_sets",
    "report_card_counts", "workspace_keys", "handoffs", "handoff_classes", "handoff_keys",
    "handoff_content", "handoff_events",
]
FOUNDATION_TABLES = {  # may hold rows after the import (reference data, identity, audit)
    "app_meta", "roles", "programs", "program_roles", "centres", "centre_pools", "families",
    "family_centres", "profiles", "account_roles", "identity_import_runs", "staff",
    "staff_identity_links", "staff_identity_link_holds", "admin_setup", "audit_events",
    "curriculum_versions", "curriculum_skills", "result_curriculum",
}
MARKER_PLACES_ALLOWED = {"public.staff.display_name", "public.profiles.email", "auth.users.email"}


def sqllit(s):
    return "'" + s.replace("'", "''") + "'"


def check_new(a):
    work = a.work
    A = Db(a.host, a.port, a.db_a)
    B = Db(a.host, a.port, a.db_b)
    old = Db(a.old_host, a.old_port, a.old_db)
    stages = ["main0", "follow0", "main_r1", "follow_r1", "main_r2", "follow_r2"]
    summ = {(d, s): load_json(os.path.join(work, "%s.%s.json" % (d, s))) for d in "AB" for s in stages}
    canon = {(d, s): read(os.path.join(work, "%s.canon.%s.txt" % (d, s))) for d in "AB" for s in ("after0", "r1", "r2")}

    # ---- idempotency and replay -----------------------------------------------------------------
    check(not any("failed_row" in v for v in summ.values()), "replay: every run completed without a database error")
    for d in "AB":
        check(summ[(d, "main_r1")] == summ[(d, "main_r2")] and summ[(d, "follow_r1")] == summ[(d, "follow_r2")],
              "replay: summary counts identical on the two replays (%s)" % d,
              "%s vs %s" % (summ[(d, "main_r1")], summ[(d, "main_r2")]))
    for d in "AB":
        check(canon[(d, "after0")] == canon[(d, "r1")] == canon[(d, "r2")],
              "replay: a full replay twice changes nothing in the canonical state (%s)" % d, "state differs after replay")
    m0, mr = summ[("A", "main0")], summ[("A", "main_r1")]
    check(m0["applied"] == mr["unchanged"] and m0["held"] == mr["held"] and mr["applied"] == 0
          and m0["rows_sent"] == mr["rows_sent"],
          "replay: first-run applied == replay unchanged, same held, nothing applied twice (A)", "%s vs %s" % (m0, mr))
    f0, fr = summ[("A", "follow0")], summ[("A", "follow_r1")]
    check(f0 == fr and f0["held"] == f0["rows_sent"] and f0["applied"] == 0,
          "conflicts: the follow-up file's conflicting rows are all held, the same way on replay (A)", "%s vs %s" % (f0, fr))
    if not a.control:  # only meaningful for the real A (uninterrupted) / B (interrupted) pair
        check(canon[("A", "r2")] == canon[("B", "r2")],
              "convergence: abrupt stop + kill -9 + rerun reaches the same canonical state as an uninterrupted run",
              "A and B canonical dumps differ")
        check(summ[("A", "main_r2")] == summ[("B", "main_r2")] and summ[("A", "follow_r2")] == summ[("B", "follow_r2")],
              "convergence: replay summary counts are the same for the uninterrupted and the interrupted path")
        state = load_json(os.path.join(work, "B.kill.state.json"))
        check(state.get("status") == "running" and 0 < state.get("done", 0) < state.get("total", 0),
              "interruption: the kill -9 really landed mid-run (state file: %s of %s rows, run left open)" % (state.get("done"), state.get("total")),
              "state %s" % state)
        runs = dict(B.q("select status, count(*) from public.identity_import_runs group by 1"))
        check(runs.get("running") is None and runs.get("abandoned") is None and int(runs.get("complete", 0)) >= 5,
              "interruption: the rerun resumed the killed run instead of leaving it open or opening a second one (no run 'running', none abandoned)",
              "run statuses %s" % runs)
        killed_run = state.get("run")
        check(B.scalar("select status from public.identity_import_runs where id = '%s'" % killed_run) == "complete"
              and B.scalar("select count(*) from public.identity_import_runs where input_digest = %s" % sqllit(a.main_digest)) == "3",
              "stale run: the state file was deleted after the kill; the rerun still found the open run by the input digest and completed that same run (main file: 1 resumed run + 2 replays)")
        refuse_rc = read(os.path.join(work, "B.refuse.rc")).strip()
        refuse_err = read(os.path.join(work, "B.refuse.err"))
        check(refuse_rc == "3" and "still open" in refuse_err,
              "stale run: a different input is refused while the killed run is open (exit 3, message names the open run)", "rc %s: %s" % (refuse_rc, refuse_err[:200]))
    check(B.scalar("select count(distinct input_digest) from public.identity_import_runs") == "2"
          and B.scalar("select count(*) from public.identity_import_runs where input_digest = %s" % sqllit(a.main_digest)) != "0",
          "resume: every run carries the SHA-256 digest of its input file (two input files, two digests)")

    # ---- the importer ran as service_role, not as a superuser ------------------------------------------------
    writes = B.q("select t, has_table_privilege('service_role', 'public.' || t, 'insert,update,delete,truncate') from unnest(array['staff','staff_identity_links','staff_identity_link_holds','account_roles','profiles','identity_import_runs','audit_events']) t")
    check(writes and all(r[1] == "f" for r in writes), "role: service_role holds no write privilege on any identity table (its only write path is the importer functions)", "%s" % writes)
    rc, out = B.script("set role service_role;\ninsert into public.staff (staff_ref, display_name, employment_status, source) values ('X','X','part_time','import');\n")
    check(rc != 0 and "permission denied" in out, "role: service_role cannot insert a staff row directly", out[:200])
    check(B.scalar("select count(*) from public.staff where staff_ref = 'X'") == "0", "role: the direct insert left nothing behind")
    rc, out = B.script("set role authenticated;\nselect public.begin_identity_import(repeat('a',64));\n")
    check(rc != 0 and "permission denied" in out, "role: an authenticated caller cannot run the importer", out[:200])
    rc, out = B.script("set role anon;\nselect public.import_staff_link(gen_random_uuid(),'x','x','part_time','supabase_auth','x',gen_random_uuid(),now());\n")
    check(rc != 0 and "permission denied" in out, "role: anon cannot run the importer", out[:200])

    # ---- identity outcomes ------------------------------------------------------------------------------------------
    def link_of(db, n):
        r = db.q("select s.staff_ref, s.display_name, s.employment_status from public.staff_identity_links l join public.staff s on s.id = l.staff_id where l.account_id = '%s' and l.retired_at is null" % ACC(n))
        return r[0] if r else None

    def holds_of(db, n):
        return sorted(r[0] for r in db.q("select reason from public.staff_identity_link_holds where account_id = '%s' and resolved_at is null" % ACC(n)))

    for D, db in (("A", A), ("B", B)):
        s = "(%s)" % D
        morgan_staff = db.q("select count(*) from public.staff where staff_ref = 'S-008'")[0][0]
        check(link_of(db, 8) is None and morgan_staff == "0" and not db.q("select 1 from public.staff_identity_links where account_id = '%s'" % ACC(8))
              and db.scalar("select count(*) from public.staff where display_name = 'Morgan Ellis'") == "0",
              "name/email-only candidate: the account that matches S-008 by name and email is NOT linked and no staff row exists " + s)
        check(db.q("select reason from public.staff_identity_link_holds where staff_ref = 'S-008' and resolved_at is null") == [["account_missing"]],
              "missing account: the links row whose account does not exist is held (account_missing) " + s)
        l2, l3 = link_of(db, 2), link_of(db, 3)
        check(l2 and l3 and l2[0] == "S-002" and l3[0] == "S-003" and l2[1] == l3[1] == "Alex Chen",
              "same-name pair: two employees named Alex Chen, each account linked to its own staff record by stable id %s" % s,
              "links %s %s" % (l2, l3))
        old_email = old.scalar("select email from public.profiles where id = '%s'" % ACC(4))
        new_email = db.scalar("select email from auth.users where id = '%s'" % ACC(4))
        l4 = link_of(db, 4)
        check(old_email != new_email and l4 and l4[0] == "S-004",
              "email change: the account whose email changed since the old profile keeps its link (old '%s' -> now '%s') %s" % (old_email, new_email, s),
              "link %s" % l4)
        l1 = link_of(db, 1)
        roles1 = [r[0] for r in db.q("select role_code from public.account_roles where account_id = '%s' and revoked_at is null" % ACC(1))]
        check(l1 and l1[0] == "S-001" and l1[2] == "full_time" and roles1 == ["instructor"]
              and db.scalar("select count(*) from public.staff_roles where staff_id = (select id from public.staff where staff_ref = 'S-001')") == "0"
              and db.scalar("select count(*) from public.management_scopes") == "0"
              and db.scalar("select count(*) from public.teams where owner_account_id = '%s'" % ACC(1)) == "0"
              and db.scalar("select count(*) from public.team_members") == "0"
              and db.scalar("select count(*) from public.supervisor_designations") == "0",
              "former programmer: linked, exactly the Instructor role, no staff_roles, no management scope, no Team, no designation %s" % s,
              "roles %s link %s" % (roles1, l1))
        check(holds_of(db, 5) == ["account_disabled"] and link_of(db, 5) is None,
              "disabled account: held with account_disabled and not linked " + s, "holds %s" % holds_of(db, 5))
        check(holds_of(db, 6) == ["account_unconfirmed"] and link_of(db, 6) is None,
              "unconfirmed account: held with account_unconfirmed and not linked " + s, "holds %s" % holds_of(db, 6))
        check(holds_of(db, 11) == ["subject_conflict"] and link_of(db, 11) is None,
              "subject that is not the account id: held with subject_conflict, not linked " + s, "holds %s" % holds_of(db, 11))
        check(holds_of(db, 10) == ["staff_conflict"] and link_of(db, 10) is None
              and db.q("select 1 from public.staff_identity_link_holds where staff_ref = 'S-010' and reason = 'subject_conflict' and resolved_at is null") != [],
              "conflicts: a second account for a taken staff_ref (staff_conflict) and a second staff_ref for a linked account (subject_conflict) are held, nothing relinked " + s)
        l9, l7 = link_of(db, 9), link_of(db, 7)
        check(l9 and l9[0] == "S-009" and l9[1] == "Sam Idowu" and l7 and l7[0] == "S-007",
              "conflicts: the first, valid links stay in place after the conflicting follow-up file " + s)
        check(db.scalar("select count(*) from public.staff_identity_links where retired_at is null") == "6"
              and db.scalar("select count(*) from public.staff") == "6",
              "totals: six staff records and six active links, nothing else linked " + s)
        check(db.scalar("select count(*) from public.staff where staff_ref in ('S-013','S-014')") == "0"
              and summ[(D, "main0")]["rejected_invalid"] == 2 and summ[(D, "main0")]["rows_sent"] == 10,
              "invalid rows: two malformed links rows were rejected by the driver and never reached the database " + s)

    # ---- nothing inherited -------------------------------------------------------------------------------------------------
    db = B
    roles = db.q("select role_code, source, count(*) from public.account_roles group by 1, 2 order by 1, 2")
    n_accounts = db.scalar("select count(*) from auth.users")
    check(roles == [["instructor", "import", n_accounts]] and n_accounts == "12",
          "roles: account_roles holds only Instructor rows (source import), exactly one per account in Auth (%s accounts)" % n_accounts, "found %s" % roles)
    check(db.scalar("select count(*) from (select account_id from public.account_roles group by 1 having count(*) <> 1) x") == "0",
          "roles: exactly one role row per account (no duplicates after interruption and replays)")
    check(db.scalar("select count(*) from public.account_roles ar where ar.revoked_at is not null") == "0",
          "roles: no role was revoked or re-granted by the rehearsal")
    check(db.scalar("select consumed_at is null from public.admin_setup where id = 1") == "t",
          "roles: the one-time central admin setup is untouched (no central admin came from the import)")
    for t in ("report_card_forms", "report_card_form_maps"):
        actual = db.scalar("select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]'::jsonb)::text from public.%s t" % t)
        expected = read(os.path.join(work, "seed.%s.json" % t)).strip()
        check(actual == expected, "seed unchanged: public.%s matches pristine schema" % t, "seed rows differ from pristine schema")
    for t in INSTRUCTOR_ONLY_TABLES + LATER_BLOCK_TABLES:
        exists = db.scalar("select to_regclass('public.%s') is not null" % t) == "t"
        label = "zero rows inherited: public.%s" % t
        if not exists:
            emit("SKIPPED", label)
        else:
            n = db.scalar("select count(*) from public.%s" % t)
            check(n == "0", label, "%s rows" % n)
    for t in sorted(r[0] for r in db.q("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")):
        if t in FOUNDATION_TABLES or t in INSTRUCTOR_ONLY_TABLES or t in LATER_BLOCK_TABLES or t in ("report_card_forms", "report_card_form_maps"):
            continue
        n = db.scalar("select count(*) from public.%s" % t)
        check(n == "0", "zero rows inherited: public.%s (table outside the foundation set)" % t, "%s rows" % n)

    # ---- the baseline step: every account in Auth, linked or not ---------------------------------------------------------------------
    untouched = db.scalar("select count(*) from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)")
    one_role = db.scalar("select count(*) from auth.users u where (select count(*) from public.account_roles r where r.account_id = u.id and r.role_code = 'instructor' and r.revoked_at is null) = 1")
    others = db.scalar("select count(*) from public.account_roles where role_code <> 'instructor'")
    check(untouched == "0" and one_role == n_accounts and others == "0" and db.scalar("select count(*) from public.profiles") == n_accounts,
          "baseline: all %s synthetic accounts (linked, held, unlisted, banned, unconfirmed) have a profile and exactly one Instructor role; none has anything else" % n_accounts,
          "without profile %s, with one instructor role %s, other roles %s" % (untouched, one_role, others))
    check(db.scalar("select count(*) from public.staff_roles") == "0" and db.scalar("select count(*) from public.management_scopes") == "0",
          "baseline: the baseline step grants no appointment and no scope")
    bl = db.q("select baseline_done, (baseline_counts ->> 'accounts')::int from public.identity_import_runs where status = 'complete'")
    check(bl and all(r[0] == "t" for r in bl) and summ[(D, "main0")]["baseline_accounts"] == int(n_accounts)
          and summ[(D, "main0")].get("baseline_profiles_created", -100) + 6 == int(n_accounts) and summ[(D, "main_r1")].get("baseline_profiles_created") == 0,
          "baseline: every completed run finished the step; the first run created the 6 profiles the import did not link, a replay created none",
          "%s %s" % (bl, summ[(D, "main0")]))
    check(link_of(db, 8) is None and db.scalar("select count(*) from public.account_roles where account_id = '%s'" % ACC(8)) in ("0", "1")
          and db.scalar("select count(*) from public.account_roles where account_id = '%s' and role_code <> 'instructor'" % ACC(8)) == "0",
          "unlisted account (in old auth, absent from the links file): no link, no role beyond Instructor")

    # ---- audit: ids only -----------------------------------------------------------------------------------------------------------
    markers = collect_markers(old, a.links, a.links_extra)
    audit_text = "\n".join(r[0] for r in db.q("select to_jsonb(e)::text from public.audit_events e"))
    hits = [m for m in markers if m.lower() in audit_text.lower()]
    check(not hits and len(markers) > 20, "audit: no synthetic name, e-mail or legacy text appears in any audit row (%d markers searched)" % len(markers), "found %s" % hits[:5])
    check(db.scalar("select count(*) from public.audit_events where scope <> '{}'::jsonb") == "0"
          and db.scalar("select count(*) from public.audit_events where actor_account_id is not null") == "0",
          "audit: import rows carry no scope payload and no actor (ids and a vocabulary word only)")
    acts = dict(db.q("select action, count(*) from public.audit_events group by 1"))
    opened_holds = db.scalar("select count(*) from public.staff_identity_link_holds")
    check(set(acts) <= {"staff_created", "staff_linked", "staff_link_held", "account_baselines_applied"}
          and acts.get("account_baselines_applied") == "1"
          and acts.get("staff_created") == acts.get("staff_linked") == str(summ[("A", "main0")]["applied"])
          and acts.get("staff_link_held") == opened_holds,
          "audit: exactly one staff_created and one staff_linked per applied row and one staff_link_held per hold, one account_baselines_applied row; replays added none (B)", "actions %s holds %s" % (acts, opened_holds))

    # ---- no name or e-mail stored outside the designed places --------------------------------------------------------------------
    tables = db.q("select table_schema, table_name from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('public','app_private','auth') order by 1, 2")
    arr = "array[%s]" % ",".join(sqllit(m) for m in markers)
    found = {}
    for sch, tbl in tables:
        rows = db.q("select e.key, count(*) from %s.%s t, jsonb_each_text(to_jsonb(t)) e "
                    "where exists (select 1 from unnest(%s) m where position(lower(m) in lower(coalesce(e.value, ''))) > 0) group by 1" % (sch, tbl, arr))
        for key, n in rows:
            found["%s.%s.%s" % (sch, tbl, key)] = int(n)
    print("INFO     marker scan: %d tables scanned; synthetic names/e-mails found in: %s" % (len(tables), ", ".join("%s (%d)" % kv for kv in sorted(found.items())) or "nowhere"))
    stray = sorted(set(found) - MARKER_PLACES_ALLOWED)
    check(not stray, "privacy: no name or e-mail from the links file or the old database is stored outside staff.display_name, profiles.email and auth", "also found in %s" % stray)
    check(MARKER_PLACES_ALLOWED <= set(found), "privacy: the scan is sensitive (it does find the markers in the three designed places)", "found only %s" % sorted(found))
    rej_hit = db.scalar("select count(*) from public.staff where display_name in ('Jules Park','Quinn Abel')")
    check(rej_hit == "0", "privacy: rejected rows left no trace in the new database")


def collect_markers(old, links, links_extra):
    ms = set()
    for path in [links] + links_extra:
        for line in read(path).splitlines()[1:]:
            parts = line.split(",")
            if len(parts) >= 2 and parts[1]:
                ms.add(parts[1])
    for sql in ("select email from auth.users", "select email from public.profiles",
                "select first_name || ' ' || last_name from public.profiles where first_name is not null and last_name is not null",
                "select name from public.teams", "select text from public.session_notes", "select title from public.session_reports",
                "select name from public.session_instructors", "select service_name from public.custom_rosters",
                "select employee_name from public.session_notes where employee_name is not null",
                "select instructor from public.report_cards", "select instructor from public.request_assignments"):
        for r in old.q(sql):
            if r and r[0]:
                ms.add(r[0])
    ms.add("LEGACY-")
    return sorted(ms)


# ---------------------------------------------------------------------------------------------------
# OLD database: pause writes, switch back, with new work present in the new database
# ---------------------------------------------------------------------------------------------------
WRITE_PROBES = [
    ("superuser insert", "begin;\ninsert into public.teams (owner_id, name) values ('%s', 'probe');\nrollback;\n" % ACC(1)),
    ("superuser update", "begin;\nupdate public.profiles set location = location where id = '%s';\nrollback;\n" % ACC(2)),
    ("superuser delete", "begin;\ndelete from public.session_notes where false;\nrollback;\n"),
    ("superuser truncate", "begin;\ntruncate public.report_cards;\nrollback;\n"),
    ("authenticated owner updates own Team (as the API would)",
     "begin;\nset local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true);\n"
     "update public.teams set name = name where owner_id = '%s';\nrollback;\n" % (ACC(1), ACC(1))),
    ("service_role delete", "begin;\nset local role service_role;\ndelete from public.session_shares where false;\nrollback;\n"),
    ("SECURITY DEFINER function (accept_team_invite as the invitee)",
     "begin;\nset local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true);\n"
     "select public.accept_team_invite('40000000-0000-4000-8000-000000000001');\nrollback;\n" % ACC(9)),
]


def check_legacy(a):
    old = Db(a.old_host, a.old_port, a.old_db)
    before = canonical_dump(read(a.dump_before))
    sql_dir = a.sql_dir

    def apply(name):
        p = subprocess.run(old._base() + ["-q", "-v", "ON_ERROR_STOP=1", "-f", os.path.join(sql_dir, name)],
                           capture_output=True, text=True, env=clean_env())
        return p.returncode == 0, p.stderr

    sessions_before = old.scalar("select count(*) from public.sessions")
    if not a.skip_pause:
        ok, err = apply("old_pause_writes.sql")
        check(ok, "pause: the pause step applied to the old database", err[:200])
    else:
        print("INFO     pause step deliberately skipped (negative control)")
    check(old.scalar("select count(*) from public.sessions") == sessions_before and old.scalar("select count(*) from auth.users") == "12",
          "pause: reads still work while paused")
    for label, probe in WRITE_PROBES:
        rc, out = old.script(probe)
        check(rc != 0 and "paused for cutover" in out, "pause: write refused while paused: %s" % label, "rc=%s %s" % (rc, out.strip()[:160]))

    new_work_done = False
    if a.new_db:
        new = Db(a.new_host, a.new_port, a.new_db)
        rc, out = new.script(
            "begin;\nselect public.provision_central_admin('%s', '2025-01-01+00', 'rehearsal new work');\n"
            "set local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true);\n"
            "select public.admin_upsert_staff('S-900', 'New Hire Example', 'part_time');\ncommit;\n" % (ACC(9), ACC(9)))
        new_work_done = check(rc == 0, "new work: while the old database is paused the new system accepted work (a central admin and a new staff record)", out[:200])

    ok, err = apply("old_switch_back.sql")
    check(ok, "switch back: the switch-back step applied", err[:200])
    check(old.scalar("select count(*) from pg_namespace where nspname = 'rehearsal_pause'") == "0"
          and old.scalar("select count(*) from pg_trigger where tgname like 'rehearsal_pause%'") == "0",
          "switch back: no pause object is left in the old database")
    for label, probe in WRITE_PROBES:
        rc, out = old.script(probe)
        check(rc == 0, "switch back: write accepted after switch-back (rolled back): %s" % label, "rc=%s %s" % (rc, out.strip()[:160]))
    after = old.dump()
    import difflib
    delta = "".join(list(difflib.unified_diff(before.splitlines(True), after.splitlines(True), "before", "after", n=0))[:12])
    check(after == before, "old database byte-for-byte unchanged by the rehearsal (pg_dump before the first step == after switch-back, %d bytes)" % len(before),
          "dumps differ: " + delta.replace("\n", " | "))
    if a.new_db:
        new = Db(a.new_host, a.new_port, a.new_db)
        present = new.scalar("select count(*) from public.staff where staff_ref = 'S-900' and display_name = 'New Hire Example'") == "1" and \
            new.scalar("select count(*) from public.account_roles where role_code = 'central_admin'") == "1"
        check(present, "switch back: the new work is still in the new database after the old one is writable again")
        check("New Hire Example" not in after and "S-900" not in after,
              "switch back: the old database holds none of the new work (it is NOT carried back)")
        print("INFO     switch-back cannot carry back work created in the new system: it is lost to the old system unless re-entered by hand")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new")
    n.add_argument("--host", required=True); n.add_argument("--port", required=True)
    n.add_argument("--db-a", required=True); n.add_argument("--db-b", required=True)
    n.add_argument("--old-host", required=True); n.add_argument("--old-port", required=True); n.add_argument("--old-db", required=True)
    n.add_argument("--work", required=True); n.add_argument("--links", required=True)
    n.add_argument("--links-extra", action="append", default=[]); n.add_argument("--main-digest", required=True)
    n.add_argument("--control", action="store_true", help="negative-control run: A and B are the same database; skip the interruption checks")
    lg = sub.add_parser("legacy")
    lg.add_argument("--old-host", required=True); lg.add_argument("--old-port", required=True); lg.add_argument("--old-db", required=True)
    lg.add_argument("--new-host"); lg.add_argument("--new-port"); lg.add_argument("--new-db")
    lg.add_argument("--dump-before", required=True); lg.add_argument("--sql-dir", required=True)
    lg.add_argument("--skip-pause", action="store_true", help="negative control: do not pause")
    a = ap.parse_args()
    try:
        check_new(a) if a.cmd == "new" else check_legacy(a)
    except Exception as exc:  # an unexpected error is a failure, never a silent pass
        emit("FAIL", "checks aborted", str(exc)[:300])
    print("SUMMARY  %s: PASS=%d FAIL=%d SKIPPED=%d FINDING=%d" % (a.cmd, counts["PASS"], counts["FAIL"], counts["SKIPPED"], counts["FINDING"]))
    sys.exit(1 if counts["FAIL"] else 0)


if __name__ == "__main__":
    main()

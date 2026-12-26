"""Run deployment end to end against synthetic files and stub executables."""
import base64
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent


class Deployment(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        scripts = self.root / "scripts"
        shutil.copytree(SCRIPTS / "hosted", scripts / "hosted")
        for name in ("deploy.sh", "deploy.py", "db-build.sh"):
            shutil.copy(SCRIPTS / name, scripts)
        migrations = self.root / "backend/migrations"
        migrations.mkdir(parents=True)
        (migrations / "0001_test.sql").write_text("select 1;")
        self.log = self.root / "calls"
        self.log.touch()
        self.branch = self.root / "branch"
        self.branch.write_text("develop")
        self.mock("git", 'if [ "$1" = branch ]; then cat "$HOME/branch"; fi')
        self.mock("go", 'test -z "$PGPASSWORD$SUPABASE_SECRET_KEY"')
        self.mock("fly", '''
test -z "$PGPASSWORD$DATABASE_URL" || exit 1
if [ "$1" = machine ]; then
  echo '[{"id":"one","state":"suspended"}]'
fi
if [ "$1" = secrets ]; then
  content=$(cat)
  [[ "$content" == *sb_secret_* && "$content" != *DATABASE_URL* ]] || exit 1
fi''')
        self.mock("curl", '''
case "$*" in
  */auth/v1/*) read -r header; [[ "$header" = "apikey: sb_"* ]] || exit 1; echo 200 ;;
  *) echo '{"status":"ok"}' ;;
esac''')
        self.mock("psql", '''
[[ "$PGPASSWORD" = 'synthetic@db' && "$PGSSLMODE" = verify-full &&
   "$PGSSLROOTCERT" = "$HOME/scripts/hosted/prod-ca-2021.crt" ]] || exit 1
case "$*" in
  *current_database*) echo t ;;
  *to_regclass*) echo f ;;
  *grants_audit*) if [[ -e "$HOME/audits" ]]; then cat "$HOME/audits"; else echo '0|0|0|0'; fi ;;
  *count*) echo 0 ;;
  *-At*) read -r query; echo locked; cat >/dev/null ;;
  *-1*) echo 'synthetic private query result'; echo 'applied 9999 synthetic_secret' ;;
esac''')
        ref, host = (scripts / "hosted/develop").read_text().split()
        self.settings = {
            "SUPABASE_URL": f"https://{ref}.supabase.co",
            "DATABASE_URL": f"postgresql://postgres.{ref}:synthetic%40db@{host}:5432/postgres?sslmode=verify-full",
            "SUPABASE_SECRET_KEY": "sb_secret_synthetic123456789",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_synthetic123456789",
            "SESSION_ENVELOPE_KEY": base64.b64encode(bytes(range(32))).decode(),
            "AUTH_RECOVERY_KEY": base64.b64encode(bytes(range(1, 33))).decode(),
            "CUSTOM_ROSTER_PEPPER": "synthetic" * 5,
            "ALLOWED_ORIGINS": "https://test.decksupervisor.ca",
            "SUPABASE_RECOVERY_REDIRECT_URL": "https://test.decksupervisor.ca/reset-password",
        }

    def mock(self, name, body):
        path = self.root / name
        path.write_text('#!/bin/bash\necho "$0 $*" >> "$HOME/calls"\n' + body + "\n")
        path.chmod(0o700)

    def deploy(self, *args, success=False, confirmation=None):
        config = self.root / (".env." + args[0])
        config.write_text("".join(f"{k}={v}\n" for k, v in self.settings.items()))
        config.chmod(0o600)
        stdin = subprocess.DEVNULL
        if confirmation is not None:
            master, stdin = os.openpty()
            self.addCleanup(os.close, master)
            self.addCleanup(os.close, stdin)
            os.write(master, (confirmation + "\n").encode())
        result = subprocess.run(["scripts/deploy.sh", *args], cwd=self.root, capture_output=True,
                                text=True, timeout=15, stdin=stdin,
                                env={"HOME": str(self.root), "PATH": f"{self.root}:/usr/bin:/bin",
                                     "PGHOSTADDR": "ignored", "SUPABASE_SECRET_KEY": "ignored"})
        calls = self.log.read_text()
        self.result = result
        self.assertNotIn("synthetic", calls + result.stdout + result.stderr)
        self.assertEqual(result.returncode == 0, success, result.stderr)
        return calls

    def test_develop(self):
        calls = self.deploy("develop", success=True)
        count = "fly machine list --json --app decksupervisor-develop --config fly.toml"
        self.assertEqual(calls.count(count), 2)
        self.assertLess(calls.index(count), calls.index("create schema"))
        self.assertGreater(calls.rindex(count), calls.index("fly deploy"))
        self.assertIn("alter default privileges", calls)
        self.assertIn("0001_test.sql", calls)
        self.assertIn("would apply 0001 test", self.result.stdout)
        self.assertIn("applied 0001 test", self.result.stdout)
        self.assertIn("db-build: 1 applied, 0 already applied", self.result.stdout)
        for name in ("grants_audit", "policy_audit", "migration_order_check", "definer_exposure_audit"):
            self.assertLess(calls.index("0001_test.sql"), calls.index("app_private." + name + "()"))
            self.assertLess(calls.index("app_private." + name + "()"), calls.index("fly secrets"))
        self.assertIn("fly secrets import --stage --app decksupervisor-develop", calls)
        self.assertIn("fly deploy --ha=false --app decksupervisor-develop", calls)
        self.assertIn("https://decksupervisor-develop.fly.dev/api/health", calls)

    def test_failed_or_incomplete_audits_stop_rollout(self):
        for result in ("0|1|0|0", "", "0|0|0", "synthetic private output"):
            with self.subTest(result=result):
                (self.root / "audits").write_text(result)
                calls = self.deploy("develop")
                self.assertIn("hosted schema audits failed", self.result.stderr)
                self.assertNotIn("fly secrets", calls)
                self.assertNotIn("fly deploy", calls)

    def test_migration_log_ignores_unexpected_output(self):
        runner = self.root / "scripts/db-build.sh"
        runner.write_text("#!/bin/bash\necho 'synthetic private output'\necho 'would apply 0001 test'\n")
        self.deploy("develop", "--dry-run", success=True)
        self.assertIn("would apply 0001 test", self.result.stdout)

    def test_no_machines_before_first_deploy(self):
        self.mock("fly", '''
case "$1" in
  machine) if [[ -e "$HOME/deployed" ]]; then echo '[{"id":"one"}]'; else echo '[]'; fi ;;
  deploy) touch "$HOME/deployed" ;;
esac''')
        self.assertIn("fly deploy", self.deploy("develop", success=True))

    def test_multiple_machines_block_migrations(self):
        self.mock("fly", '''if [[ "$1" = machine ]]; then echo '[{"id":"one"},{"id":"two"}]'; fi''')
        calls = self.deploy("develop")
        self.assertIn("expected one Fly Machine", self.result.stderr)
        self.assertNotIn("create schema", calls)
        self.assertNotIn("fly secrets", calls)
        self.assertNotIn("fly deploy", calls)

    def test_missing_machine_after_deploy_is_failure(self):
        self.mock("fly", '''if [[ "$1" = machine ]]; then echo '[]'; fi''')
        calls = self.deploy("develop")
        self.assertIn("fly deploy", calls)
        self.assertNotIn("fly.dev/api/health", calls)
        self.assertIn("expected one Fly Machine", self.result.stderr)

    def test_plan_only(self):
        self.branch.write_text("optimize")
        self.assertNotIn("psql", self.deploy("develop"))
        calls = self.deploy("develop", "--dry-run", success=True)
        self.assertIn("to_regclass", calls)
        self.assertNotIn("create schema", calls)
        self.assertNotIn("fly ", calls)

    def test_mismatched_targets_and_overrides(self):
        url = self.settings["DATABASE_URL"]
        for invalid in (url.replace("5432", "6543"), url.replace("postgres.", "postgres.wrong"),
                        url + "&hostaddr=localhost", url.replace("verify-full", "disable")):
            self.settings["DATABASE_URL"] = invalid
            self.assertNotIn("psql", self.deploy("develop"))
        self.settings["DATABASE_URL"] = url
        self.settings["SUPABASE_URL"] = "https://other.supabase.co"
        self.assertNotIn("psql", self.deploy("develop"))

    def test_bracketed_password_placeholder(self):
        self.settings["DATABASE_URL"] = self.settings["DATABASE_URL"].replace("synthetic%40db", "[YOUR-DATABASE-PASSWORD]")
        self.assertNotIn("curl", self.deploy("develop", "--dry-run"))
        self.assertIn("invalid DATABASE_URL. Replace the password placeholder", self.result.stderr)
        self.assertNotIn("[YOUR-DATABASE-PASSWORD]", self.result.stdout + self.result.stderr)

    def test_missing_pooler_certificate(self):
        (self.root / "scripts/hosted/prod-ca-2021.crt").unlink()
        self.assertNotIn("psql", self.deploy("develop", "--dry-run"))
        self.assertIn("missing Supabase root certificate", self.result.stderr)

    def configure_production(self):
        self.branch.write_text("main")
        pins = self.root / "scripts/hosted"
        ref, host = (pins / "develop").read_text().split()
        prod = "a" * 20
        (pins / "production").write_text(f"{prod} {host}\n")
        for field in ("SUPABASE_URL", "DATABASE_URL"):
            self.settings[field] = self.settings[field].replace(ref, prod)
        self.settings["ALLOWED_ORIGINS"] = "https://example.invalid"
        self.settings["SUPABASE_RECOVERY_REDIRECT_URL"] = "https://example.invalid/reset-password"
        return prod

    def test_matching_project_pins_block_development(self):
        pins = self.root / "scripts/hosted"
        shutil.copy(pins / "develop", pins / "production")
        self.assertNotIn("curl", self.deploy("develop"))
        self.assertIn("targets must differ", self.result.stderr)

    def test_production_unconfigured_then_unconfirmed(self):
        self.branch.write_text("main")
        self.assertNotIn("psql", self.deploy("production"))
        self.configure_production()
        self.assertNotIn("psql", self.deploy("production"))
        self.assertNotIn("psql", self.deploy("production", confirmation="deploy production wrong"))

    def test_production_plan_and_confirmed_release(self):
        ref = self.configure_production()
        plan = self.deploy("production", "--dry-run", success=True)
        self.assertIn("postgres." + ref, plan)
        self.assertNotIn("create schema", plan)
        self.assertNotIn("fly ", plan)
        calls = self.deploy("production", confirmation="deploy production " + ref, success=True)
        self.assertIn("fly deploy --ha=false --app decksupervisor --config fly.toml", calls)
        self.assertIn("https://decksupervisor.fly.dev/api/health", calls)
        self.assertNotIn("decksupervisor-develop", calls)

    def test_wrong_api_key(self):
        self.mock("curl", "echo 401")
        self.assertNotIn("psql", self.deploy("develop", "--dry-run"))

    def test_failure_stops_before_fly(self):
        self.mock("psql", 'echo "$PGPASSWORD" >&2; exit 1')
        self.assertNotIn("fly ", self.deploy("develop"))

    def test_failed_health_is_failure(self):
        self.mock("curl", '''if [[ "$*" = */auth/v1/* ]]; then echo 200; else echo '{"status":"failed"}'; fi''')
        self.assertIn("fly deploy", self.deploy("develop"))

    def test_qa_ignores_inherited_hosted_keys(self):
        # Stop schema QA at its first child, before opening ports or starting PostgreSQL.
        self.mock("python3", '''
[[ -z "$SUPABASE_PUBLISHABLE_KEY$SUPABASE_SECRET_KEY" ]] || exit 1
if [[ "$1" = - ]]; then exit 42; fi''')
        self.mock("go", '''
[[ -z "$SUPABASE_PUBLISHABLE_KEY$SUPABASE_SECRET_KEY" &&
   "$SUPABASE_ANON_KEY" = instructor-qa-anon &&
   "$SUPABASE_SERVICE_ROLE_KEY" = sb_secret_disposable_results_qa ]]''')
        for name, args, expected in (("schema-qa.sh", [], 42), ("release-rehearsal.sh", ["--inner"], 0)):
            shutil.copy(SCRIPTS / name, self.root / "scripts")
            result = subprocess.run(["bash", "scripts/" + name, *args], cwd=self.root,
                                    capture_output=True, text=True, timeout=5,
                                    env={"HOME": str(self.root), "PATH": f"{self.root}:/usr/bin:/bin",
                                         "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_conflict",
                                         "SUPABASE_SECRET_KEY": "sb_secret_conflict"})
            self.assertEqual(result.returncode, expected, result.stderr)
        self.assertIn("go run ./rehearsal/release/metrics", self.log.read_text())


if __name__ == "__main__":
    unittest.main()

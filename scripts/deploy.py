"""Guarded backend deployment. Never source an environment file or echo subprocess errors."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
TARGETS = {"develop": ("develop", "decksupervisor-develop"), "production": ("main", "decksupervisor")}
FIELDS = set("""SUPABASE_URL SUPABASE_PUBLISHABLE_KEY SUPABASE_SECRET_KEY DATABASE_URL
CUSTOM_ROSTER_PEPPER SESSION_ENVELOPE_KEY AUTH_RECOVERY_KEY ALLOWED_ORIGINS
SUPABASE_RECOVERY_REDIRECT_URL""".split())


ALIASES = {
    "SUPABASE_ANON_KEY": "SUPABASE_PUBLISHABLE_KEY",
    "VITE_SUPABASE_ANON_KEY": "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY": "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_KEY": "SUPABASE_SECRET_KEY",
}


def require(condition, message):
    if not condition:
        raise SystemExit("deploy: " + message)


def read_config(target):
    path = ROOT / (".env." + target)
    mode = path.lstat()
    require(stat.S_ISREG(mode.st_mode) and mode.st_uid == os.getuid() and not mode.st_mode & 0o077,
            f"use a private, owned regular file (chmod 600 {path.name})")
    values = {}
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        name, _, value = line.partition("=")
        name = ALIASES.get(name, name)
        require(name in FIELDS and name not in values and re.fullmatch(r"[!-~]+", value),
                f"unexpected, duplicate or empty setting at {path.name} line {number}")
        values[name] = value
    require(FIELDS == values.keys(), "missing settings " + ", ".join(sorted(FIELDS - values.keys())))
    return values


def validate(target, config):
    pins = ROOT / "scripts/hosted"
    ref, pooler = (pins / target).read_text().split()
    require(re.fullmatch("[a-z]{20}", ref) and re.fullmatch(r"aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com", pooler),
            "configure the reviewed project and pooler pin for " + target)
    other = "production" if target == "develop" else "develop"
    other_ref, _ = (pins / other).read_text().split()
    require(ref != other_ref, "production and development targets must differ")
    require(config["SUPABASE_URL"] == f"https://{ref}.supabase.co", "SUPABASE_URL target mismatch")
    try:
        url = urlsplit(config["DATABASE_URL"])
        port = url.port
    except ValueError:
        # Dashboard URLs may include a bracketed password placeholder. Never echo
        # the URL or the parser's exception, which can contain credentials.
        raise SystemExit("deploy: invalid DATABASE_URL. Replace the password placeholder "
                         "and percent-encode reserved characters.") from None
    require(url.scheme in ("postgres", "postgresql") and url.username == "postgres." + ref
            and url.hostname == pooler and port == 5432 and url.path == "/postgres"
            and url.query in ("", "sslmode=verify-full") and not url.fragment, "DATABASE_URL target mismatch")
    require(re.fullmatch(r"(?:[a-zA-Z0-9._~-]|%[a-fA-F0-9]{2})+", url.password or ""),
            "missing or improperly encoded database password")
    password = unquote(url.password, errors="strict")
    require(password.isprintable() and not re.search(r"password|placeholder|replace.me|[<>]", password, re.I),
            "replace DATABASE_URL password placeholder")
    for kind in ("publishable", "secret"):
        field = "SUPABASE_" + kind.upper() + "_KEY"
        key = config[field]
        if re.fullmatch(r"[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+", key):
            payload = key.split(".")[1]
            claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
            role = "anon" if kind == "publishable" else "service_role"
            require(isinstance(claims, dict) and claims.get("role") == role and claims.get("ref") == ref,
                    "wrong legacy role or project for " + field)
        else:
            require(re.fullmatch("sb_" + kind + "_[a-zA-Z0-9_-]{16,}", key), "invalid " + field)
    require(re.fullmatch("[a-zA-Z0-9_+/=-]{22,}", config["CUSTOM_ROSTER_PEPPER"]), "invalid CUSTOM_ROSTER_PEPPER")
    for field in ("SESSION_ENVELOPE_KEY", "AUTH_RECOVERY_KEY"):
        key = base64.b64decode(config[field], validate=True)
        require(len(key) == 32 and key[:16] != key[16:], "invalid " + field)
    require(len({config[k] for k in ("SESSION_ENVELOPE_KEY", "AUTH_RECOVERY_KEY", "CUSTOM_ROSTER_PEPPER")}) == 3,
            "generate distinct application secrets")
    origins = config["ALLOWED_ORIGINS"].split(",")
    test_origin = "https://test.decksupervisor.ca"
    require(origins == [test_origin] if target == "develop" else test_origin not in origins,
            "ALLOWED_ORIGINS environment mismatch")
    require(all(re.fullmatch(r"https://[a-z0-9-]+(?:\.[a-z0-9-]+)+", o) for o in origins), "invalid ALLOWED_ORIGINS")
    require(config["SUPABASE_RECOVERY_REDIRECT_URL"] in [o + "/reset-password" for o in origins],
            "invalid SUPABASE_RECOVERY_REDIRECT_URL")
    return ref, dict(PGHOST=pooler, PGPORT="5432", PGUSER=url.username, PGDATABASE="postgres", PGPASSWORD=password)


def run(stage, args, *, env=None, data=None, cwd=ROOT):
    print(stage, flush=True)
    # Isolate inherited PG*, Fly app overrides and local API credentials.
    child = {k: os.environ[k] for k in ("HOME", "PATH", "USER", "LANG") if k in os.environ}
    if args[0] == "fly" and "FLY_API_TOKEN" in os.environ:
        child["FLY_API_TOKEN"] = os.environ["FLY_API_TOKEN"]
    result = subprocess.run(args, env={**child, **(env or {})}, cwd=cwd, input=data or "",
                            capture_output=True, text=True)
    if result.returncode:
        if args[0] == "scripts/db-build.sh":
            for line in result.stderr.splitlines():
                if line.startswith("db-build: ") and not line.startswith("db-build: could not take"):
                    print(line, file=sys.stderr)
        raise SystemExit(f"deploy: {stage} failed (exit {result.returncode})")
    return result.stdout.strip()


def verify_keys(config):
    # No redirects. Keep headers off argv and discard potentially private responses.
    for field, endpoint in (("SUPABASE_PUBLISHABLE_KEY", "/settings"),
                            ("SUPABASE_SECRET_KEY", "/admin/users?page=1&per_page=1")):
        key = config[field]
        headers = "apikey: " + key + "\n"
        if key.count(".") == 2:
            headers += "Authorization: Bearer " + key + "\n"
        status = run("Verify " + field, ["curl", "-q", "--max-time", "20", "--header", "@-",
                                        "--output", "/dev/null", "--write-out", "%{http_code}",
                                        config["SUPABASE_URL"] + "/auth/v1" + endpoint], data=headers)
        require(status == "200", field + " rejected by target project")


def check_machines(fly, *, allow_empty=False):
    # Count suspended Machines too. Each API process has independent rate limits.
    machines = json.loads(run("Check Fly Machine count", ["fly", "machine", "list", "--json", *fly]))
    require(isinstance(machines, list), "unexpected Fly Machine list")
    if allow_empty and not machines:
        return
    require(len(machines) == 1, "expected one Fly Machine. Check the app's scale before retrying.")


def report_migrations(output):
    for line in output.splitlines():
        if re.fullmatch(r"(?:would apply|applied) [0-9]{4} [a-z0-9_]+"
                        r"|dry run: [0-9]+ to apply, [0-9]+ already applied, nothing changed"
                        r"|db-build: [0-9]+ applied, [0-9]+ already applied", line):
            print(line)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("target", choices=TARGETS)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    target = args.target
    expected, app = TARGETS[target]
    branch = run("Check branch", ["git", "branch", "--show-current"])
    require(branch == expected or (args.dry_run and target == "develop" and branch == "optimize"),
            "expected branch " + expected)
    if not args.dry_run:
        require(not run("Check working tree", ["git", "status", "--porcelain"]), "commit changes before deploying")
    config = read_config(target)
    ref, pg = validate(target, config)
    print(f"Target {target} · {app} · Supabase {ref}")
    if target == "production" and not args.dry_run:
        phrase = f"deploy production {ref}"
        require(sys.stdin.isatty() and input(f"Type '{phrase}' to proceed: ") == phrase, "production cancelled")
        pg["CONFIRMED_PRODUCTION_REF"] = ref

    run("Backend tests", ["go", "test", "./..."], cwd=ROOT / "backend")
    verify_keys(config)
    db = ["scripts/db-build.sh", "--hosted", target]
    report_migrations(run("Check hosted migration ledger", db + ["--dry-run"], env=pg))
    if args.dry_run:
        print("Dry run complete. Would migrate, stage runtime secrets, deploy backend and check health.")
        return

    fly = ["--app", app, "--config", "fly.toml"]
    run("Validate Fly configuration", ["fly", "config", "validate", *fly])
    check_machines(fly, allow_empty=True)
    report_migrations(run("Apply pending migrations", db, env=pg))
    secrets = "".join(f"{k}={v}\n" for k, v in config.items() if k != "DATABASE_URL")
    run("Stage Fly runtime secrets", ["fly", "secrets", "import", "--stage", *fly], data=secrets)
    run("Deploy backend", ["fly", "deploy", "--ha=false", *fly])
    check_machines(fly)
    body = run("Check API health", ["curl", "-q", "--fail", "--max-time", "20", "--retry", "5",
                                   "--retry-all-errors", f"https://{app}.fly.dev/api/health"])
    require(json.loads(body) == {"status": "ok"}, "unexpected API health response")
    print(f"Backend healthy on {app}")


if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError as err:
        sys.exit(f"deploy: missing file or command {Path(err.filename).name}")
    except (OSError, ValueError, EOFError):
        sys.exit("deploy: invalid configuration, unavailable input or malformed response")

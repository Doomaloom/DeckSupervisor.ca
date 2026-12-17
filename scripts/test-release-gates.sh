#!/usr/bin/env bash
# Exercise gate selection without builds, browsers, containers or QA services.
set -euo pipefail
root=$(mktemp -d /tmp/rehearsal-gates.XXXXXX)
trap 'rm -rf -- "$root"' EXIT
repo=$root/web
mkdir -p "$repo"/{backend,scripts,frontend/node_modules} "$root/bin"
cp "$(dirname -- "${BASH_SOURCE[0]}")/release-rehearsal.sh" "$repo/scripts/"
cat >"$root/bin/go" <<'SH'
#!/usr/bin/env bash
if [[ $1 == version ]]; then echo 'go version stub'; exit; fi
while (( $# )); do
  if [[ $1 == -o ]]; then touch "$2" && chmod +x "$2"; exit; fi
  shift
done
exit 1
SH
printf '#!/usr/bin/env bash\necho stub\n' >"$root/bin/git"
chmod +x "$root/bin/"*
cat >"$repo/scripts/instructor-qa.sh" <<'SH'
[[ $3 == --inner ]] && exit 0
echo "$QA_STACK ${2##*/}" >>"$calls"
SH
export PATH="$root/bin:$PATH" calls="$root/calls"
cd "$root"
run() {
  : >"$calls"
  bash "$repo/scripts/release-rehearsal.sh" --no-images "$@" >run.log || { cat run.log; exit 1; }
}
expected() {
  for stack in candidate legacy; do
    echo "$stack test-instructor-browser.mjs"
    echo "$stack test-instructor-links.mjs"
    if [[ $1 == all ]]; then echo "$stack test-results-roundtrip.sh"; fi
  done
}

unset REC_TEC_QA_TABLET
run
diff -u <(expected web) "$calls"
for stack in candidate legacy; do
  grep -q "^NOT-RUN 6 gate tablet-roundtrip on $stack stack " run.log
done
mkdir "$root/alternate"
REC_TEC_QA_TABLET=../alternate run
diff -u <(expected all) "$calls"
REC_TEC_QA_TABLET="$root/alternate" run
diff -u <(expected all) "$calls"
mkdir "$root/rec-tablet"
run
diff -u <(expected all) "$calls"
run --no-gates
[[ ! -s $calls ]]
rmdir "$repo/frontend/node_modules"
run
[[ ! -s $calls ]]
echo "PASS release gate selection"

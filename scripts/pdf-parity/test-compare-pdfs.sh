#!/usr/bin/env bash
# Synthetic tests for compare-pdfs.sh. No network, no real fixtures.
# usage: test-compare-pdfs.sh   (COMPARE_SCRIPT=/path overrides the script under test)
# Exits nonzero if any case misbehaves; prints one PASS/FAIL line per case.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="${COMPARE_SCRIPT:-$here/compare-pdfs.sh}"
gen="$here/gen-synthetic-pdf.py"
bash_bin="$(command -v bash)"
real_magick="$(command -v magick)"
real_pdfinfo="$(command -v pdfinfo)"
real_pdftoppm="$(command -v pdftoppm)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
pass=0; failed=0
status=0; err=""

gen_pdf() { python3 -I "$gen" "$@" || { echo "generator failed: $*" >&2; exit 2; }; }
P="$T/pdfs"; mkdir -p "$P"
gen_pdf "$P/p1.pdf" --pages 1
gen_pdf "$P/p1s.pdf" --pages 1 --size 100x100
gen_pdf "$P/p9.pdf" --pages 9 --size 80x80
gen_pdf "$P/p10.pdf" --pages 10 --size 80x80
gen_pdf "$P/p10_page7.pdf" --pages 10 --size 80x80 --mark 7:20:20:40:40
gen_pdf "$P/p100.pdf" --pages 100 --size 40x40
gen_pdf "$P/p100_page100.pdf" --pages 100 --size 40x40 --mark 100:5:5:30:30
gen_pdf "$P/p100_extra.pdf" --pages 101 --size 40x40
gen_pdf "$P/p1_tall.pdf" --pages 1 --size 300x500
gen_pdf "$P/p1_mark15.pdf" --pages 1 --mark 1:100:300:15:15
gen_pdf "$P/p1_mark18.pdf" --pages 1 --mark 1:100:300:18:18
printf 'this is not a pdf\n' > "$P/corrupt.pdf"
head -c 400 "$P/p10.pdf" > "$P/truncated.pdf"

case_n=0
new_case() { # name -> sets $B $C $O
  case_n=$((case_n + 1)); local d="$T/case$case_n"
  B="$d/base"; C="$d/cand"; O="$d/out"; mkdir -p "$B" "$C" "$O"
}
run() { # extra env assignments via env prefix by caller; args to the script
  err="$(PATH="${RUN_PATH:-$PATH}" "$bash_bin" "$script" "$@" 2>&1 >/dev/null)"; status=$?
}
verdict() { # name ok(0/1) detail
  if [[ "$2" == 0 ]]; then echo "PASS $1"; pass=$((pass + 1))
  else echo "FAIL $1: $3"; failed=$((failed + 1)); echo "     status=$status stderr: ${err:0:400}"; fi
}
expect_pass() { run "$@" ; }
check() { # name, condition-result, detail
  local ok=1; [[ "$2" == true ]] && ok=0; verdict "$1" "$ok" "$3"
}

# --- stubs -----------------------------------------------------------------
S="$T/stubs"; mkdir -p "$S"
cat > "$S/magick" <<STUB
#!/usr/bin/env bash
if [[ "\${1:-}" == compare && "\${2:-}" == -metric ]]; then
  if [[ "\$3" == SSIM && -n "\${STUB_SSIM+x}" ]]; then printf '%s' "\$STUB_SSIM"; exit 1; fi
  if [[ "\$3" == RMSE && -n "\${STUB_RMSE+x}" ]]; then printf '%s' "\$STUB_RMSE"; exit 1; fi
fi
exec "$real_magick" "\$@"
STUB
cat > "$S/pdfinfo" <<STUB
#!/usr/bin/env bash
# STUB_NO_SIZES: hide per-page sizes (the -f/-l form) so only rasters can reveal a size change
if [[ -n "\${STUB_NO_SIZES:-}" && "\${1:-}" == -f ]]; then exit 0; fi
exec "$real_pdfinfo" "\$@"
STUB
cat > "$S/pdftoppm" <<STUB
#!/usr/bin/env bash
if [[ -n "\${STUB_PDFTOPPM_FAIL:-}" ]]; then echo "stub pdftoppm: boom" >&2; exit 1; fi
exec "$real_pdftoppm" "\$@"
STUB
chmod +x "$S"/*
stub_run() { # env-assignments are inherited from caller's exported vars
  RUN_PATH="$S:$PATH" run "$@"
}

# 1 ---------------------------------------------------------------------------
new_case; cp "$P/p1.pdf" "$B/doc.pdf"; cp "$P/p1.pdf" "$C/doc.pdf"
run "$B" "$C" "$O"
check "01 identical one-page documents are equal (exit 0)" "$([[ $status == 0 ]] && echo true)" "expected exit 0"
sz="$(magick identify -format '%wx%h' "$O/doc/historical-1.png" 2>/dev/null)"
check "01b resolution unchanged (300x400pt rasterised at 144 dpi = 600x800)" "$([[ $sz == 600x800 ]] && echo true)" "got '$sz'"

# 2 ---------------------------------------------------------------------------
new_case; cp "$P/p10.pdf" "$B/multi.pdf"; cp "$P/p10.pdf" "$C/multi.pdf"
run "$B" "$C" "$O"
check "02 identical ten-page documents are equal (zero-padded page names)" "$([[ $status == 0 && -z $err ]] && echo true)" "expected exit 0 and no output"
# rerun into the same out dir with 9-page docs: stale -10 raster must not matter
cp "$P/p9.pdf" "$B/multi.pdf"; cp "$P/p9.pdf" "$C/multi.pdf"
run "$B" "$C" "$O"
check "02b rerun in the same diff dir (10 pages then 9) ignores stale rasters" "$([[ $status == 0 && -z $err ]] && echo true)" "expected exit 0"
new_case; cp "$P/p100.pdf" "$B/long.pdf"; cp "$P/p100_page100.pdf" "$C/long.pdf"
run "$B" "$C" "$O"
check "02c 100 pages (-001 .. -100): only the changed page 100 is reported, 99 others equal" "$([[ $status == 1 && $err == *"long page 100:"* && $(grep -c "^long page " <<<"$err") == 1 ]] && echo true)" "expected exit 1 naming 'long page 100'"
# 3 ---------------------------------------------------------------------------
new_case; cp "$P/p10.pdf" "$B/multi.pdf"; cp "$P/p10_page7.pdf" "$C/multi.pdf"; cp "$P/p1s.pdf" "$B/other.pdf"; cp "$P/p1s.pdf" "$C/other.pdf"
run "$B" "$C" "$O"
pages_named="$(grep -c '^multi page ' <<<"$err")"
check "03 changed page 7 of 10 fails, naming document and page, and only that page" \
  "$([[ $status == 1 && $err == *"multi page 7:"* && $pages_named == 1 && $err != *"other"* ]] && echo true)" "expected exit 1 and one 'multi page 7:' line"

# 4 ---------------------------------------------------------------------------
new_case; cp "$P/p1s.pdf" "$B/a.pdf"; cp "$P/p1s.pdf" "$B/b.pdf"; cp "$P/p1s.pdf" "$C/a.pdf"
run "$B" "$C" "$O"
check "04a missing document in candidate fails" "$([[ $status == 1 && $err == *"Missing current fixture"*"b.pdf"* ]] && echo true)" "expected exit 1 naming b.pdf"
new_case; cp "$P/p1s.pdf" "$B/a.pdf"; cp "$P/p1s.pdf" "$C/a.pdf"; cp "$P/p1s.pdf" "$C/extra.pdf"
run "$B" "$C" "$O"
check "04b extra document in candidate fails" "$([[ $status == 1 && $err == *"Extra current fixture"*"extra.pdf"* ]] && echo true)" "expected exit 1 naming extra.pdf"

# 5 ---------------------------------------------------------------------------
new_case; cp "$P/p10.pdf" "$B/d.pdf"; cp "$P/p9.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "05a missing page (candidate 9, baseline 10) fails" "$([[ $status == 1 && $err == *"d: page count"*"10 pages"*"9 pages"* ]] && echo true)" "expected exit 1 page count message"
new_case; cp "$P/p9.pdf" "$B/d.pdf"; cp "$P/p10.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "05b extra page (candidate 10, baseline 9) fails" "$([[ $status == 1 && $err == *"d: page count"* ]] && echo true)" "expected exit 1 page count message"
new_case; cp "$P/p100.pdf" "$B/d.pdf"; cp "$P/p100_extra.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "05c extra page across the 100-page padding boundary fails" "$([[ $status == 1 && $err == *"d: page count"* ]] && echo true)" "expected exit 1"

# 6 ---------------------------------------------------------------------------
new_case; cp "$P/p10.pdf" "$B/d.pdf"; cp "$P/corrupt.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "06a corrupt candidate PDF fails with a message naming the document" "$([[ $status != 0 && $err == *"d:"* ]] && echo true)" "expected nonzero and 'd:' message"
new_case; cp "$P/p10.pdf" "$B/d.pdf"; cp "$P/truncated.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "06b truncated candidate PDF fails" "$([[ $status != 0 && $err == *"d:"* ]] && echo true)" "expected nonzero and 'd:' message"
new_case; cp "$P/corrupt.pdf" "$B/d.pdf"; cp "$P/p1s.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "06c corrupt baseline PDF fails" "$([[ $status != 0 && $err == *"d:"* ]] && echo true)" "expected nonzero and 'd:' message"
new_case; cp "$P/p1s.pdf" "$B/d.pdf"; cp "$P/p1s.pdf" "$C/d.pdf"
STUB_PDFTOPPM_FAIL=1 stub_run "$B" "$C" "$O"
check "06d pdftoppm failing makes the run fail with its message" "$([[ $status != 0 && $err == *"pdftoppm failed"* && $err == *boom* ]] && echo true)" "expected nonzero and 'pdftoppm failed'"
# missing tools: a PATH holding only the tools the script needs, minus one
mkpath() { # dir, tool-to-omit
  rm -rf "$1"; mkdir -p "$1"; local t p
  for t in dirname basename mkdir rm awk sed pdfinfo pdftoppm magick; do
    [[ "$t" == "$2" ]] && continue
    p="$(command -v "$t")" && ln -s "$p" "$1/$t"
  done
}
for tool in magick pdftoppm pdfinfo; do
  new_case; cp "$P/p1s.pdf" "$B/d.pdf"; cp "$P/p1s.pdf" "$C/d.pdf"
  mkpath "$T/path-no-$tool" "$tool"
  RUN_PATH="$T/path-no-$tool" run "$B" "$C" "$O"
  check "06e missing tool '$tool' fails with a clear message" "$([[ $status != 0 && $err == *"'$tool' not found"* ]] && echo true)" "expected nonzero and message"
done
new_case; cp "$P/p1s.pdf" "$B/d.pdf"; cp "$P/p1s.pdf" "$C/d.pdf"
mkpath "$T/path-all" none
RUN_PATH="$T/path-all" run "$B" "$C" "$O"
check "06f control: the reduced PATH with every tool present passes" "$([[ $status == 0 ]] && echo true)" "expected exit 0"

# 7 ---------------------------------------------------------------------------
metric_case() { # label, SSIM-output|-, RMSE-output|-
  new_case; cp "$P/p1s.pdf" "$B/d.pdf"; cp "$P/p1s.pdf" "$C/d.pdf"
  ( [[ "$2" != "-" ]] && export STUB_SSIM="$2"; [[ "$3" != "-" ]] && export STUB_RMSE="$3"; stub_run "$B" "$C" "$O"; echo "$status" > "$T/st"; echo "$err" > "$T/er" )
  status="$(cat "$T/st")"; err="$(cat "$T/er")"
}
metric_case x "" -;        check "07a empty SSIM metric fails" "$([[ $status != 0 && $err == *"could not read"* ]] && echo true)" "expected failure"
metric_case x - "";        check "07b empty RMSE metric fails" "$([[ $status != 0 && $err == *"could not read"* ]] && echo true)" "expected failure"
metric_case x "garbage" -; check "07c garbage SSIM metric fails" "$([[ $status != 0 && $err == *"could not read"* ]] && echo true)" "expected failure"
metric_case x - "oops (xyz)"; check "07d non-numeric RMSE metric fails" "$([[ $status != 0 && $err == *"could not read"* ]] && echo true)" "expected failure"
metric_case x "0 (nan)" -; check "07e nan SSIM metric fails" "$([[ $status != 0 ]] && echo true)" "expected failure"
metric_case x "0.5" "0.5"; check "07f metric without the parenthesised value fails" "$([[ $status != 0 ]] && echo true)" "expected failure"

# 8 ---------------------------------------------------------------------------
new_case; cp "$P/p1.pdf" "$B/d.pdf"; cp "$P/p1_tall.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "08a differing media boxes fail" "$([[ $status == 1 && $err == *"media boxes differ"* ]] && echo true)" "expected exit 1"
new_case; cp "$P/p1.pdf" "$B/d.pdf"; cp "$P/p1_tall.pdf" "$C/d.pdf"
STUB_NO_SIZES=1 stub_run "$B" "$C" "$O"
check "08b differing raster dimensions fail explicitly even if sizes were not seen" "$([[ $status == 1 && $err == *"raster dimensions differ (600x800 vs 600x1000)"* ]] && echo true)" "expected exit 1 with dimensions"

# 9 ---------------------------------------------------------------------------
new_case; cp "$P/p1.pdf" "$B/d.pdf"; cp "$P/p1_mark15.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "09a sub-threshold change (RMSE ~0.043 < 0.05, SSIM > 0.98) still passes" "$([[ $status == 0 && -z $err ]] && echo true)" "expected exit 0"
new_case; cp "$P/p1.pdf" "$B/d.pdf"; cp "$P/p1_mark18.pdf" "$C/d.pdf"
run "$B" "$C" "$O"
check "09b just-over-threshold change (RMSE ~0.052 > 0.05) fails" "$([[ $status == 1 && $err == *"d page 1: SSIM="* ]] && echo true)" "expected exit 1"
metric_case x "0.5 (0.02)" "10 (0.05)";    check "09c boundary: SSIM exactly 0.98 and RMSE exactly 0.05 pass" "$([[ $status == 0 ]] && echo true)" "expected pass"
metric_case x "0.5 (0.0201)" "10 (0.01)";  check "09d SSIM just under 0.98 fails" "$([[ $status == 1 && $err == *"d page 1: SSIM=0.9799 RMSE=0.01"* ]] && echo true)" "expected fail"
metric_case x "0.5 (0.001)" "10 (0.0501)"; check "09e RMSE just over 0.05 fails" "$([[ $status == 1 && $err == *"RMSE=0.0501"* ]] && echo true)" "expected fail"
# filtering: fourth argument, applied to baseline and candidate names alike
new_case; cp "$P/p1s.pdf" "$B/attendance-a.pdf"; cp "$P/p1s.pdf" "$B/other-b.pdf"; cp "$P/p1s.pdf" "$C/attendance-a.pdf"; cp "$P/p1s.pdf" "$C/other-c.pdf"
run "$B" "$C" "$O" "attendance-*"
check "09f filter 'attendance-*' ignores baseline and candidate documents outside it" "$([[ $status == 0 && -z $err ]] && echo true)" "expected exit 0"
run "$B" "$C" "$O"
check "09g without a filter the missing and extra documents are both reported (exit 2)" "$([[ $status == 2 ]] && echo true)" "expected exit 2"

# exit-status convention --------------------------------------------------------
new_case; for i in 1 2 3; do cp "$P/p1s.pdf" "$B/d$i.pdf"; done
run "$B" "$C" "$O"
check "10a exit status is the failure count (3 failures -> 3)" "$([[ $status == 3 ]] && echo true)" "expected 3"
new_case; for ((i = 0; i < 256; i++)); do printf 'x' > "$B/d$i.pdf"; done
run "$B" "$C" "$O"
check "10b 256 failures cannot wrap to 0: exit is capped at 255" "$([[ $status == 255 ]] && echo true)" "expected 255"
new_case
run "$B" "$C" "$O"
check "10c no baseline documents is an error, not a pass" "$([[ $status == 1 && $err == *"No historical PDF fixtures"* ]] && echo true)" "expected exit 1"

echo "----"
echo "$pass passed, $failed failed"
[[ "$failed" == 0 ]]

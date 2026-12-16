#!/usr/bin/env bash
# Render the print targets afresh and compare them with the frozen reference in
# frontend/test-fixtures/pdf-parity/reference/<target>/.
# usage: compare-print-reference.sh [target ...]
# targets: attendance paired odd covers marking-all completed-all lesson (default: all)
# Per target the script (1) renders, (2) requires the same set of documents,
# (3) runs compare-pdfs.sh (SSIM >= 0.98, RMSE <= 0.05, 144 dpi; unchanged), and
# (4) runs a strict per-page `pdftotext -layout` equality check on top of it.
# Exit status: number of failures (capped at 255); 0 only when everything matched.
# The historical comparison that the attendance render performs is reported
# separately and never counted as a pass or a failure of this script.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
frontend="$root/frontend"
reference_root="$frontend/test-fixtures/pdf-parity/reference"
render_dir="$root/tmp/pdf-parity/html-current"
work_root="$root/tmp/pdf-parity/print-reference"
all_targets=(attendance paired odd covers marking-all completed-all lesson)

for tool in node pdfinfo pdftoppm pdftotext magick awk; do
  command -v "$tool" >/dev/null 2>&1 || { echo "compare-print-reference.sh: required tool '$tool' not found" >&2; exit 1; }
done

targets=("$@")
(( ${#targets[@]} )) || targets=("${all_targets[@]}")

total=0
page_count() { pdfinfo "$1" 2>/dev/null | awk '/^Pages:/ {print $2}'; }

# Text of one page, layout preserved, form feeds removed.
page_text() { pdftotext -layout -f "$2" -l "$2" "$1" - 2>/dev/null | tr -d '\f'; }

for target in "${targets[@]}"; do
  case "$target" in
    attendance) render_args=() ;;
    paired|odd|covers|marking-all|completed-all) render_args=("$target") ;;
    lesson) render_args=() ;;
    *) echo "FAIL $target: unknown target (known: ${all_targets[*]})" >&2; total=$((total + 1)); continue ;;
  esac
  reference="$reference_root/$target"
  if [[ ! -d "$reference" ]] || ! compgen -G "$reference/*.pdf" >/dev/null; then
    echo "FAIL $target: no reference PDFs in $reference" >&2; total=$((total + 1)); continue
  fi
  fresh="$work_root/$target/fresh"
  diffs="$work_root/$target/diffs"
  rm -rf "$render_dir" "$work_root/$target"
  mkdir -p "$fresh" "$diffs" "$render_dir"
  failures=0
  note=""

  # 1. Render.
  render_log="$work_root/$target/render.log"
  render_status=0
  if [[ "$target" == lesson ]]; then
    (cd "$frontend" && node scripts/browser-tests/test-lesson-plan-pdf.mjs "$fresh") >"$render_log" 2>&1 || render_status=$?
  else
    (cd "$frontend" && node scripts/browser-tests/run-attendance-html-visual.mjs "${render_args[@]}") >"$render_log" 2>&1 || render_status=$?
    if compgen -G "$render_dir/*.pdf" >/dev/null; then cp "$render_dir"/*.pdf "$fresh"/; fi
  fi
  if [[ "$target" == attendance ]]; then
    # The attendance render ends with the HISTORICAL comparison; its exit status
    # is the number of failing historical pages. Preserved evidence, not ours.
    note=" [historical comparison: $render_status failures (preserved, expected 46)]"
    echo "attendance: historical comparison: $render_status failures (preserved, expected 46)"
    if (( render_status != 46 )); then
      echo "FAIL attendance: historical comparison reported $render_status failures, expected 46 (render problem or historical evidence changed); see $render_log" >&2
      failures=$((failures + 1))
    fi
  elif (( render_status != 0 )); then
    echo "FAIL $target: render exited $render_status; see $render_log" >&2
    failures=$((failures + 1))
  fi

  # 2. Same set of documents.
  shopt -s nullglob
  ref_names=(); fresh_names=()
  for f in "$reference"/*.pdf; do ref_names+=("$(basename "$f")"); done
  for f in "$fresh"/*.pdf; do fresh_names+=("$(basename "$f")"); done
  shopt -u nullglob
  for n in "${ref_names[@]}"; do
    [[ -f "$fresh/$n" ]] || { echo "FAIL $target: missing document $n (in reference, not rendered)" >&2; failures=$((failures + 1)); }
  done
  for n in "${fresh_names[@]}"; do
    [[ -f "$reference/$n" ]] || { echo "FAIL $target: extra document $n (rendered, not in reference)" >&2; failures=$((failures + 1)); }
  done

  # 3. Visual comparison (unchanged comparator).
  cmp_status=0
  bash "$root/scripts/pdf-parity/compare-pdfs.sh" "$reference" "$fresh" "$diffs" || cmp_status=$?
  failures=$((failures + cmp_status))

  # 4. Strict text check per page.
  for n in "${ref_names[@]}"; do
    [[ -f "$fresh/$n" ]] || continue
    rp="$(page_count "$reference/$n")"; fp="$(page_count "$fresh/$n")"
    if [[ "$rp" != "$fp" ]]; then continue; fi  # already reported by the comparator
    for ((p = 1; p <= rp; p++)); do
      if [[ "$(page_text "$reference/$n" "$p")" != "$(page_text "$fresh/$n" "$p")" ]]; then
        echo "FAIL $target: ${n%.pdf} page $p: text differs from reference (pdftotext -layout)" >&2
        failures=$((failures + 1))
      fi
    done
  done

  if (( failures == 0 )); then
    echo "PASS $target: ${#ref_names[@]} documents match the reference$note"
  else
    echo "FAIL $target: $failures failure(s)$note"
  fi
  total=$((total + failures))
done

if (( total > 255 )); then total=255; fi
if (( total == 0 )); then echo "print reference: all ${#targets[@]} target(s) match"; else echo "print reference: $total failure(s)" >&2; fi
exit "$total"

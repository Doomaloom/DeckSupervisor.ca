#!/usr/bin/env bash
# Compare every baseline PDF ("historical") with its candidate ("current") PDF.
# usage: compare-pdfs.sh <baseline-dir> <candidate-dir> <diff-out-dir> [filename-glob]
# Exit status: number of failures, capped at 255 (so it can never wrap to 0);
# 0 only when every document and page matched. Missing tools exit 1.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
historical_dir="${1:-$root/frontend/test-fixtures/pdf-parity/historical}"
current_dir="${2:-$root/tmp/pdf-parity/current}"
diff_dir="${3:-$root/tmp/pdf-parity/diffs}"
fixture_filter="${4:-*}"
mkdir -p "$diff_dir"

for tool in pdfinfo pdftoppm magick awk sed; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "compare-pdfs.sh: required tool '$tool' not found on PATH" >&2
    exit 1
  fi
done

failures=0
fail() { echo "$1" >&2; failures=$((failures + 1)); }

number_re='^([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?$'

# Fill the named associative array with page-number -> png path for every
# "<prefix>-<digits>.png" file. Poppler zero-pads the number to the width of the
# page count (-1 .. -9, -01 .. -10, -001 .. -100), so parse it numerically.
collect_pages() {
  local -n out_map="$1"; local prefix="$2" f n
  out_map=()
  for f in "$prefix"-*.png; do
    n="${f##*-}"; n="${n%.png}"
    [[ "$n" =~ ^[0-9]+$ ]] || continue
    out_map[$((10#$n))]="$f"
  done
}

shopt -s nullglob
goldens=("$historical_dir"/$fixture_filter.pdf)
if (( ${#goldens[@]} == 0 )); then
  echo "No historical PDF fixtures found in $historical_dir" >&2
  exit 1
fi

for historical in "${goldens[@]}"; do
  name="$(basename "$historical" .pdf)"
  current="$current_dir/$name.pdf"
  if [[ ! -f "$current" ]]; then echo "Missing current fixture: $current" >&2; failures=$((failures + 1)); continue; fi
  if ! historical_info="$(pdfinfo "$historical" 2>&1)"; then fail "$name: pdfinfo failed on baseline: $historical_info"; continue; fi
  if ! current_info="$(pdfinfo "$current" 2>&1)"; then fail "$name: pdfinfo failed on candidate: $current_info"; continue; fi
  historical_pages="$(awk '/^Pages:/ {print $2}' <<<"$historical_info")"
  current_pages="$(awk '/^Pages:/ {print $2}' <<<"$current_info")"
  if ! [[ "$historical_pages" =~ ^[0-9]+$ && "$current_pages" =~ ^[0-9]+$ ]] || (( historical_pages < 1 || current_pages < 1 )); then
    fail "$name: could not read a valid page count (baseline='$historical_pages' candidate='$current_pages')"; continue
  fi
  if (( historical_pages != current_pages )); then
    fail "$name: page count or media boxes differ (baseline $historical_pages pages, candidate $current_pages pages)"; continue
  fi
  if ! historical_size="$(pdfinfo -f 1 -l "$historical_pages" "$historical" 2>/dev/null | awk '/^Page +[0-9]+ size:|^Page size:/ {print $0}')" ||
     ! current_size="$(pdfinfo -f 1 -l "$current_pages" "$current" 2>/dev/null | awk '/^Page +[0-9]+ size:|^Page size:/ {print $0}')"; then
    fail "$name: pdfinfo failed while reading page sizes"; continue
  fi
  if [[ "$historical_size" != "$current_size" ]]; then
    fail "$name: page count or media boxes differ"; continue
  fi
  pair_dir="$diff_dir/$name"; mkdir -p "$pair_dir"
  # Drop rasters left by an earlier run so stale pages can never be compared.
  rm -f "$pair_dir"/historical-*.png "$pair_dir"/current-*.png "$pair_dir"/difference-*.png
  if ! err="$(pdftoppm -r 144 -png "$historical" "$pair_dir/historical" 2>&1 >/dev/null)"; then
    fail "$name: pdftoppm failed on baseline: $err"; continue
  fi
  if ! err="$(pdftoppm -r 144 -png "$current" "$pair_dir/current" 2>&1 >/dev/null)"; then
    fail "$name: pdftoppm failed on candidate: $err"; continue
  fi
  declare -A old_pngs new_pngs
  collect_pages old_pngs "$pair_dir/historical"
  collect_pages new_pngs "$pair_dir/current"
  if (( ${#old_pngs[@]} != historical_pages || ${#new_pngs[@]} != current_pages )); then
    fail "$name: expected $historical_pages rasterised pages, found ${#old_pngs[@]} (baseline) and ${#new_pngs[@]} (candidate)"; continue
  fi
  for ((page = 1; page <= historical_pages; page++)); do
    suffix="$page"
    old="${old_pngs[$page]:-}"; new="${new_pngs[$page]:-}"
    if [[ -z "$old" || -z "$new" ]]; then fail "$name page $page: rasterised page image missing"; continue; fi
    if ! dimensions_old="$(magick identify -format '%wx%h' "$old" 2>&1)" || ! dimensions_new="$(magick identify -format '%wx%h' "$new" 2>&1)"; then
      fail "$name page $page: magick identify failed: ${dimensions_old:-} ${dimensions_new:-}"; continue
    fi
    if [[ "$dimensions_old" != "$dimensions_new" ]]; then
      fail "$name page $page: raster dimensions differ ($dimensions_old vs $dimensions_new)"; continue
    fi
    ssim_error="$(magick compare -metric SSIM "$old" "$new" null: 2>&1 | sed -n 's/.*(\([^)]*\)).*/\1/p' || true)"
    rmse="$(magick compare -metric RMSE "$old" "$new" null: 2>&1 | sed -n 's/.*(\([^)]*\)).*/\1/p' || true)"
    if ! [[ "$ssim_error" =~ $number_re && "$rmse" =~ $number_re ]]; then
      fail "$name page $page: could not read SSIM/RMSE metrics (SSIM output='$ssim_error' RMSE output='$rmse')"; continue
    fi
    ssim="$(awk -v error="$ssim_error" 'BEGIN { print 1 - error }')"
    magick compare "$old" "$new" "$pair_dir/difference-$suffix.png" 2>/dev/null || true
    if ! awk -v s="$ssim" -v r="$rmse" 'BEGIN { exit !(s >= .98 && r <= .05) }'; then
      echo "$name page $page: SSIM=$ssim RMSE=$rmse" >&2; failures=$((failures + 1))
    fi
  done
  unset old_pngs new_pngs
done

# Candidate documents (same filename filter) that have no baseline.
for current in "$current_dir"/$fixture_filter.pdf; do
  if [[ ! -f "$historical_dir/$(basename "$current")" ]]; then
    fail "Extra current fixture with no baseline: $current"
  fi
done

if (( failures > 255 )); then failures=255; fi
exit "$failures"

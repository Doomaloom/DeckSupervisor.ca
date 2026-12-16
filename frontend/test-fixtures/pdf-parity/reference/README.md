# Print reference

Frozen output of the reviewed current print code, taken at `6d53d59` (after the Splash Private correction). Later refactors compare a fresh render with these PDFs to show that printing did not change. See D33 and D34 in `docs/architecture/decisions.md` and "Attendance print review" in `docs/architecture/delivery.md`.

| Folder | Source | Documents | Pages |
| --- | --- | --- | --- |
| `attendance/` | `run-attendance-html-visual.mjs` (default target) | 23 | 46 |
| `paired/` | `... paired` | 1 | 2 |
| `odd/` | `... odd` | 1 | 4 |
| `covers/` | `... covers` | 1 | 4 |
| `marking-all/` | `... marking-all` | 7 | 8 |
| `completed-all/` | `... completed-all` | 23 | 47 |
| `lesson/` | `frontend/scripts/browser-tests/test-lesson-plan-pdf.mjs <dir>` | 8 | 22 |

`manifest.tsv` lists every page: target, file, page count, page number, page size in points and the sha256 of the page's 144 dpi PNG.

Each target was rendered twice into separate folders. Every page was byte-identical between the two runs at 144 dpi. The `attendance` pages equal the reviewed post-fix run, and the other six targets equal the earlier baseline renders, page for page. This follows D34 (two clean, identical runs).

## Data

The fixtures come from `frontend/src/workflows/swimming/print/attendance/visualFixture.ts` and the render scripts (names such as Avery Adams, Blair Brown, Casey Chen, Alex Instructor, Alex Synthetic, barcode 00123, "Main Pool"). They contain no real records. The PDF metadata holds no local paths or user names.

## Tool versions

- Chromium 159.0.8154.58 (headless, Playwright core 1.62), Node v26.14.0
- `pdftoppm`, `pdftotext`, `pdfinfo` 26.11.0 (Poppler)
- ImageMagick 7.1.2-36 Q16-HDRI

## How the comparison works

- PDF bytes differ between renders (creation and modification dates), so bytes are never compared. The comparison is visual.
- `scripts/pdf-parity/compare-pdfs.sh` rasterises at 144 dpi and requires SSIM at least 0.98 and RMSE at most 0.05 per page. Those thresholds are unchanged.
- `scripts/pdf-parity/compare-print-reference.sh` adds a strict check: `pdftotext -layout` of every page must equal the reference text exactly. A single changed word fails even when the pixels stay inside the thresholds.
- The PNG hashes in the manifest identify an exact run on the tool versions above. A different Chromium, Poppler or ImageMagick can change hashes without any application change. Recheck the tools before blaming an edit.

## Historical fixtures

`../historical/` and its comparison are separate preserved evidence. All 46 attendance pages still fail it by design (`npm run test:attendance-html-visual` exits 46). `compare-print-reference.sh` reports that number on its own line for the attendance target, never counts it as a pass, and checks that it is still 46.

## Run it

From `frontend/`: `npm run test:print-reference` (all targets) or `npm run test:print-reference -- paired covers`. The script can be run from any directory: `bash scripts/pdf-parity/compare-print-reference.sh [target ...]`. Output goes to `tmp/pdf-parity/print-reference/<target>/` (fresh PDFs, diff images, render log). Exit status is the failure count.

## Regenerate

Only after a reviewed, intended print change. For each target, render twice into separate folders, rasterise with `pdftoppm -r 144 -png`, require every page hash to be identical between the runs, review the changed pages visually, then copy the PDFs of one run into the target folder and rebuild `manifest.tsv` and this README's tool versions. Replace the reference in a commit of its own that names the intended change and its reviewer.

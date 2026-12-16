# F2 area split: Results

## Module map

| File | Before (lines) | After (lines) | Owns |
|---|---|---|---|
| `features/results/Results.component.tsx` | 344 | 328 | `SupervisorResults`, `ResultsView` (all state, effects, closures, JSX) |
| `features/results/assessment/resultsByClass.ts` | - | new | `resultsByClass`: per-class reads, concurrency four, merge |
| `features/results/components/usePhone.ts` | - | new | `usePhone` (whole hook, `(max-width: 767.98px)`) |
| `features/results/resultsErrors.ts` | - | new | `errorMessage`, `OutcomeRefused` |
| `features/results/resultsTypes.ts` | - | new | `PrintFor`, `ClassView` types |

Bodies are byte-identical (cut and pasted by exact text; only `export` added). 25 file-local symbols un-exported (list in `f2-deadcode-lib.md`, results section; no importer, no `vi.mock` by name).

## Pinning tests

- Concurrency four, order, partial failure of class reads: `Results.sync.characterization.test.tsx` (negative control: concurrency 3 fails "at most four class reads...").
- Attendance queue, revisions, late responses, 409 refresh: same file; marking and refusals: `Results.audit.test.tsx`, `cardMarking.test.ts`, `MarkReportCardModal.test.tsx`.
- Print payloads and hidden info: `Results.printing.characterization.test.tsx`, `completedPrint.test.ts`.
- Identity/local persistence: `deviceIdentity.characterization.test.ts`, `identity.test.ts`.
- Phone layout query: no test existed; `usePhone.test.tsx` added (fails if the query string changes).

## Deliberately not split

The closure-heavy parts of `ResultsView` (refresh, run, attendance queue, sendAttendance, saveMarks, print jobs, oddity fixes, JSX blocks) share about 20 `useState`/`useRef` values and refresh through `dataRef`/`registryRef`/`mounted`/`working`. Extracting them would change hook order or callback identity or require rewrites; that is F3-F5 work (Redux), not a whole-declaration move.

## Inputs for F3-F5

- Server data: registry, results (records, conflicts, history), grants (RTK Query per class, concurrency four preserved).
- Selection: `open`, `marking`, `printFor`, `oddityOpen`, filters (instructor, service, search).
- Local draft: `choices` (identity reconciliation), `printChoices`.
- Browser-held: `result-display-package:<session>` (localStorage, scoped), ignored oddities (`results-oddities-ignored:<session>`), card alignment, local export registry.
- Refs that must stay outside the store: `mounted`, `working`, attendance queue, `dataRef`/`registryRef`.

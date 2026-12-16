# F2 area split: Print

Base f41bafe. Area: `frontend/src/features/decksupervisor/Print/**`, `frontend/src/workflows/swimming/print/**`.

## Module map

| File | Before | After | Owns |
|---|---|---|---|
| `Print/Print.logic.ts` | 1,349 | 1,301 | `usePrintLogic` (state, effects, print handlers), `BlockedPrintJob`; re-exports `SCHEMATIC_SCALE_*` for `Print.component.tsx` |
| `Print/printOptionLimits.ts` | - | 27 | font-size and schematic-scale limits and clamps |
| `Print/printPdfHelpers.ts` | - | 28 | `concatPdfs` (dynamic `shared/pdf` import), `groupRostersByInstructor` |
| `Print/utils/printPayloads.ts` | 617 | 5 | barrel: same public names as before |
| `Print/utils/printSessionLabels.ts` | - | 186 | date range / weeks / week number / mini-session lesson day / progress label |
| `Print/utils/printRosterGroups.ts` | - | 40 | `buildRosterGroupsForPrint` (storage read + custom roster merge) |
| `Print/utils/masterlistPayload.ts` | - | 148 | masterlist payload types and `buildMasterlistRequestBody` |
| `Print/utils/schematicPayloads.ts` | - | 253 | schematic payload types, print context, payloads, prefetch payloads (cache keys) |

`workflows/swimming/print/**` unchanged; the `attendance/templates` directory is untouched. No file there is over 290 lines apart from data (`completedPrintMap.json`, templates).

## Pinning tests per regression

- Stale preview / object URL leaks: `Print.popups.characterization.test.tsx` "preview object URLs" (debounce, revoke on close, unmount, late result, replacement).
- Reordered cache keys: `Print.popups.characterization.test.tsx` "builds the schematic cache key from the exact JSON payload"; `services/printCachePrefetch.characterization.test.ts` (exact key order); `utils/printPayloads.test.ts`.
- Popup opened after an await: `Print.popups.characterization.test.tsx` "popup is opened synchronously..." (schematic, masterlist, instructor sheets, Day 1), `PrintUpdates.characterization.test.tsx`.
- Output bytes: `npm run test:print-reference` after each extraction commit.

## Deliberately not split

`usePrintLogic` is one hook whose effects, handlers and state close over each other (`handlePrint*` retry closures capture render-time values, pinned by "retry uses the data captured at the original attempt"). Splitting it into several hooks would change hook order and closure capture. Only its two pure, closure-free helpers were extracted. `buildRosterGroupsForDay`, `buildSchematicPayload`, `getCachedSchematicPdf` inside the hook close over hook state and would need signature changes. Print components are already small (all under 275 lines).

## Inputs for F3-F5

- Server data: print-update queue metadata (`PrintUpdatesModal.logic.ts`, planned first RTK Query endpoint).
- Selection: `activeModal`, `activeInfo`, selected instructor.
- Local draft: day 1 / masterlist / instructor extras, schematic options and scale, cover orientations; masterlist format options also persisted via `setMasterlistDraftOptions` (browser-held).
- Browser-held: preview object URLs (must be revoked by their owner), `blockedPrintJob` (holds a Blob and retry closure; not serialisable, keep out of Redux), IndexedDB print PDF cache.

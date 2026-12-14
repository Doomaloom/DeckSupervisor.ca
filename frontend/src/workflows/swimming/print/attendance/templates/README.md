# Historical attendance templates

These 23 files are copied from commit `c315c452d8c0b3aabfff324f702f89aee3ce8a2e`
and are the production source of truth for attendance printing.

The filename without `.html` is the template key. `SplashFitness.html` is the
fallback for unknown keys. Each file must retain the `instructor`, `start_time`,
`session`, `location`, and `barcode` placeholders, the `attendance-rows` body,
the `student-rows` header, and the `.break-before-page` front/back boundary.

Template scripts are deliberately stripped before the browser mounts a print
document. Shared local replacements for the Tailwind utilities and bundled font
aliases live in `../attendanceCompatibility.css`.

After editing a template, run:

```bash
npm run test:attendance-html-visual -- Splash1
```

Substitute the applicable template key when targeting another sheet.

## Weekly marking template

`SkillMarking.html` is a separate, dynamically filled attendance-style sheet.
`buildSkillMarkingDocument.ts` fills the class metadata and rotates the saved
plan's skill and sub-skill headers, retaining student-name rows, black grid borders, and landscape printing. Daily
attendance fields are omitted; names come from matching local roster data when
available. It does not change
the historical templates. Up to 32 criteria fit across one sheet. Denser plans continue on additional
sheets; classes over fourteen students continue with the remaining names.
Without roster data, ten blank student rows are provided.

Run `npm run test:attendance-html-visual -- marking-all` to generate the marking,
continuation, private-curriculum, and empty-plan visual fixtures.

## Completed session sheets

The optional `roster.completed` input prints the class's ordinary blank sheet
(the same rows, "Absent/Present" prompt and [Day 1]–[Day 14] slots) and lays
pen-style marks over it so it reads like a sheet filled in by hand: zero to
three blue ✓ strokes in each mapped skill cell, and a handwritten P or A over
the [Day n] slot of each lesson date (lesson dates in order; a continuation
sheet numbers its slots on from Day 15). Marks are seeded SVG strokes from
`../handMarks.ts`, sized by `HAND_MARK_CSS` in `../completedAttendance.ts`.
Administrative columns stay blank. Each student must have a resolved local name, stable enrollment ID,
and accepted results; unresolved conflicts or a mismatched curriculum block
completed printing. Private classes use their swimmers' assessed level sheets,
since the private reference sheet has no individual skill columns.

`completedPrintMap.json` pins each printed column to its curriculum skill ID,
including repeated numbers and component columns. The generator checks the
actual header text against the tablet catalog before writing the mapping.
`npm run generate:lesson-skills` regenerates this mapping too. The tablet sibling
checkout must be available; commit and review the generated outputs together.

`roster.completed.options` (`CompletedPrintOptions`, all optional) chooses what is laid over the sheet:
`attendance` (P/A, default true), `skillChecks` (check strokes, default true), `completion` (C/I and
register-in level, default true) and `highlights` (default **false**: light yellow `.hand-highlight` shading,
the report card's colour, on each mapped skill cell with fewer than 3 checks; it lies inside the cell
borders behind the strokes and changes no geometry). `buildCompletedClass(input, options)` passes them through.
Fixtures: `completed-Splash7+highlights+noAttendance+noChecks+noCompletion` (any subset of the flags).

A completed sheet is the Print page's blank instructor sheet for the same class with the marks
added: the same level template, one table for the whole class (a long class runs onto the next
printed page exactly as the blank one does) and the levels of a mixed class paired on one page.
The `[Day n]` line stays one run of text; P and A sit in a hidden, out-of-flow copy of the line
(`.hand-days`) so the text wraps exactly as on the blank sheet. Only sessions over fourteen lesson
dates continue on another sheet, whose slots number on from `[Day 15]`.
The current catalog's OR skills remain single assessment skills; separate
required components are never added together to invent extra earned checks.

Run `npm run test:run -- src/workflows/swimming/print/attendance` and
`npm run test:attendance-html-visual -- completed-all`. The latter produces
synthetic PDFs for every assessable level and a 20-swimmer class; `completed-paired` is a mixed class
(compare it with the blank `paired` fixture).
Blank-sheet visual parity remains `npm run test:attendance-html-visual -- all`.

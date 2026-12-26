# DEC-90 · Supervisor review

Build from `frontend` with `node_modules/.bin/vite build --config design/report-review/vite.config.mjs`. Serve `dist-phone/design/report-review/index.html` with the preview fonts. The demo shares the first study’s shell. No production routes or live records are involved.

The supervisor opens directly to discrepancies between repeated criteria on a swimmer’s report card. The study compares five ways of working through that list.

| Design | Review workflow |
| --- | --- |
| Inbox | Select an issue and compare marks beside the list. On a phone, return to the list from the detail screen. |
| Rows | Filter by instructor. Issues always appear by class in schedule order. Expand a row for actions. Both `#rows` and `#rows/class` open this view. |
| Swimmer | Finish the flagged sections of one swimmer’s card before moving to the next. |
| Patterns | Find repeated discrepancies by level and wording, then decide each swimmer’s case individually. |
| Focus | Compare the effects of the two possible corrections for one discrepancy at a time. |

All designs start with separate copies of the same fictional session. The app’s `findOddities` and `planOddityFix` functions calculate discrepancies and propose corrections. Applying a correction recalculates the swimmer’s report card from simulated attempts in memory. Ignore leaves the marks intact. Reset restores the current design. Reloading restores every design.

Try Avery Chen’s rhythmic kick, Clara Scott’s two mismatches or a search for class 3044 in Inbox. Use **Attendance and skills** for read-only lookup across all 72 swimmers, including cards with no flags. The app sidebar supplies context only.

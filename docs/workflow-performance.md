# Browser workflow timings

[Open the interactive code review](workflow-performance.html) to compare 32
changes across eight workflows. Press `/` to find a file, function or commit.
Select a file path to copy its starting line for your editor, or copy the Git
command to compare the full files. Each workflow includes a regression test.

The excerpts and tests come from the revisions shown in the report. Timings
and request counts cover the whole action. The offline file also includes
timing replays, an app walkthrough and a synthetic 20-class CSV.

These measurements compare `464a829` with the application at `e8c59f6` on the
`optimize` branch. Each entry is the median of five local Chromium trials with
the production frontend, Go API, disposable PostgreSQL database, local gateway
and synthetic sign-in provider. The supervisor's CSV has 20 classes and 160
swimmers. Each trial gets a fresh browser context.

| Action and end point | Browser API calls, before → after | Local ms, before → after | With 120 ms per API call, before → after |
| --- | ---: | ---: | ---: |
| Sign in until Home lists the session | 6 → 1 | 680 → 100 | 981 → 217 |
| Reload signed-in Home | 6 → 1 | 712 → 149 | 997 → 230 |
| Select CSV until the existing session choice appears | 2 → 1 | 482 → 98 | 598 → 229 |
| Confirm existing session until overview | 68 → 3 | 3,914 → 648 | 6,030 → 931 |
| Select CSV until the new session choice appears | 2 → 1 | 516 → 112 | 633 → 229 |
| Confirm new session until instructor names can be saved | 74 → 5 | 5,196 → 952 | 7,463 → 1,400 |
| Save instructor names until schedule editor appears | 3 → 3 | 189 → 192 | 389 → 393 |
| Return to Home | 2 → 1 | 365 → 98 | 498 → 215 |
| Reopen completed session until overview | 4 → 1 | 1,015 → 116 | 1,281 → 232 |
| Open Print until the whole team's page count appears | 8 → 1 | 3,141 → 915 | 3,657 → 1,031 |
| Open Rosters until names appear and initial reads settle | 7 → 1 | 1,469 → 146 | 1,796 → 262 |
| Open Attendance and Results until all 20 class cards are present | 22 → 1 | 1,427 → 238 | 2,089 → 358 |
| Change first attendance mark until the saved count updates | 23 → 2 | 1,482 → 225 | 2,223 → 422 |
| Change attendance again until the saved count updates | 22 → 1 | 1,303 → 130 | 1,900 → 242 |

The first attendance change includes saving a recovery key. The repeat change
uses an existing key and was timed in a separate five-trial run. A change only
counts as saved when the server acknowledges it and the displayed count changes.

The draft instructor form was editable in 10 ms on both builds with the added
delay. The new-session measurement above includes the background registration
that enables saving. Saving the names themselves took about the same time.

Rosters used to show the first name before checking current access, saved
levels and groups. Waiting for those checks moved first visible names from
40 to 114 ms locally and 42 to 235 ms with added delay. The table measures
the point when initial API calls have finished plus two idle animation frames.
Print can show individual previews before the full page count is known.

## Where the code changed

These links follow the current source tree. The [workflow code guide](workflow-code-guide.md)
traces what happens between files. The HTML report preserves the original
code and line numbers from the two benchmark builds, `464a829` and `e8c59f6`.

| Workflow | Entry point | What to look for |
| --- | --- | --- |
| Existing CSV | [v2RosterSync.ts:112](../frontend/src/features/decksupervisor/Rosters/v2RosterSync.ts#L112) | `resolveBatch` sends the class IDs and match keys together. |
| New session | [sessionImport.ts:158](../frontend/src/shared/csv/sessionImport.ts#L158) | `saveCsvSchedule` writes instructor slots, classes and lessons together. |
| Print | [Print.logic.ts:1181](../frontend/src/features/decksupervisor/Print/Print.logic.ts#L1181) | `buildDayOnePack` starts the Day 1 documents in parallel. |
| Results | [currentResults.ts:84](../frontend/src/features/results/assessment/currentResults.ts#L84) | The first page can cover up to 32 classes. |
| Attendance | [Results.component.tsx:837](../frontend/src/features/results/Results.component.tsx#L837) | `sendAttendance` uses the server receipt to update the day without reloading the class. |
| Rosters | [useRosterData.ts:190](../frontend/src/features/decksupervisor/Rosters/hooks/useRosterData.ts#L190) | A verified session from the page avoids a repeat read. |
| Reopen | [SessionSetup.tsx:59](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L59) | The setup page consumes the response from navigation. |
| Home | [authClient.ts:188](../frontend/src/lib/auth/authClient.ts#L188) | The first request can include both the account and the session lists. |

## Reading the numbers

The browser clock starts on the click or input change, or at document
navigation for a reload. The script checks the visible DOM on animation
frames. Times exclude human typing and decision time. The delay applies to
each browser API call independently, so concurrent calls overlap. It does
not throttle bandwidth or delay scripts and styles. Hosted authentication,
database connections, devices and actual networks will have different costs.

Counts include private workspace key requests and navigation to the destination.
An existing-session import therefore takes four calls including inspection,
down from 70. The [earlier CSV review](session-import-performance-review.md)
counted just import logic, excluding key management and navigation. The
corresponding request tests use 1, 20 and 80 classes. Large Results pages
and lesson plan selections can require additional bounded requests.

Setup and sign-in responses can be used once on the immediate transition.
An interrupted transition expires, and a later visit checks access again.
The roster and print update share a transaction. A failed local save can
still follow successful schedule or registration writes. Check the saved
state before retrying an interrupted import.

## Reproduce locally

Use the repository's schema QA prerequisites and installed frontend
dependencies. Run from the repository root with four free loopback ports.

```sh
(cd frontend && npm run build)
export SCHEMA_QA_PORT_BASE=28563 SCHEMA_QA_PREVIEW=1 SCHEMA_QA_TRIALS=5
for scenario in existing create; do
  for delay in 0 120; do
    SCHEMA_QA_SCENARIO="$scenario" SCHEMA_QA_API_DELAY_MS="$delay" \
      bash scripts/schema-qa.sh node frontend/scripts/schema-qa/measure-workflows.mjs
  done
done
```

The script prints samples and medians as JSON. Set `SCHEMA_QA_TRACE=1` to
inspect API start times and durations. For a baseline comparison, run the same
benchmark and QA harness against the older checkout's build, API and database
migrations. The harness only uses synthetic accounts and disposable data.

For rollout, apply the final migrations `0933` through `0946` in order before
the Go API and frontend. The measurements used disposable databases only.
If an environment ran intermediate versions of `0934` or `0935`, compare the
applied definitions with the final migrations before rolling forward.

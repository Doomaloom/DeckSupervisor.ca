# Browser workflow timings

[Open the workflow dashboard](workflow-optimization.html) for before-and-after
numbers and source locations. The [code guide](workflow-code-guide.md) follows
each action from the screen to the server.

## Workflow benchmarks

These timings describe the builds listed below. The [source links](#where-the-code-changed)
follow the current implementation, including the consolidated signed-in workflows.

The largest saving was assigning 20 classes. With 120 ms of added delay per
API call, saving the batch took **197 ms in one request**, down from **3,795 ms
in 20 requests**. The instructor CSV opened 583 ms sooner. Switching formats on
an already loaded print preview required no requests in this test. The final
Print action still checked the current plan.

The arrows below show before → after. The tables compare `67de45c` with
`78b6b54`. Both builds already include the
[earlier supervisor changes](#earlier-supervisor-work). Each figure is a
median of five local Chromium trials with a production frontend build, Go API,
disposable PostgreSQL, local gateway, synthetic accounts and synthetic classes.
The rightmost column adds 120 ms to every browser API request. Parallel requests
can overlap. The test does not simulate slow asset downloads or limited bandwidth.
These are local measurements. No production traffic was sampled.

### Supervisor

The CSV contained 20 classes and 160 swimmers. The selected-session upload
starts when the browser receives the file and includes matching. The two
confirmation rows start at the user's choice after matching.

| Action | API calls | Local ms | With 120 ms per call |
| --- | ---: | ---: | ---: |
| Sign in until Home lists the session | 1 → 1 | 101 → 98 | 217 → 217 |
| Reload signed-in Home | 1 → 1 | 125 → 147 | 228 → 228 |
| Upload a file from the selected session until the overview opens | 4 → 3 | 809 → 494 | 1,212 → 694 |
| Confirm a matching session until the overview opens | 3 → 3 | 664 → 464 | 916 → 667 |
| Confirm a new session until saving instructor names is enabled | 5 → 4 | 963 → 600 | 1,413 → 881 |
| Save five names until the schedule editor opens | 3 → 1 | 209 → 83 | 404 → 202 |
| Reopen a completed session | 1 → 1 | 116 → 116 | 232 → 233 |
| Open Print until all 45 pages are counted | 1 → 1 | 948 → 765 | 1,064 → 833 |
| Open Rosters until the initial reads settle | 1 → 1 | 147 → 147 | 262 → 264 |
| Open Results until all 20 class cards appear | 1 → 1 | 238 → 240 | 353 → 364 |
| Save the first attendance mark | 2 → 2 | 226 → 223 | 420 → 421 |
| Save the next mark | 1 → 1 | 130 → 122 | 248 → 245 |

- The name fields were editable in 10 ms on both builds. Saving waits for
  background registration. A single transaction creates the new session and
  its schedule. When the wizard already
  knows the next step, it saves that step with the names.
- A matching session still needs three calls after confirmation. The browser can
  check workspace access while the server matches swimmers. A failed match
  may leave an unused, time-limited workspace key, but no private roster is
  saved until both requests succeed. An optional overview on the save receipt
  avoids a later database read when the session and revision match.
- A separate five-trial Day 1 test measured the median longest animation-frame
  gap at **462 → 42 ms** after moving PDF generation to a worker. Five pages
  from the sample PDFs produced matching text and rendered pixels at 144 dpi.
  The browser still downloads the renderer when printing. Browsers that cannot
  start the worker use the existing renderer.
- Rosters, Results and attendance kept their request counts. Small timing
  differences in these rows do not establish a speedup. The first saved
  attendance mark requires a recovery key. Subsequent marks reuse it.
  The [receipt check](../frontend/src/features/results/assessment/attendance.ts#L60)
  also prevents a slow class refresh from hiding a newer mark.

### Instructor

Six classes with eight swimmers each ran over 13 weeks. The editor can read
all 78 class-week combinations in one request. Larger schedules use bounded
blocks. Changing preview formats can reuse a checked week for up to five
seconds within the same visit, subject to access and roster availability.

| Action | API calls | With 120 ms per call |
| --- | ---: | ---: |
| Upload the six-class instructor roster | 5 → 4 | 1,082 → 499 |
| Open the first lesson plan | 1 → 1 | 226 → 227 |
| Move from week 10 to week 11 | 1 → 0 | 201 → 14 |
| Edit an activity until autosave completes | 1 → 1 | 288 → 288 |
| Open the first combined preview | 1 → 1 | 261 → 261 |
| Switch to Marking | 1 → 0 | 219 → 37 |
| Switch to Together | 1 → 0 | 560 → 386 |
| Switch back to Combined | 1 → 0 | 219 → 36 |
| Press Print until the browser print dialog is requested | 1 → 1 | 248 → 264 |
| Preview, switch formats three times and print | 5 → 2 | 1,508 → 1,006 |

The three format changes alone fell from 999 to 460 ms in total.
For totals, the script's individual step times are added within each trial
before taking the median. The print measurement ends when the browser calls
`window.print()`. It excludes the operating system dialog and printer.

### Teams, staff and account

| Action | API calls | With 120 ms per call |
| --- | ---: | ---: |
| Save 20 new instructor assignments | 20 → 1 | 3,795 → 197 |
| Open Requests until assignments and centres settle | 2 → 1 | 448 → 265 |
| Open Teams as an owner | 4 → 1 | 564 → 198 |
| Open Teams as a member | 2 → 1 | 382 → 198 |
| Send a team invitation | 7 → 2 | 764 → 382 |
| Revoke an invitation | 7 → 2 | 714 → 332 |
| Rename a team | 7 → 2 | 546 → 398 |
| Save the account profile | 2 → 1 | 381 → 248 |
| Open Staff | 1 → 1 | 198 → 199 |
| Open Admin | 2 → 2 | 199 → 198 |

The assignment batch keeps a result for each input row, including failures.
A larger set needs one call per group of up to 100. The team changes include a
refresh of the selected team. The Requests row waits for the data needed to
use the screen. The other rows time the visible result. Staff and Admin already
loaded in one network round with the two Admin requests running in parallel.

### Layout verification

Eight screens were checked at widths of 390, 767, 768, 1,023, 1,024 and 1,280
pixels. Changing widths made no API calls. No page overflowed horizontally.
The browser checks cover [an open roster menu](../frontend/scripts/schema-qa/test-new-schema-c1.mjs#L50),
[an unsaved mark](../frontend/scripts/schema-qa/test-new-schema-c1.mjs#L79),
[an unfinished class](../frontend/scripts/schema-qa/test-new-schema-a2a.mjs#L183)
and [a note draft](../frontend/scripts/schema-qa/test-new-schema-b3.mjs#L105).
The tests use Chromium viewports. They do not measure a physical phone.

## Earlier supervisor work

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
| Existing CSV | [rosterSync.ts:116](../frontend/src/features/decksupervisor/Rosters/rosterSync.ts#L116) | `resolveBatch` sends the class IDs and match keys together. |
| New session | [swimmingCsv.ts:67](../frontend/src/app/csv-import/swimmingCsv.ts#L67) | `openSwimmingSession` creates a new session with the schedule. [`syncClasses`](../frontend/src/shared/csv/sessionImport.ts#L170) handles changes to an existing schedule. |
| Print | [Print.logic.ts:1166](../frontend/src/features/decksupervisor/Print/Print.logic.ts#L1166) | `buildDayOnePack` starts the Day 1 documents in parallel. |
| Results | [currentResults.ts:84](../frontend/src/features/results/assessment/currentResults.ts#L84) | The first page can cover up to 32 classes. |
| Attendance | [Results.component.tsx:709](../frontend/src/features/results/Results.component.tsx#L709) | `sendAttendance` uses the server receipt to update the day without reloading the class. |
| Rosters | [useRosterData.ts:193](../frontend/src/features/decksupervisor/Rosters/hooks/useRosterData.ts#L193) | The roster present at opening can use the verified edits once. A later import or unlock needs fresh edits. |
| Reopen | [SessionSetup.tsx:59](../frontend/src/features/decksupervisor/Setup/SessionSetup.tsx#L59) | The setup page consumes the response from navigation. |
| Home | [authClient.ts:180](../frontend/src/lib/auth/authClient.ts#L180) | The first request can include both the account and the session lists. |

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
for scenario in existing create targeted; do
  for delay in 0 120; do
    SCHEMA_QA_SCENARIO="$scenario" SCHEMA_QA_API_DELAY_MS="$delay" \
      bash scripts/schema-qa.sh node frontend/scripts/schema-qa/measure-workflows.mjs
  done
done
for workflow in instructor staff; do
  SCHEMA_QA_API_DELAY_MS=120 \
    bash scripts/schema-qa.sh node "frontend/scripts/schema-qa/measure-$workflow.mjs"
done
```

The script prints samples and medians as JSON. Set `SCHEMA_QA_TRACE=1` to
inspect API start times and durations. For a baseline comparison, run the same
benchmark and QA harness against the older checkout's build, API and database
migrations. The harness only uses synthetic accounts and disposable data.

## Rollout

The first round introduced migrations `0933` through `0946`. The second added
`0947` through `0953`. Apply the outstanding migrations in order before updating
the Go API and then the frontend. These tests touched only disposable databases.
If an environment ran intermediate versions of `0934` or `0935`, compare the
applied definitions with the final migrations before rolling forward.

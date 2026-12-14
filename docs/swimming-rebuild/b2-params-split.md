# B2 steps 3 and 4: route parameters, response writers, and the `app_data.go` split

Base: `c2f879f`. Branch: `sr/m4-b2-params`. Every change here is a refactor; the
frozen HTTP contract (`backend/tests/contract/`, `internal/http/testdata/routes.txt`)
is untouched and passes byte for byte.

## 3a. Route parameter seam

`internal/http/routeparams`:

| Function | Meaning |
| --- | --- |
| `Param(r, name) string` | The named path parameter, `""` when absent. Reads a `Source` stored in the request context if one is installed, otherwise `mux.Vars(r)[name]` (the nil-map lookup semantics of the old code). |
| `WithSource(r, Source) *http.Request` | How another router installs its own lookup (`type Source func(r *http.Request, name string) string`). |
| `WithParams(r, map[string]string) *http.Request` | Test helper that sets parameters without a router (it wraps `mux.SetURLVars`; the one handler test that used `mux.SetURLVars` now uses it, assertions unchanged). |

All 49 `mux.Vars(` call sites in `internal/http/handlers` were converted: 46 are direct
`routeparams.Param(r, "x")` lookups and 3 handlers that read the map once and
index it several times (`InstructorPlan`, `ResultsAdmin`, `DeleteCustomRoster`)
now bind a small accessor over `Param`, so every key still resolves to the same
value for the whole request. Values are the already-unescaped segments mux
provides; nothing is trimmed or case-folded (the goldens
`imports_instructor_plan_get_week_percent_encoded_space_is_403` and neighbours pin
this; a trimming or lower-casing seam fails them).

`handlers/routeparams_import_test.go` parses the imports of every file in the
handlers package, test files included, and fails if any imports `gorilla/mux`. After
this change only `internal/http/routeparams` and `internal/http/router.go`
(plus the route-walking `route_inventory_test.go`) import it.

### Parameter names the port must supply

Names are matched exactly (case-sensitive). Every template with a parameter, from
`routes.txt`:

**`code`** (12 routes)

- `GET /api/planner-shares/{code}`
- `POST /api/planner-shares/{code}/call-record`
- `POST /api/planner-shares/{code}/class-lanes`
- `POST /api/planner-shares/{code}/class-metadata`
- `POST /api/planner-shares/{code}/class-move`
- `POST /api/planner-shares/{code}/class-status`
- `POST /api/planner-shares/{code}/close`
- `POST /api/planner-shares/{code}/details`
- `POST /api/planner-shares/{code}/heartbeat`
- `POST /api/planner-shares/{code}/join`
- `POST /api/planner-shares/{code}/leave`
- `POST /api/planner-shares/{code}/save-state`

**`id`** (21 routes)

- `DELETE /api/custom-rosters/{id}`
- `POST /api/device-shares/{id}/close`
- `POST /api/device-shares/{id}/heartbeat`
- `DELETE /api/request-assignments/{id}`
- `PATCH /api/request-assignments/{id}`
- `DELETE /api/session-notes/{id}`
- `PATCH /api/session-notes/{id}`
- `DELETE /api/session-reports/{id}`
- `PATCH /api/session-reports/{id}`
- `GET /api/sessions/current/{id}`
- `DELETE /api/sessions/{id}`
- `PATCH /api/sessions/{id}`
- `POST /api/team-invites/{id}/accept`
- `POST /api/team-invites/{id}/decline`
- `POST /api/team-invites/{id}/revoke`
- `PATCH /api/teams/{id}`
- `GET /api/teams/{id}/details`
- `GET /api/teams/{id}/invitable-profiles`
- `POST /api/teams/{id}/invites`
- `GET /api/teams/{id}/members`
- `GET /api/teams/{id}/sessions`

**`sessionId`** (17 routes)

- `GET /api/instructor/sessions/{sessionId}/classes`
- `GET /api/schematics/{sessionId}`
- `PUT /api/schematics/{sessionId}`
- `GET /api/sessions/{sessionId}/device-lesson-plans`
- `GET /api/sessions/{sessionId}/instructor-assignments`
- `GET /api/sessions/{sessionId}/instructors`
- `GET /api/sessions/{sessionId}/linkable-profiles`
- `GET /api/sessions/{sessionId}/print-updates`
- `POST /api/sessions/{sessionId}/print-updates/resolve`
- `GET /api/sessions/{sessionId}/result-classes`
- `GET /api/sessions/{sessionId}/result-grants`
- `GET /api/sessions/{sessionId}/result-identities`
- `PUT /api/sessions/{sessionId}/result-identities`
- `POST /api/sessions/{sessionId}/result-identities/reconcile`
- `GET /api/sessions/{sessionId}/results`
- `POST /api/sessions/{sessionId}/results`
- `POST /api/sessions/{sessionId}/roster-hashes`

**`id`, `userId`** (1 routes)

- `DELETE /api/teams/{id}/members/{userId}`

**`sessionId`, `assignmentId`** (1 routes)

- `PATCH /api/sessions/{sessionId}/instructor-assignments/{assignmentId}`

**`sessionId`, `conflictId`** (1 routes)

- `POST /api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve`

**`sessionId`, `grantId`** (1 routes)

- `DELETE /api/sessions/{sessionId}/result-grants/{grantId}`

**`sessionId`, `classId`, `week`** (2 routes)

- `GET /api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}`
- `PUT /api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}`


Routes whose handler is shared between templates (`Results`, `ResultsAdmin`,
`ResultsRegistry`) tell them apart with `r.URL.Path`/`r.Method`, not with
parameters, and `ResultsAdmin` treats a non-empty `conflictId` as the resolve
action, so a router must leave absent parameters unset (empty) rather than
filling them.

## 3b. Response writer inventory

Counts are for non-test code in `internal/http/handlers` after this change.

| Helper / pattern | Sites | Status | Headers | Body |
| --- | --- | --- | --- | --- |
| `http.Error(w, msg, code)` | 293 | Already the one shared error writer; not wrapped | `Content-Type: text/plain; charset=utf-8`, `X-Content-Type-Options: nosniff` | message plus `\n` |
| `writeJSON(w, v)` (`response.go`) | 66 (was 50) | Shared JSON writer | `Content-Type: application/json` only | `json.Encoder` output: trailing `\n`, HTML escaping on, map keys sorted; status 200 |
| `writeDeviceShareJSON(w, status, v)` | 7 | Kept separate: adds `Cache-Control: no-store, private` and an explicit status | `Content-Type: application/json`, `Cache-Control: no-store, private` | same encoder |
| `w.WriteHeader(204)` / `StatusNoContent` | 18 | Left inline (a one-line status call; a wrapper adds nothing) | none | empty |
| `Health` raw write | 1 | Left: `json` content type, no trailing newline (`{"status":"ok"}`) | `Content-Type: application/json` | literal bytes |
| `SchematicMaker` attachment | 1 | Left | `Content-Type` from the service, `Content-Disposition: attachment; filename="..."` | binary |
| Recovery `no-store` / `Retry-After: 900` headers and `setRecoveryCookie` | 4 + 3 + 1 | Left: failure policy specific to recovery | `Cache-Control: no-store`, `Retry-After: 900`, cookie | per branch |
| Session cookies (`authsvc.SetSessionCookies`, in the service) | 3 `SetCookie` | Left: owned by the auth service | `Set-Cookie` | n/a |
| Error mappers (`writeDeviceShareError`, `writePlannerShareError`, `resultError`, `rosterUpdatesError`, `staffEntryError`, `writeRosterEditError`, `writeSchematicSaveError`, `writeCSVAnalyzeError`) | 8 helpers | Left separate: each maps its own error set to its own statuses and texts. Error texts are deliberately not unified | `http.Error` shape | per helper |
| Inline `Content-Type` + `json.Encoder` in `ProcessCSV` and `ExtractClasses` | 2 | Left: both handlers are unrouted and no golden or handler test exercises them, so a conversion could not be checked | JSON | encoder output |

Extracted: the inline pair `w.Header().Set("Content-Type", "application/json")` +
`json.NewEncoder(w).Encode(x)` was byte and header identical to `writeJSON`, so 16
call sites now call it: 10 in `planner_shares.go` (nine handlers plus
`writePlannerShareResponse`), 4 in `auth.go` (`SignIn`, `Session`, and both
`SignUp` branches) and 2 in `custom_rosters.go`. Each was exercised by the contract
suite (checked with a coverage profile of the contract run; goldens compare status,
`Content-Type` and body bytes). No new pre-conversion handler tests were needed;
`response_writers_test.go` adds pins for the shared writers (`writeJSON`,
`writeDeviceShareJSON`, `http.Error`).

## 4. `app_data.go` split

`handlers/app_data.go` (1,003 lines) was cut, declaration by declaration, into:

| File | Contents |
| --- | --- |
| `rows.go` | row structs (`profileRow`, `teamRow`, ...; `sessionRow` is an alias of `csvmatch.SessionRow`) |
| `account.go` | `AccountData`, `UpdateProfile`, `loadOrCreateProfile` |
| `current_teams.go` | `CurrentTeams` |
| `sessions.go` | `CurrentSession`, `MySessions`, `SharedSessionsToday`, `TeamSessions`, `CreateSession`, `UpdateSession`, `DeleteSession`, `userCanCreateSessionForTeam` |
| `report_cards.go` | `ReportCardTotals`, `SyncReportCards`, `syncReportCardScope` |
| `schematic_store.go` | `GetSchematic(s)`, `UpsertSchematic`, `writeSchematicSaveError`, `firstSchematic` |
| `roster_edits.go` | roster level/student edit handlers and helpers |
| `response.go` | `writeJSON` |
| `values.go` | `torontoToday`, `splitCSV`, `firstMap`, `stringValue`, `nullableString` |

Pure logic moved into small packages (function bodies unchanged apart from the
renames listed below):

| Package | From | Contents | Tests |
| --- | --- | --- | --- |
| `internal/sessionlocation` | `handlers/session_locations.go` | trim, case-insensitive key, de-duplication, payload normalisation, source-location fallback | table tests pin trimming, `""` to null, first-spelling-wins de-duplication, wrong-typed inputs, fallback to `[location]` |
| `internal/lessonplan` | `handlers/lesson_workout.go`, `poolLocationPattern`, `lessonRow`, `validLessonEquipment`, plus the per-row checks inside `InstructorPlan` | workout types, `ValidWorkout`, `ValidEquipment`, `RowError` | boundaries: 2000-byte skill, 10000-byte activity, duration 1..240, lane patterns, workout set limits, timing, 100 sets, equipment 50 items / 100 runes / duplicates, activity join rule |
| `internal/csvmatch` | `handlers/csv_session_candidates.go` (everything below the handler) | session/candidate types, term filter, candidate building, session matching, labels, time formatting | the existing matching tests moved with the code; new tables for the term filter, helpers, label, time formatting, day sort key and match rules |

Limits that live in the handler and not in a package (200 rows, the 3 MiB body
cap) are pinned by the goldens `imports_instructor_plan_put_200_rows_*`,
`..._201_rows_rejected` and `..._200_rows_at_3mib`; they are unchanged.

Allowed differences between the old and new text of moved code (a script that compares
gofmt-normalised declaration text before and after found 247 of 249 declarations identical
after these renames; one is the intended extraction below, one is the alias):

* `normalizeSessionLocation`, `normalizeSessionLocationKey`,
  `normalizeSessionLocations`, `sessionPayloadSourceLocations`,
  `normalizeSessionPayloadLocations`, `effectiveSessionSourceLocations` became
  `Normalize`, `NormalizeKey`, `NormalizeAll`, `PayloadSourceLocations`,
  `NormalizePayload`, `EffectiveSourceLocations`; callers in the handlers qualify them
  with `sessionlocation.`.
* `lessonWorkoutTiming/Set/Sections`, `lessonWorkout`, `validLessonWorkout`,
  `validLessonEquipment`, `lessonRow`, `lessonActivity` became `WorkoutTiming`,
  `WorkoutSet`, `WorkoutSections`, `Workout`, `ValidWorkout`, `ValidEquipment`,
  `Row`, `Activity`.
* `csvSessionCandidate`, `csvMatchedSession`, `filterExtractedClassesByTerm`,
  `buildCSVSessionCandidates`, `formatSessionTimeRange`, `csvStringValue`,
  `sessionYearValue`, `sessionRow` became `Candidate`, `MatchedSession`,
  `FilterClassesByTerm`, `BuildCandidates`, `FormatSessionTimeRange`,
  `StringValue`, `SessionYearValue`, `SessionRow`.
* The one deliberate non-verbatim edit: the loop body in `InstructorPlan` that
  validated each row now calls `lessonplan.RowError(row)`, which holds the same
  checks in the same order and returns the same texts the handler wrote with status
  400 (`Invalid equipment` first, then `Invalid activity row`).

Not changed: `backend/tasks` (including the relative CSV fixture used by its tests),
`customrosters`, and the unrouted handlers `ProcessCSV`, `ExtractClasses` and
`CSVSessionCandidates`, which are kept even though nothing routes them
(`AnalyzeCSV` still uses the helpers they share). `matchCSVSessionCandidate` is
reached only from tests.

## Redaction (review follow-up a)

`config.Config`, its static source, `supabase.Client`, `supabase.Factory`,
`customrosters.Service` and `auth.Service` implement `fmt.Formatter`, `String`,
`GoString` and `MarshalJSON`, so every verb (`%v %+v %#v %s %q %x %d`), nested use
and `json.Marshal` print `[REDACTED]`. Field access is unchanged. Nothing in the
backend formats or marshals these types.

## Concurrency test (review follow-up b)

`internal/app/service_paths_test.go`: four users, two workers each, six rounds,
each round creates a session (`POST /api/sessions`: user client for the profile and
team ownership checks, service client for the insert) and a device share bound to
`sess-<user>` (user client RPCs), then redeems it with no cookie (service client
`result_mint`). The fake upstream distinguishes the credential classes (user:
anon `apikey` plus the user's bearer; service: secret key and no `Authorization`)
and records any call that carries the wrong class or another user's identity,
plus the `created_by`, `p_creator` and `p_session` it saw. Run under `-race`.

## Out of scope and left as found

JSON `null` body panics, the padded-participant-ID panic, the null-class-row panic,
the multipart temp-file leak, decoder/transport details in error text,
status-code inconsistencies, missing timeouts, silent 204s, mass assignment (the
session create/update payload is forwarded with only location fields normalised)
and the ignored `ListenAndServe` error.

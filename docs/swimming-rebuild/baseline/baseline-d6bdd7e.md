# Baseline at d6bdd7e

Recorded 14 December 2026 on branch `sr/m2-baseline-record` (base `d6bdd7e`, no application code changed). This is the measured state of the current system, kept so the refactor, the backend port and the final verification can be compared with it. Machine-readable copy: [baseline-d6bdd7e.json](baseline-d6bdd7e.json). Screenshots, the built binaries and raw logs stay outside the repository, in `.swimming-worktrees/evidence/m2-baseline-record/`.

Method. Everything ran locally against synthetic fixtures from `scripts/instructor-qa.sh` (disposable PostgreSQL, fake Auth provider, Go API on 18080, Vite dev server on 18082). No hosted service, credential or personal value is stored here.

## Versions and revisions

| Item | Value |
|---|---|
| Website commit | `d6bdd7e2a4980ef3c8c7747582f0f4396f520700` |
| Tablet commit (read-only) | `a2020640ee276c711e051988a59735530e14ebed` |
| Go toolchain | go1.27.4 (GOEXPERIMENT=nodwarf5) linux/amd64 |
| `go.mod` | go 1.21 (no toolchain line); Dockerfile uses golang:1.21-bookworm (GO_VERSION=1.21) |
| Go modules | gorilla/mux 1.8.0, rs/cors 1.10.1, excelize/v2 2.8.1, gota 0.12.0, x/crypto 0.19.0, x/net 0.21.0 |
| Node, npm | v26.14.0, 11.21.3 |
| Vite, React, React Router | 5.4.21, 18.3.1, 6.30.3 |
| TypeScript, Vitest | 5.9.3, 4.1.1 |
| Playwright-core, Chromium | 1.62.1, 159.0.8154.58 |
| supabase-js, react-pdf renderer, pdf-lib | 2.95.0, 4.5.1, 1.17.1 |
| PostgreSQL client and server tools | 18.7 (psql, initdb, pg_ctl, postgres) |
| Python, Poppler, ImageMagick | 3.14.10, 26.11.0, 7.1.2-36 |
| OS | Omarchy, Linux 7.3.6-15-omarchy x86_64 |
| Docker | client 29.10.1 present; daemon not used (image build UNVERIFIED) |

## Baseline server binary

| Item | Value |
|---|---|
| Command | `cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -buildvcs=false -trimpath -ldflags="-s -w" -o <out> ./cmd/server` |
| Origin of flags | `backend/Dockerfile` builder stage. Same flags, including `-trimpath` and `-ldflags="-s -w"`. Toolchain differs (local go1.27.4, image go1.21) |
| GOOS/GOARCH | linux/amd64 (CGO disabled, GOAMD64 v1) |
| Size | 10,887,328 bytes |
| SHA-256 | `a56384e9058c4dc7c5103b6918d72080537af4dab90c19daadff257f43732bb5` |
| Reproducible | Yes. Two builds gave identical bytes |
| Module list | 13 dependencies embedded (`go version -m`), including mux 1.8.0, cors 1.10.1, excelize 2.8.1 |

The hash is valid only for this toolchain. The container image build is unverified.

## Deployed composition (built binary, built frontend, fake upstream)

Run inside a private user and network namespace (the binary listens on every interface), with `SUPABASE_URL` pointing at an unused loopback port and a fake anon key. The server was stopped and nothing was left listening. Script: `scripts/baseline/composition-check.sh`.

| Observation | Result |
|---|---|
| GET /api/health | 200 {"status":"ok"} Content-Type application/json, Vary: Origin |
| GET / | 200 text/html, Accept-Ranges, Last-Modified; no Cache-Control, no ETag |
| GET /sign-in and /instructor/my-classes (deep SPA path) | 404 text/plain "404 page not found": no file-to-index fallback in the Go server (Vercel rewrite does it in production) |
| GET /index.html | 301 Location ./ (net/http FileServer) |
| GET /assets/missing.js | 404 text/plain, X-Content-Type-Options: nosniff |
| GET /assets/ (directory) | 200 HTML directory listing of every emitted asset |
| GET /api/does-not-exist | 404 text/plain "404 page not found" (falls through to the static handler) |
| POST /api/health (method mismatch) | 404 (not 405): gorilla/mux method mismatch falls to the PathPrefix("/") static handler |
| GET /api/auth/session, /api/account without cookie | 401 text/plain "Unauthorized"; session route also sends two clearing Set-Cookie (HttpOnly; SameSite=Lax; no Secure attribute seen over http) |
| Cache headers, index vs hashed asset | Identical: Last-Modified only, no Cache-Control, no ETag, no immutable on hashed assets |
| Compression (Accept-Encoding: gzip, br) | None: no Content-Encoding on JS (392,562 B served raw) or index |
| Range / conditional | Range 206 and If-Modified-Since 304 work (FileServer defaults) |
| Security headers | Absent on every 200: Content-Security-Policy, Strict-Transport-Security, X-Frame-Options, Referrer-Policy. X-Content-Type-Options: nosniff only on http.Error responses (404/401) |
| CORS config | Hard-coded in cmd/server/main.go: AllowedOrigins ["http://localhost:3000"], methods GET POST PUT PATCH DELETE OPTIONS, AllowedHeaders ["*"], AllowCredentials true. No environment variable configures it |
| CORS preflight, Origin http://localhost:3000 (POST /api/auth/sign-in) | 204; Access-Control-Allow-Credentials: true; Access-Control-Allow-Origin: http://localhost:3000; Access-Control-Allow-Methods: POST; Access-Control-Allow-Headers echoes the requested headers (Content-Type, X-Anything); Vary: Origin, Access-Control-Request-Method, Access-Control-Request-Headers |
| CORS simple GET, Origin http://localhost:3000 | 200 with Access-Control-Allow-Credentials: true and Access-Control-Allow-Origin: http://localhost:3000 |
| CORS disallowed origins (https://evil.example, http://127.0.0.1:3000, http://localhost:3000.evil.example, null), preflight and GET | Preflight 204 with only Vary headers (no Access-Control-*). GET still executes and returns 200 with no Access-Control-* headers: the server does not reject the request, the browser only withholds the response |
| CORS no Origin, preflight and GET | Preflight (OPTIONS without Origin) 204, only Vary; GET 200 normal |
| Server listen address | Binds ":PORT" (all interfaces, default 8080); verified by running inside a private network namespace; PORT is the only listen setting |
| Static directory | http.Dir("../frontend/dist/") relative to the working directory |
| Docker image content | Final stage copies only /out/server to /app/server (WORKDIR /app): there is no frontend/dist beside it, so the container serves 404 for every non-API path; the SPA is served by Vercel (vercel.json rewrites /api/* to Fly and everything else to /index.html) |

## Bundle (`vite build`, no manifest option set in `vite.config.ts`)

Two clean builds (output directory emptied each time) emitted 88 files with identical names and identical file hashes. The dynamic-chunk mapping comes from a third build with `--manifest`, whose file names equal the plain builds. gzip is zlib level 9. Helper: `scripts/baseline/bundle-report.py`.

| Group | Files | Raw bytes | Gzip bytes |
|---|---|---|---|
| JavaScript | 39 | 4,056,953 | 1,129,241 |
| CSS | 1 | 54,656 | 10,514 |
| All emitted files | 88 | 17,852,694 | 13,124,698 |

Entry chunk: `assets/index-K-YBiWW_.js` (the only entry, `index.html`), with `assets/index-Uje1tn56.css`. The entry imports every route statically. `assets/renderPdf-RRq3i2_A.js` (1.4 MB) is shared by the three PDF generators; `assets/constants-QVnFfBX1.js` is shared with the entry.

JS and CSS files:

| File | Raw bytes | Gzip bytes |
|---|---|---|
| `assets/LittleSplash1-NqA83pHr.js` | 19,054 | 2,690 |
| `assets/LittleSplash2-Cms8_ClA.js` | 24,447 | 3,021 |
| `assets/LittleSplash3-Dk-j0OMc.js` | 23,138 | 3,211 |
| `assets/LittleSplash4-DUVZLh7A.js` | 22,108 | 3,177 |
| `assets/LittleSplash5-Go4-fL79.js` | 21,328 | 3,198 |
| `assets/ParentandTot1-BdnNsbNl.js` | 19,976 | 3,007 |
| `assets/ParentandTot2-DhStM3BA.js` | 25,542 | 3,180 |
| `assets/ParentandTot3-CSFiO9nd.js` | 23,463 | 3,311 |
| `assets/SkillMarking-BvHa7ytg.js` | 2,522 | 872 |
| `assets/Splash1-BuTeCbUi.js` | 20,678 | 3,032 |
| `assets/Splash2A-Ch-mJnV-.js` | 19,745 | 3,097 |
| `assets/Splash2B-B3TF3djF.js` | 22,070 | 3,278 |
| `assets/Splash3-C13mzlND.js` | 20,954 | 3,285 |
| `assets/Splash4-DCeRXHin.js` | 19,750 | 3,186 |
| `assets/Splash5-D5lL-gfD.js` | 22,647 | 3,623 |
| `assets/Splash6-Ddv-u2XT.js` | 21,297 | 3,669 |
| `assets/Splash7-DKHIGgka.js` | 25,426 | 4,300 |
| `assets/Splash8-D9BmFi9P.js` | 28,117 | 4,876 |
| `assets/Splash9-DGw3XcRs.js` | 31,715 | 5,184 |
| `assets/SplashFitness-474trDaw.js` | 19,704 | 2,827 |
| `assets/SplashPrivate-yQENCJrG.js` | 40,878 | 6,227 |
| `assets/TeenAdult1-S1ckBqfK.js` | 25,555 | 3,700 |
| `assets/TeenAdult2-QMSG95db.js` | 20,336 | 3,594 |
| `assets/TeenAdult3-B-hOwdM1.js` | 23,272 | 3,774 |
| `assets/buildAttendancePrintDocument-BGpjk-5x.js` | 13,611 | 5,201 |
| `assets/buildLessonPlanMarkingDocument-BJHXweTx.js` | 4,411 | 1,767 |
| `assets/buildSkillMarkingDocument-BNlrhXhh.js` | 2,825 | 1,482 |
| `assets/constants-QVnFfBX1.js` | 38,581 | 12,455 |
| `assets/generateLessonPlanPdf-pURCDA3p.js` | 3,947 | 1,733 |
| `assets/generateMasterlistPdf-BhACaaC5.js` | 5,274 | 2,350 |
| `assets/generateSchematicPdf-Bl5wZQtI.js` | 4,105 | 1,530 |
| `assets/generateSessionReportPdf-C8mDVAqL.js` | 7,860 | 2,364 |
| `assets/index-Ciy9MTLx.js` | 392,562 | 166,345 |
| `assets/index-K-YBiWW_.js` | 1,613,292 | 372,508 |
| `assets/index-Uje1tn56.css` | 54,656 | 10,514 |
| `assets/lessonPlanContent-DL1FGU_T.js` | 1,551 | 865 |
| `assets/loadMarkingStudents-DyU6fD4-.js` | 426 | 270 |
| `assets/printAttendanceHtml-BMhdb5Cq.js` | 1,254 | 655 |
| `assets/renderPdf-RRq3i2_A.js` | 1,421,515 | 475,323 |
| `assets/schematicModel-BRPfrsY-.js` | 2,017 | 1,074 |

Non-JS/CSS emitted files: 48 files, 13,741,085 raw bytes (fonts, icon, copied public/ files such as report-cards and index.html); full list with sizes in the JSON.

Dynamic-import chunks (33) and what triggers them:

| Chunk | Raw bytes | Gzip bytes | Source module | Loaded by |
|---|---|---|---|---|
| `LittleSplash1-NqA83pHr.js` | 19,054 | 2,690 | `src/shared/attendance-print/templates/LittleSplash1.html?raw` | template registry (glob), via printAttendanceHtml |
| `LittleSplash2-Cms8_ClA.js` | 24,447 | 3,021 | `src/shared/attendance-print/templates/LittleSplash2.html?raw` | template registry (glob), via printAttendanceHtml |
| `LittleSplash3-Dk-j0OMc.js` | 23,138 | 3,211 | `src/shared/attendance-print/templates/LittleSplash3.html?raw` | template registry (glob), via printAttendanceHtml |
| `LittleSplash4-DUVZLh7A.js` | 22,108 | 3,177 | `src/shared/attendance-print/templates/LittleSplash4.html?raw` | template registry (glob), via printAttendanceHtml |
| `LittleSplash5-Go4-fL79.js` | 21,328 | 3,198 | `src/shared/attendance-print/templates/LittleSplash5.html?raw` | template registry (glob), via printAttendanceHtml |
| `ParentandTot1-BdnNsbNl.js` | 19,976 | 3,007 | `src/shared/attendance-print/templates/ParentandTot1.html?raw` | template registry (glob), via printAttendanceHtml |
| `ParentandTot2-DhStM3BA.js` | 25,542 | 3,180 | `src/shared/attendance-print/templates/ParentandTot2.html?raw` | template registry (glob), via printAttendanceHtml |
| `ParentandTot3-CSFiO9nd.js` | 23,463 | 3,311 | `src/shared/attendance-print/templates/ParentandTot3.html?raw` | template registry (glob), via printAttendanceHtml |
| `SkillMarking-BvHa7ytg.js` | 2,522 | 872 | `src/shared/attendance-print/templates/SkillMarking.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash1-BuTeCbUi.js` | 20,678 | 3,032 | `src/shared/attendance-print/templates/Splash1.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash2A-Ch-mJnV-.js` | 19,745 | 3,097 | `src/shared/attendance-print/templates/Splash2A.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash2B-B3TF3djF.js` | 22,070 | 3,278 | `src/shared/attendance-print/templates/Splash2B.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash3-C13mzlND.js` | 20,954 | 3,285 | `src/shared/attendance-print/templates/Splash3.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash4-DCeRXHin.js` | 19,750 | 3,186 | `src/shared/attendance-print/templates/Splash4.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash5-D5lL-gfD.js` | 22,647 | 3,623 | `src/shared/attendance-print/templates/Splash5.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash6-Ddv-u2XT.js` | 21,297 | 3,669 | `src/shared/attendance-print/templates/Splash6.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash7-DKHIGgka.js` | 25,426 | 4,300 | `src/shared/attendance-print/templates/Splash7.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash8-D9BmFi9P.js` | 28,117 | 4,876 | `src/shared/attendance-print/templates/Splash8.html?raw` | template registry (glob), via printAttendanceHtml |
| `Splash9-DGw3XcRs.js` | 31,715 | 5,184 | `src/shared/attendance-print/templates/Splash9.html?raw` | template registry (glob), via printAttendanceHtml |
| `SplashFitness-474trDaw.js` | 19,704 | 2,827 | `src/shared/attendance-print/templates/SplashFitness.html?raw` | template registry (glob), via printAttendanceHtml |
| `SplashPrivate-yQENCJrG.js` | 40,878 | 6,227 | `src/shared/attendance-print/templates/SplashPrivate.html?raw` | template registry (glob), via printAttendanceHtml |
| `TeenAdult1-S1ckBqfK.js` | 25,555 | 3,700 | `src/shared/attendance-print/templates/TeenAdult1.html?raw` | template registry (glob), via printAttendanceHtml |
| `TeenAdult2-QMSG95db.js` | 20,336 | 3,594 | `src/shared/attendance-print/templates/TeenAdult2.html?raw` | template registry (glob), via printAttendanceHtml |
| `TeenAdult3-B-hOwdM1.js` | 23,272 | 3,774 | `src/shared/attendance-print/templates/TeenAdult3.html?raw` | template registry (glob), via printAttendanceHtml |
| `buildLessonPlanMarkingDocument-BJHXweTx.js` | 4,411 | 1,767 | `src/shared/attendance-print/buildLessonPlanMarkingDocument.ts` | PlanPrintPreview.logic.ts |
| `buildSkillMarkingDocument-BNlrhXhh.js` | 2,825 | 1,482 | `src/shared/attendance-print/buildSkillMarkingDocument.ts` | PlanPrintPreview.logic.ts |
| `generateLessonPlanPdf-pURCDA3p.js` | 3,947 | 1,733 | `src/shared/pdf/lessonPlan/generateLessonPlanPdf.tsx` | PlanPrintPreview.logic.ts |
| `generateMasterlistPdf-BhACaaC5.js` | 5,274 | 2,350 | `src/shared/pdf/masterlist/generateMasterlistPdf.tsx` | shared/pdf/index.ts, called by Print/services/printApi.ts |
| `generateSchematicPdf-Bl5wZQtI.js` | 4,105 | 1,530 | `src/shared/pdf/schematic/generateSchematicPdf.tsx` | shared/pdf/index.ts, called by Print/services/printApi.ts |
| `generateSessionReportPdf-C8mDVAqL.js` | 7,860 | 2,364 | `src/shared/pdf/sessionReport/generateSessionReportPdf.tsx` | shared/pdf/index.ts, called by StaffNotes/hooks/useSessionReports.ts |
| `index-Ciy9MTLx.js` | 392,562 | 166,345 | `(chunk: `src/shared/pdf/index.ts` wrapper)` | Print.logic.ts (mergePdfs), printApi.ts, useSessionReports.ts |
| `loadMarkingStudents-DyU6fD4-.js` | 426 | 270 | `src/features/instructor/PrintPlans/loadMarkingStudents.ts` | PlanPrintPreview.logic.ts |
| `printAttendanceHtml-BMhdb5Cq.js` | 1,254 | 655 | `src/shared/attendance-print/printAttendanceHtml.ts` | Print.logic.ts, PrintUpdatesModal.logic.ts, useRosterPrint.ts, Results.component.tsx |

## Requests, storage writes and errors per page

Captured by `frontend/scripts/benchmarks/capture-baseline-metrics.mjs` through `scripts/instructor-qa.sh`, all 23 paths of the frozen route inventory, at 1440x900 and 390x844, after network idle plus a settle period. Callers: guest (signed out); part-time (fixture account `part_time`); full-time (the same fixture account promoted to `full_time` in the disposable database); instructor-capable part-time account with an assigned class. Two extra desktop-only callers select a session through the UI first. Paths are templates with identifiers replaced by `:id`; query strings are reduced to key names; storage is key names only. Two complete runs: 230 route captures compared, 0 differing fields in requests, storage, console, error text and final path. Counts are stable, with no polling observed.

Request counts are for the Vite dev server in front of the Go API. Non-API requests (about 349 per page, mostly dev modules) are recorded in the JSON and are not a production figure. Statuses of 400, 404 and 500 come largely from the disposable schema and fake provider (see findings).

| Caller | Viewport | Routes | API requests (sum) | Other requests (sum, Vite dev) | Console msgs (sum) |
|---|---|---|---|---|---|
| guest | desktop | 23 | 25 | 8027 | 94 |
| guest | mobile | 23 | 25 | 8027 | 94 |
| part-time | desktop | 23 | 177 | 8027 | 31 |
| part-time | mobile | 23 | 177 | 8027 | 31 |
| full-time | desktop | 23 | 188 | 8027 | 33 |
| full-time | mobile | 23 | 188 | 8027 | 33 |
| instructor | desktop | 23 | 134 | 8027 | 31 |
| instructor | mobile | 23 | 134 | 8027 | 31 |
| part-time+session | desktop | 23 | 183 | 8027 | 44 |
| instructor+session | desktop | 23 | 145 | 8027 | 33 |

API requests per route (desktop; mobile equal unless noted)

| Route | guest | part-time | full-time | instructor | part-time+session | instructor+session |
|---|---|---|---|---|---|---|
| `/forgot-password` | 1 | 3 | 3 | 3 | 3 | 3 |
| `/reset-password` | 3 | 5 | 5 | 5 | 5 | 5 |
| `/instructor` | 1 | 7 | 7 | 6 | 6 | 7 |
| `/instructor/my-classes` | 1 | 7 | 7 | 6 | 6 | 7 |
| `/instructor/activity-library` | 1 | 7 | 7 | 6 | 6 | 7 |
| `/instructor/lesson-plans` | 1 | 7 | 7 | 6 | 6 | 8 |
| `/instructor/attendance` | 1 | 7 | 7 | 6 | 6 | 9 |
| `/instructor/print` | 1 | 7 | 7 | 6 | 6 | 9 |
| `/sign-in` | 1 | 7 | 7 | 5 | 6 | 5 |
| `/account` | 1 | 8 | 8 | 6 | 7 | 6 |
| `/team` | 1 | 11 | 14 | 9 | 10 | 9 |
| `/` | 1 | 11 | 12 | 8 | 9 | 8 |
| `/manage-sessions` | 1 | 10 | 10 | 7 | 10 | 7 |
| `/device-exports` | 1 | 7 | 7 | 5 | 11 | 5 |
| `/results` | 1 | 7 | 7 | 5 | 11 | 5 |
| `/print` | 1 | 7 | 7 | 5 | 10 | 5 |
| `/rosters` | 1 | 9 | 9 | 6 | 11 | 6 |
| `/schematic` | 1 | 11 | 12 | 7 | 11 | 7 |
| `/report-cards` | 1 | 9 | 9 | 6 | 13 | 6 |
| `/staff-notes` | 1 | 9 | 9 | 6 | 12 | 6 |
| `/session-planning` | 1 | 7 | 7 | 5 | 6 | 5 |
| `/requests` | 1 | 7 | 9 | 5 | 6 | 5 |
| `/full-timer-tools` | 1 | 7 | 11 | 5 | 6 | 5 |

Heaviest pages by API requests

| Rank | Caller | Viewport | Route | API requests |
|---|---|---|---|---|
| 1 | full-time | desktop | `/team` | 14 |
| 2 | full-time | mobile | `/team` | 14 |
| 3 | part-time+session | desktop | `/report-cards` | 13 |
| 4 | full-time | desktop | `/` | 12 |
| 5 | full-time | desktop | `/schematic` | 12 |

API request templates per caller (desktop): max count on one route, routes where it appears

| Caller | Request | Status | Max per route | Routes |
|---|---|---|---|---|
| guest | `GET /api/auth/recovery/status` | 400 | 2 | 1 |
| guest | `GET /api/auth/session` | 401 | 1 | 23 |
| part-time | `GET /api/account` | 200 | 3 | 23 |
| part-time | `GET /api/auth/recovery/status` | 400 | 2 | 1 |
| part-time | `GET /api/auth/session` | 200 | 1 | 23 |
| part-time | `GET /api/instructor/sessions` | 200 | 2 | 6 |
| part-time | `GET /api/session-shares/today` | 400 | 1 | 1 |
| part-time | `GET /api/sessions/mine` | 200 | 2 | 3 |
| part-time | `GET /api/teams/current` | 200 | 8 | 21 |
| part-time | `GET /api/teams/member` | 400 | 2 | 1 |
| full-time | `GET /api/account` | 200 | 3 | 23 |
| full-time | `GET /api/auth/recovery/status` | 400 | 2 | 1 |
| full-time | `GET /api/auth/session` | 200 | 1 | 23 |
| full-time | `GET /api/instructor/sessions` | 200 | 2 | 6 |
| full-time | `GET /api/request-assignments` | 400 | 2 | 1 |
| full-time | `GET /api/session-shares/today` | 400 | 1 | 1 |
| full-time | `GET /api/sessions/mine` | 200 | 1 | 3 |
| full-time | `GET /api/teams/:id/sessions?select` | 200 | 2 | 3 |
| full-time | `GET /api/teams/current` | 200 | 8 | 21 |
| full-time | `GET /api/teams/member` | 400 | 1 | 1 |
| full-time | `GET /api/teams/owned` | 200 | 1 | 1 |
| instructor | `GET /api/account` | 200 | 3 | 23 |
| instructor | `GET /api/auth/recovery/status` | 400 | 2 | 1 |
| instructor | `GET /api/auth/session` | 200 | 1 | 23 |
| instructor | `GET /api/instructor/sessions` | 200 | 2 | 6 |
| instructor | `GET /api/session-shares/today` | 400 | 1 | 1 |
| instructor | `GET /api/sessions/mine` | 200 | 2 | 3 |
| instructor | `GET /api/teams/current` | 200 | 4 | 21 |
| instructor | `GET /api/teams/member` | 400 | 2 | 1 |
| part-time+session | `GET /api/account` | 200 | 3 | 23 |
| part-time+session | `GET /api/auth/recovery/status` | 400 | 2 | 1 |
| part-time+session | `GET /api/auth/session` | 200 | 1 | 23 |
| part-time+session | `GET /api/instructor/sessions` | 200 | 2 | 6 |
| part-time+session | `GET /api/roster-edits?sessionId` | 200 | 2 | 1 |
| part-time+session | `GET /api/schematics/:id` | 200 | 2 | 5 |
| part-time+session | `GET /api/session-notes?sessionId` | 400 | 3 | 1 |
| part-time+session | `GET /api/session-shares/today` | 400 | 1 | 1 |
| part-time+session | `GET /api/sessions/:id/instructors` | 200 | 1 | 1 |
| part-time+session | `GET /api/sessions/:id/result-grants` | 200 | 2 | 1 |
| part-time+session | `GET /api/sessions/:id/result-identities` | 404 | 2 | 1 |
| part-time+session | `GET /api/sessions/current/:id` | 200 | 4 | 15 |
| part-time+session | `GET /api/sessions/mine` | 200 | 2 | 3 |
| part-time+session | `GET /api/teams/current` | 200 | 4 | 21 |
| part-time+session | `GET /api/teams/member` | 400 | 2 | 1 |
| part-time+session | `POST /api/custom-rosters/resolve` | 500 | 1 | 1 |
| part-time+session | `POST /api/report-cards/sync` | 400 | 3 | 1 |
| instructor+session | `GET /api/account` | 200 | 3 | 23 |
| instructor+session | `GET /api/auth/recovery/status` | 400 | 2 | 1 |
| instructor+session | `GET /api/auth/session` | 200 | 1 | 23 |
| instructor+session | `GET /api/instructor/sessions` | 200 | 2 | 6 |
| instructor+session | `GET /api/instructor/sessions/:id/classes` | 200 | 1 | 6 |
| instructor+session | `GET /api/instructor/sessions/:id/classes/:id/plans/2026-10-26` | 200 | 2 | 2 |
| instructor+session | `GET /api/session-shares/today` | 400 | 1 | 1 |
| instructor+session | `GET /api/sessions/:id/result-identities` | 403 | 2 | 1 |
| instructor+session | `GET /api/sessions/mine` | 200 | 2 | 3 |
| instructor+session | `GET /api/teams/current` | 200 | 4 | 21 |
| instructor+session | `GET /api/teams/member` | 400 | 2 | 1 |

Storage keys written (union over all routes, desktop)

| Caller | Area | Key (op) | Routes writing it |
|---|---|---|---|
| guest | indexedDB | `delete decksupervisor-pdf-cache` | 1 |
| guest | localStorage | `set decksupervisor:legacy-attendance-pdf-cache-cleaned-v1` | 1 |
| guest | sessionStorage | `set cob:storageScope` | all |
| guest | sessionStorage | `set plannerShareLocationOverrides` | 1 |
| part-time | indexedDB | `delete decksupervisor-pdf-cache` | 1 |
| part-time | localStorage | `set decksupervisor:legacy-attendance-pdf-cache-cleaned-v1` | 1 |
| part-time | sessionStorage | `remove instructor-session::id` | 6 |
| part-time | sessionStorage | `set cob::id:currentTeamId` | 22 |
| part-time | sessionStorage | `set cob:storageScope` | all |
| part-time | sessionStorage | `set plannerShareLocationOverrides` | 1 |
| full-time | indexedDB | `delete decksupervisor-pdf-cache` | 1 |
| full-time | localStorage | `set decksupervisor:legacy-attendance-pdf-cache-cleaned-v1` | 1 |
| full-time | sessionStorage | `remove cob::id:currentTeamId` | 1 |
| full-time | sessionStorage | `remove cob::id:currentTermKey` | 3 |
| full-time | sessionStorage | `remove instructor-session::id` | 6 |
| full-time | sessionStorage | `set cob::id:currentTeamId` | 22 |
| full-time | sessionStorage | `set cob:storageScope` | all |
| full-time | sessionStorage | `set plannerShareLocationOverrides` | 1 |
| instructor | indexedDB | `delete decksupervisor-pdf-cache` | 1 |
| instructor | localStorage | `set decksupervisor:legacy-attendance-pdf-cache-cleaned-v1` | 1 |
| instructor | sessionStorage | `remove cob::id:currentTeamId` | 22 |
| instructor | sessionStorage | `remove instructor-session::id` | 6 |
| instructor | sessionStorage | `set cob:storageScope` | all |
| instructor | sessionStorage | `set plannerShareLocationOverrides` | 1 |
| part-time+session | indexedDB | `delete decksupervisor-pdf-cache` | 1 |
| part-time+session | localStorage | `set decksupervisor:legacy-attendance-pdf-cache-cleaned-v1` | 1 |
| part-time+session | sessionStorage | `remove instructor-session::id` | 6 |
| part-time+session | sessionStorage | `set cob::id:currentTeamId` | 1 |
| part-time+session | sessionStorage | `set cob::id:instructorsByDay` | 1 |
| part-time+session | sessionStorage | `set cob:storageScope` | all |
| part-time+session | sessionStorage | `set plannerShareLocationOverrides` | 1 |
| instructor+session | indexedDB | `delete decksupervisor-pdf-cache` | 1 |
| instructor+session | localStorage | `set decksupervisor:legacy-attendance-pdf-cache-cleaned-v1` | 1 |
| instructor+session | sessionStorage | `remove cob::id:currentTeamId` | 22 |
| instructor+session | sessionStorage | `set cob:storageScope` | all |
| instructor+session | sessionStorage | `set instructor-session::id` | 6 |
| instructor+session | sessionStorage | `set plannerShareLocationOverrides` | 1 |

Visible error or empty-state text (distinct, desktop)

| Caller | Route | Text |
|---|---|---|
| guest | `/reset-password` | This recovery link is invalid, expired, or already used. Request another reset email. |
| guest | `/instructor` | Sign in to Instructor View |
| guest | `/instructor/my-classes` | Sign in to Instructor View |
| guest | `/instructor/activity-library` | Sign in to Instructor View |
| guest | `/instructor/lesson-plans` | Sign in to Instructor View |
| guest | `/instructor/attendance` | Sign in to Instructor View |
| guest | `/instructor/print` | Sign in to Instructor View |
| guest | `/account` | Sign in to manage your account; You are currently using guest mode. Sign in to view invites and your teams. |
| guest | `/team` | Sign in to manage teams |
| guest | `/device-exports` | Select a session and load its class data to export instructor lessons. Manage sessions |
| guest | `/results` | Guest packages are import-only. Sign in to review submitted results. |
| guest | `/staff-notes` | Select a session to add notes.; No notes yet. |
| part-time | `/reset-password` | This recovery link is invalid, expired, or already used. Request another reset email. |
| part-time | `/instructor` | Select a session |
| part-time | `/instructor/my-classes` | Choose a session |
| part-time | `/instructor/activity-library` | 125 activities |
| part-time | `/instructor/lesson-plans` | Choose a session |
| part-time | `/instructor/attendance` | Choose a session |
| part-time | `/instructor/print` | Choose a session |
| part-time | `/team` | No team memberships found.; Select a session |
| part-time | `/device-exports` | Select a session and load its class data to export instructor lessons. Manage sessions |
| part-time | `/results` | Select a session to view results. |
| part-time | `/staff-notes` | Select a session to add notes.; No notes yet. |
| full-time | `/reset-password` | This recovery link is invalid, expired, or already used. Request another reset email. |
| full-time | `/instructor` | Select a session |
| full-time | `/instructor/my-classes` | Choose a session |
| full-time | `/instructor/activity-library` | 125 activities |
| full-time | `/instructor/lesson-plans` | Choose a session |
| full-time | `/instructor/attendance` | Choose a session |
| full-time | `/instructor/print` | Choose a session |
| full-time | `/team` | No teams created yet. |
| full-time | `/` | No session terms found for this team yet. |
| full-time | `/device-exports` | Select a session and load its class data to export instructor lessons. Manage sessions |
| full-time | `/results` | Select a session to view results. |
| full-time | `/schematic` | No locations available; Select a session term on the home page to view schematics. |
| full-time | `/report-cards` | Select a session term on the home page to view employee report card totals. |
| full-time | `/staff-notes` | No team member notes found for this tab in the selected term. |
| full-time | `/full-timer-tools` | No term data found for this team. Make sure sessions have season + year. |
| instructor | `/reset-password` | This recovery link is invalid, expired, or already used. Request another reset email. |
| instructor | `/instructor` | Select a session |
| instructor | `/instructor/my-classes` | Choose a session |
| instructor | `/instructor/activity-library` | 125 activities |
| instructor | `/instructor/lesson-plans` | Choose a session |
| instructor | `/instructor/attendance` | Choose a session |
| instructor | `/instructor/print` | Choose a session |
| instructor | `/account` | No teams joined yet. |
| instructor | `/team` | No team memberships found.; Select a session |
| instructor | `/device-exports` | Select a session and load its class data to export instructor lessons. Manage sessions |
| instructor | `/results` | Select a session to view results. |
| instructor | `/staff-notes` | Select a session to add notes.; No notes yet. |
| part-time+session | `/reset-password` | This recovery link is invalid, expired, or already used. Request another reset email. |
| part-time+session | `/instructor` | Select a session |
| part-time+session | `/instructor/my-classes` | Choose a session |
| part-time+session | `/instructor/activity-library` | 125 activities |
| part-time+session | `/instructor/lesson-plans` | Choose a session |
| part-time+session | `/instructor/attendance` | Choose a session |
| part-time+session | `/instructor/print` | Choose a session |
| part-time+session | `/team` | No team memberships found.; Select a session |
| part-time+session | `/manage-sessions` | Saved; No more raw CSV locations available; <name> <email>); <name> <email>) |
| part-time+session | `/device-exports` | Load the CSV for this session before exporting. No class list is loaded for the selected session.; No classes are available for this session. Check the loaded rosters. |
| part-time+session | `/results` | No registered tablet identities yet. Start authenticated sharing in Device Exports. |
| part-time+session | `/report-cards` | No students found for this day. |
| part-time+session | `/staff-notes` | Failed to load notes: Unsupported test table session_notes ×; Failed to load notes: Unsupported test table session_notes; No notes yet. |
| instructor+session | `/reset-password` | This recovery link is invalid, expired, or already used. Request another reset email. |
| instructor+session | `/instructor` | Select a session |
| instructor+session | `/instructor/activity-library` | 125 activities |
| instructor+session | `/instructor/lesson-plans` | Week 4 / 2026-10-26 |
| instructor+session | `/instructor/attendance` | You do not have access to results for this session. If you teach in it, results appear after your supervisor exports its classes to a tablet.; No registered tablet identities yet. Start authenticated sharing in Device Exports. |
| instructor+session | `/instructor/print` | Week 4 / 2026-10-26 |
| instructor+session | `/account` | No teams joined yet. |
| instructor+session | `/team` | No team memberships found.; Select a session |
| instructor+session | `/device-exports` | Select a session and load its class data to export instructor lessons. Manage sessions |
| instructor+session | `/results` | Select a session to view results. |
| instructor+session | `/staff-notes` | Select a session to add notes.; No notes yet. |

Console messages (distinct text, caller, max count on a route)

| Caller | Message | Max per route |
|---|---|---|
| guest | error: Failed to bootstrap auth session Error: Unauthorized at requestAuth (http://127.0.0.1:18082/src/lib/authClient.ts:57:11) at async refreshFromCookie (http://127.0.0.1:18082/src/lib/authClient.ts:66:18) | 2 |
| guest | error: Failed to load resource: the server responded with a status of 400 (Bad Request) | 2 |
| guest | error: Failed to load resource: the server responded with a status of 401 (Unauthorized) | 1 |
| guest | warning: ⚠️ React Router Future Flag Warning: React Router will begin wrapping state updates in `React.startTransition` in v7. You can use the `v7_startTransition` future flag to opt-in early. For more informa | 1 |
| part-time | error: Failed to load resource: the server responded with a status of 400 (Bad Request) | 2 |
| part-time | pageerror: column "name" does not exist LINE 1: ...onb_agg(to_jsonb(r)),'[]') from (select "team_id","name" fro... ^  | 2 |
| part-time | pageerror: column "team_id" does not exist LINE 1: ...om (select "id","share_date","allow_roster_edits","team_id",... ^  | 1 |
| part-time | warning: ⚠️ React Router Future Flag Warning: React Router will begin wrapping state updates in `React.startTransition` in v7. You can use the `v7_startTransition` future flag to opt-in early. For more informa | 1 |
| full-time | error: Error: Unsupported test table request_assignments at request (http://127.0.0.1:18082/src/lib/serverApi.ts:14:11) at async loadAssignments (http://127.0.0.1:18082/src/features/decksupervisor/Requests/R | 2 |
| full-time | error: Failed to load resource: the server responded with a status of 400 (Bad Request) | 2 |
| full-time | pageerror: column "name" does not exist LINE 1: ...onb_agg(to_jsonb(r)),'[]') from (select "team_id","name" fro... ^  | 1 |
| full-time | pageerror: column "team_id" does not exist LINE 1: ...om (select "id","share_date","allow_roster_edits","team_id",... ^  | 1 |
| full-time | warning: ⚠️ React Router Future Flag Warning: React Router will begin wrapping state updates in `React.startTransition` in v7. You can use the `v7_startTransition` future flag to opt-in early. For more informa | 1 |
| instructor | error: Failed to load resource: the server responded with a status of 400 (Bad Request) | 2 |
| instructor | pageerror: column "name" does not exist LINE 1: ...onb_agg(to_jsonb(r)),'[]') from (select "team_id","name" fro... ^  | 2 |
| instructor | pageerror: column "team_id" does not exist LINE 1: ...om (select "id","share_date","allow_roster_edits","team_id",... ^  | 1 |
| instructor | warning: ⚠️ React Router Future Flag Warning: React Router will begin wrapping state updates in `React.startTransition` in v7. You can use the `v7_startTransition` future flag to opt-in early. For more informa | 1 |
| part-time+session | error: Failed to load resource: the server responded with a status of 400 (Bad Request) | 3 |
| part-time+session | error: Failed to load resource: the server responded with a status of 404 (Not Found) | 2 |
| part-time+session | error: Failed to load resource: the server responded with a status of 500 (Internal Server Error) | 1 |
| part-time+session | error: Failed to sync custom rosters Error: Server configuration error at resolveCustomRosters (http://127.0.0.1:18082/src/lib/customRostersApi.ts:19:11) at async load (http://127.0.0.1:18082/src/features/de | 1 |
| part-time+session | error: Failed to sync report card totals Error: Unsupported test table report_cards at request (http://127.0.0.1:18082/src/lib/serverApi.ts:14:11) at async sync (http://127.0.0.1:18082/src/features/decksuper | 3 |
| part-time+session | pageerror: column "name" does not exist LINE 1: ...onb_agg(to_jsonb(r)),'[]') from (select "team_id","name" fro... ^  | 2 |
| part-time+session | pageerror: column "team_id" does not exist LINE 1: ...om (select "id","share_date","allow_roster_edits","team_id",... ^  | 1 |
| part-time+session | warning: ⚠️ React Router Future Flag Warning: React Router will begin wrapping state updates in `React.startTransition` in v7. You can use the `v7_startTransition` future flag to opt-in early. For more informa | 1 |
| instructor+session | error: Failed to load resource: the server responded with a status of 400 (Bad Request) | 2 |
| instructor+session | error: Failed to load resource: the server responded with a status of 403 (Forbidden) | 2 |
| instructor+session | pageerror: column "name" does not exist LINE 1: ...onb_agg(to_jsonb(r)),'[]') from (select "team_id","name" fro... ^  | 2 |
| instructor+session | pageerror: column "team_id" does not exist LINE 1: ...om (select "id","share_date","allow_roster_edits","team_id",... ^  | 1 |
| instructor+session | warning: ⚠️ React Router Future Flag Warning: React Router will begin wrapping state updates in `React.startTransition` in v7. You can use the `v7_startTransition` future flag to opt-in early. For more informa | 1 |

## Findings

1. The Go server listens on all interfaces (":PORT"), not on loopback.
2. The Go server has no SPA fallback: deep links 404. The deployed pair works only because Vercel serves the SPA and rewrites /api to Fly. Anything that serves the frontend from the Go binary (a single-container end state) needs fallback, caching and header decisions made explicitly.
3. The Docker image contains no frontend build; the static handler path "../frontend/dist/" does not exist there.
4. No security headers (CSP, HSTS, X-Frame-Options, Referrer-Policy) are set by the Go server. vercel.json sets none either, so none are configured in the repo for the SPA.
5. No Cache-Control or ETag on index or hashed assets; no compression from the Go server.
6. http.FileServer lists directories (/assets/ returns an index of all emitted files).
7. CORS: one hard-coded allowed origin (http://localhost:3000) with credentials enabled and any request header allowed. Production works through Vercel same-origin proxying, not CORS. A disallowed origin is not refused server-side (state-changing requests still execute); only the browser hides the response.
8. Method mismatch and unknown /api paths return a plain-text 404 from the static handler instead of 405 or a JSON error.
9. main.go ignores the ListenAndServe error and sets no read, write or idle timeouts (source reading, not measured).
10. /api/health reports liveness only; it does not touch Supabase (it returned 200 with an unreachable upstream).
11. Toolchain skew: the Dockerfile builds with Go 1.21, the development toolchain is Go 1.27.4 on a go 1.21 module. The local binary hash is not the image hash.
12. Frontend: a single entry chunk of 1,613,292 B (372,508 B gzip) contains every page; there is no route-level lazy loading. The 1.4 MB PDF renderer and the 24 attendance templates are the only lazy parts. Vite warns about chunks over 500 kB.
13. Requests: GET /api/teams/current is issued up to 8 times and GET /api/account 3 times in one page load for signed-in callers; guests produce a console error on every route ("Failed to bootstrap auth session", a 401 on GET /api/auth/session).
14. Signed-in callers on /sign-in do not redirect: the page renders and issues 5 to 7 API requests.
15. Harness-induced failures, not production behaviour: 400, 404 and 500 responses for tables or columns the disposable schema or fake provider lacks (request_assignments, report_cards, session_notes, teams.name, session_shares.team_id, custom-roster pepper unset). They are present in the baseline so later runs compare like with like.
16. Reset-password without a token shows "This recovery link is invalid, expired, or already used." for all callers (expected).

## What is unverified or not captured

- Docker image build and container run (no daemon; not started).
- Production headers added by Vercel or Fly (only the Go binary was observed).
- Real Supabase behaviour, email delivery, real Auth sessions, the production cookie Secure attribute (plain HTTP only).
- Request counts are from the Vite dev server in front of the Go API, not from the production build; "other requests" (about 349 per page) are dev module requests and do not represent production asset counts. API counts are valid.
- Full-time caller is the supervisor fixture account promoted to full_time inside the disposable database; the harness has no full-time sign-in account of its own. No selected-session variant for full-time (its home is a Team, Year and Season picker the fixtures cannot satisfy).
- Selected-session variants (part-time and instructor) were captured at desktop only.
- gzip sizes use zlib level 9; Fly or Vercel compression will differ slightly.
- Console and page counts depend on the fixture data; later stages must use the same harness for comparison.

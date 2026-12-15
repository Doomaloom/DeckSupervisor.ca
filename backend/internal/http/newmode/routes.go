package newmode

// Mode is what the new schema mode does with a route.
type Mode int

const (
	// Stub: the legacy handler reads old tables; the route answers the fixed 501
	// until its batch ports it. Never counts as activity.
	Stub Mode = iota
	// Replaced: a legacy path and method whose handler this package replaces.
	Replaced
	// Added: a route that exists only in the new mode.
	Added
	// Retained: the legacy handler is kept (provider or no database).
	Retained
)

// RouteInfo classifies one route template. Activity is true only for explicit
// foreground routes, those a person drives by working in the app: a request to
// them extends the idle limit when it ran authenticated and was not answered
// 401, 403, 501 or 5xx. Everything else (polling, heartbeats, health, session
// refresh, stubs, static and unknown paths) is checked against the limits but
// never counted. A template missing from the table is a Stub and not activity;
// TestEveryRouteIsClassified fails until it is listed.
type RouteInfo struct {
	Mode     Mode
	Activity bool
}

// Routes is the classification table, next to the route inventory (router.go).
var Routes = map[string]RouteInfo{
	"/api/admin/staff":                             {Added, true},
	"/api/admin/staff/{staffId}/link":              {Added, true},
	"/api/admin/staff-links/{linkId}/retire":       {Added, true},
	"/api/admin/staff-link-holds":                  {Added, true},
	"/api/admin/staff-link-holds/{holdId}/resolve": {Added, true},
	"/api/staff/search":                            {Added, true},
	"/api/staff/{staffId}/regular-lists":           {Added, true},
	"/api/appointments":                            {Added, true},
	"/api/account":                                 {Replaced, true}, "/api/profile": {Replaced, true},
	"/api/staff/link": {Added, true}, "/api/accounts/lookup": {Added, true},
	"/api/admin/appointments/programmers":                       {Added, true},
	"/api/admin/appointments/programmers/{id}/end":              {Added, true},
	"/api/admin/management-scopes":                              {Added, true},
	"/api/admin/management-scopes/{id}/end":                     {Added, true},
	"/api/appointments/supervisors":                             {Added, true},
	"/api/appointments/supervisors/{id}/revoke":                 {Added, true},
	"/api/instructor/sessions":                                  {Replaced, true},
	"/api/instructor/sessions/{sessionId}/classes":              {Replaced, true},
	"/api/sessions":                                             {Replaced, true},
	"/api/sessions/current/{id}":                                {Replaced, true},
	"/api/sessions/mine":                                        {Replaced, true},
	"/api/sessions/{id}":                                        {Replaced, true},
	"/api/teams/{id}/sessions":                                  {Replaced, true},
	"/api/sessions/{sessionId}/instructors":                     {Replaced, true},
	"/api/sessions/{sessionId}/instructors/{instructorId}/link": {Added, true},
	"/api/sessions/{sessionId}/classes":                         {Added, true},
	"/api/sessions/{sessionId}/instructor-assignments":          {Replaced, false},
	"/api/sessions/{sessionId}/linkable-profiles":               {Replaced, false},
	"/api/session-shares":                                       {Replaced, false},
	"/api/session-shares/today":                                 {Replaced, false},
	"/api/sessions/{sessionId}/shifts":                          {Added, true},
	"/api/shifts/{shiftId}/cancel":                              {Added, true},
	"/api/coverage/mine":                                        {Added, true},
	"/api/duties/{dutyId}/coverage":                             {Added, true},
	"/api/coverage/{id}/accept":                                 {Added, true},
	"/api/coverage/{id}/decline":                                {Added, true},
	"/api/coverage/{id}/cancel":                                 {Added, true},
	"/api/coverage/{id}/revoke":                                 {Added, true},
	"/api/coverage/history":                                     {Added, true},
	"/api/vacancies":                                            {Added, true},
	"/api/teams/current":                                        {Replaced, true},
	"/api/teams/member":                                         {Replaced, true},
	"/api/teams/owned":                                          {Replaced, true},
	"/api/teams":                                                {Replaced, true},
	"/api/teams/{id}":                                           {Replaced, true},
	"/api/teams/{id}/details":                                   {Replaced, true},
	"/api/teams/{id}/invites":                                   {Replaced, true},
	"/api/teams/{id}/members":                                   {Replaced, true},
	"/api/teams/{id}/members/{userId}":                          {Replaced, true},
	"/api/team-invites/{id}/accept":                             {Replaced, true},
	"/api/team-invites/{id}/decline":                            {Replaced, true},
	"/api/team-invites/{id}/revoke":                             {Replaced, true},
	"/api/report-templates":                                     {Added, true},
	"/api/report-templates/{id}/draft":                          {Added, true},
	"/api/report-templates/{id}/versions/{n}":                   {Added, true},
	"/api/report-templates/{id}/publish":                        {Added, true},
	"/api/report-submissions":                                   {Added, true},
	"/api/report-submissions/{id}":                              {Added, true},
	// legacy handlers kept: provider, recovery, no database; never activity
	"/api/auth/recovery/request":                {Retained, false},
	"/api/auth/recovery/reset":                  {Retained, false},
	"/api/auth/recovery/status":                 {Retained, false},
	"/api/auth/recovery/verify":                 {Retained, false},
	"/api/auth/session":                         {Retained, false},
	"/api/auth/sign-in":                         {Replaced, false},
	"/api/auth/sign-out":                        {Retained, false},
	"/api/auth/sign-up":                         {Replaced, false},
	"/api/health":                               {Retained, false},
	"/api/planner-shares":                       {Retained, false},
	"/api/planner-shares/{code}":                {Retained, false},
	"/api/planner-shares/{code}/call-record":    {Retained, false},
	"/api/planner-shares/{code}/class-lanes":    {Retained, false},
	"/api/planner-shares/{code}/class-metadata": {Retained, false},
	"/api/planner-shares/{code}/class-move":     {Retained, false},
	"/api/planner-shares/{code}/class-status":   {Retained, false},
	"/api/planner-shares/{code}/close":          {Retained, false},
	"/api/planner-shares/{code}/details":        {Retained, false},
	"/api/planner-shares/{code}/heartbeat":      {Retained, false},
	"/api/planner-shares/{code}/join":           {Retained, false},
	"/api/planner-shares/{code}/leave":          {Retained, false},
	"/api/planner-shares/{code}/save-state":     {Retained, false},
	"/api/schematic-maker":                      {Retained, false},
	"/api/session-planner/analyze":              {Retained, false},
	// legacy handlers on old tables: fixed 501 until ported
	"/api/analyzeCSV":                   {Stub, false},
	"/api/custom-rosters":               {Stub, false},
	"/api/custom-rosters/resolve":       {Stub, false},
	"/api/custom-rosters/{id}":          {Stub, false},
	"/api/device-results":               {Stub, false},
	"/api/device-results/upload":        {Stub, false},
	"/api/device-shares":                {Stub, false},
	"/api/device-shares/redeem":         {Stub, false},
	"/api/device-shares/{id}/close":     {Stub, false},
	"/api/device-shares/{id}/heartbeat": {Stub, false},
	"/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}": {Stub, false},
	"/api/report-cards/sync":                        {Stub, false},
	"/api/report-cards/totals":                      {Stub, false},
	"/api/request-assignments":                      {Stub, false},
	"/api/request-assignments/{id}":                 {Stub, false},
	"/api/roster-edits":                             {Stub, false},
	"/api/roster-edits/class":                       {Stub, false},
	"/api/roster-edits/level":                       {Stub, false},
	"/api/roster-edits/student":                     {Stub, false},
	"/api/schematics":                               {Stub, false},
	"/api/schematics/{sessionId}":                   {Stub, false},
	"/api/session-notes":                            {Replaced, true},
	"/api/session-notes/{id}":                       {Replaced, true},
	"/api/session-reports":                          {Stub, false},
	"/api/session-reports/{id}":                     {Stub, false},
	"/api/sessions/{sessionId}/device-lesson-plans": {Stub, false},
	"/api/sessions/{sessionId}/instructor-assignments/{assignmentId}":  {Stub, false},
	"/api/sessions/{sessionId}/print-updates":                          {Stub, false},
	"/api/sessions/{sessionId}/print-updates/resolve":                  {Stub, false},
	"/api/sessions/{sessionId}/result-classes":                         {Stub, false},
	"/api/sessions/{sessionId}/result-grants":                          {Stub, false},
	"/api/sessions/{sessionId}/result-grants/{grantId}":                {Stub, false},
	"/api/sessions/{sessionId}/result-identities":                      {Stub, false},
	"/api/sessions/{sessionId}/result-identities/reconcile":            {Stub, false},
	"/api/sessions/{sessionId}/results":                                {Stub, false},
	"/api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve": {Stub, false},
	"/api/sessions/{sessionId}/roster-hashes":                          {Stub, false},
	"/api/teams/{id}/invitable-profiles":                               {Stub, false},
}

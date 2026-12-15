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
	"/api/curriculum/{programId}":                  {Added, true},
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
	"/api/classes/{classId}/result-roster":                      {Added, true},
	"/api/report-card-forms/{programId}":                        {Added, true},
	"/api/sessions/{sessionId}/report-card-counts":              {Added, true},
	"/api/report-templates":                                     {Added, true},
	"/api/report-templates/{id}/draft":                          {Added, true},
	"/api/report-templates/{id}/versions/{n}":                   {Added, true},
	"/api/report-templates/{id}/publish":                        {Added, true},
	"/api/report-submissions":                                   {Added, true},
	"/api/report-submissions/{id}":                              {Added, true},
	"/api/sessions/match":                                       {Added, true},
	"/api/classes/{classId}/enrolments":                         {Added, true},
	"/api/sessions/{sessionId}/custom-rosters":                  {Added, true},
	"/api/workspace-keys":                                       {Added, true},
	"/api/workspace-keys/revoke":                                {Added, true},
	"/api/workspace-keys/{id}/release":                          {Added, true},
	"/api/handoffs":                                             {Added, true},
	"/api/handoffs/{id}/tablet-approval":                        {Added, true},
	"/api/handoffs/{id}/tablet-approval/confirm":                {Added, true},
	"/api/tablet/{secret}/api/device-shares/redeem":             {Added, false},
	"/api/tablet/{secret}/api/device-results":                   {Added, false},
	"/api/tablet/{secret}/api/device-results/upload":            {Added, false},
	"/api/handoffs/claim":                                       {Added, true},
	"/api/handoffs/{id}/content":                                {Added, true},
	"/api/handoffs/{id}/cancel":                                 {Added, true},
	"/api/handoffs/{id}":                                        {Added, false},
	// legacy handlers kept: provider, recovery; never activity
	"/api/auth/recovery/request":                {Retained, false},
	"/api/auth/recovery/reset":                  {Retained, false},
	"/api/auth/recovery/status":                 {Retained, false},
	"/api/auth/recovery/verify":                 {Retained, false},
	"/api/auth/session":                         {Retained, false},
	"/api/auth/sign-in":                         {Replaced, false},
	"/api/auth/sign-out":                        {Retained, false},
	"/api/auth/sign-up":                         {Replaced, false},
	"/api/health":                               {Retained, false},
	"/api/planner-shares":                       {Replaced, true},
	"/api/planner-shares/{code}":                {Replaced, false},
	"/api/planner-shares/{code}/call-record":    {Replaced, true},
	"/api/planner-shares/{code}/class-lanes":    {Replaced, true},
	"/api/planner-shares/{code}/class-metadata": {Replaced, true},
	"/api/planner-shares/{code}/class-move":     {Replaced, true},
	"/api/planner-shares/{code}/class-status":   {Replaced, true},
	"/api/planner-shares/{code}/close":          {Replaced, true},
	"/api/planner-shares/{code}/details":        {Replaced, true},
	"/api/planner-shares/{code}/heartbeat":      {Replaced, false},
	"/api/planner-shares/{code}/join":           {Replaced, true},
	"/api/planner-shares/{code}/leave":          {Replaced, true},
	"/api/planner-shares/{code}/save-state":     {Replaced, true},
	"/api/schematic-maker":                      {Replaced, true},
	"/api/session-planner/analyze":              {Replaced, false},
	// legacy handlers on old tables: fixed 501 until ported
	"/api/analyzeCSV":                   {Replaced, false},
	"/api/custom-rosters":               {Replaced, true},
	"/api/custom-rosters/resolve":       {Replaced, false},
	"/api/custom-rosters/{id}":          {Replaced, true},
	"/api/device-results":               {Retained, false},
	"/api/device-results/upload":        {Retained, false},
	"/api/device-shares":                {Stub, false},
	"/api/device-shares/redeem":         {Replaced, false},
	"/api/device-shares/{id}/close":     {Stub, false},
	"/api/device-shares/{id}/heartbeat": {Stub, false},
	"/api/instructor/sessions/{sessionId}/classes/{classId}/plans/{week}": {Replaced, true},
	"/api/report-cards/sync":                        {Stub, false},
	"/api/report-cards/totals":                      {Replaced, true},
	"/api/request-assignments":                      {Replaced, true},
	"/api/request-assignments/{id}":                 {Replaced, true},
	"/api/roster-edits":                             {Replaced, true},
	"/api/roster-edits/class":                       {Replaced, true},
	"/api/roster-edits/level":                       {Replaced, true},
	"/api/roster-edits/student":                     {Replaced, true},
	"/api/schematics":                               {Replaced, true},
	"/api/schematics/{sessionId}":                   {Replaced, true},
	"/api/session-notes":                            {Replaced, true},
	"/api/session-notes/{id}":                       {Replaced, true},
	"/api/session-reports":                          {Stub, false},
	"/api/session-reports/{id}":                     {Stub, false},
	"/api/sessions/{sessionId}/device-lesson-plans": {Replaced, true},
	"/api/sessions/{sessionId}/instructor-assignments/{assignmentId}":  {Stub, false},
	"/api/sessions/{sessionId}/print-updates":                          {Replaced, true},
	"/api/sessions/{sessionId}/print-updates/resolve":                  {Replaced, true},
	"/api/sessions/{sessionId}/result-classes":                         {Retained, false},
	"/api/sessions/{sessionId}/result-grants":                          {Retained, false},
	"/api/sessions/{sessionId}/result-grants/{grantId}":                {Retained, false},
	"/api/sessions/{sessionId}/result-identities":                      {Retained, false},
	"/api/sessions/{sessionId}/result-identities/reconcile":            {Retained, false},
	"/api/sessions/{sessionId}/results":                                {Retained, false},
	"/api/sessions/{sessionId}/results/conflicts/{conflictId}/resolve": {Retained, false},
	"/api/sessions/{sessionId}/roster-hashes":                          {Replaced, true},
	"/api/teams/{id}/invitable-profiles":                               {Stub, false},
}

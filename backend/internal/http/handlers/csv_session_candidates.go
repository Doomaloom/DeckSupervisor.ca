package handlers

import (
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"

	supabasesvc "cob-aquatics/internal/services/supabase"
	"cob-aquatics/internal/sessionlocation"
	"cob-aquatics/tasks"
)

type csvSessionCandidate struct {
	SessionKey         string             `json:"sessionKey"`
	SourceSessionKeys  []string           `json:"sourceSessionKeys"`
	RawLocations       []string           `json:"rawLocations"`
	DayOfWeek          string             `json:"dayOfWeek"`
	SessionSeason      string             `json:"sessionSeason"`
	SessionYear        int                `json:"sessionYear"`
	StartDate          string             `json:"startDate"`
	EndDate            string             `json:"endDate"`
	Location           string             `json:"location"`
	SessionStartTime24 string             `json:"sessionStartTime24"`
	SessionEndTime24   string             `json:"sessionEndTime24"`
	ClassCount         int                `json:"classCount"`
	StudentCount       int                `json:"studentCount"`
	WaitlistCount      int                `json:"waitlistCount"`
	CourseCodes        []string           `json:"courseCodes"`
	MatchedSession     *csvMatchedSession `json:"matchedSession"`
}

type csvMatchedSession struct {
	ID          string         `json:"id"`
	Label       string         `json:"label"`
	OwnedByUser bool           `json:"ownedByUser"`
	Session     map[string]any `json:"session"`
}

type csvCandidateBucket struct {
	sessionKey    string
	dayOfWeek     string
	sessionSeason string
	sessionYear   int
	location      string
	startTime24   string
	endTime24     string
}

func (h *API) CSVSessionCandidates(w http.ResponseWriter, r *http.Request) {
	client, err := h.clients.FromRequest(r)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	profile, err := loadOrCreateProfile(r, client)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	file, _, err := r.FormFile("csv_file")
	if err != nil {
		http.Error(w, "No file uploaded", http.StatusBadRequest)
		return
	}
	defer file.Close()

	extracted, err := tasks.ExtractClassesFromCSV(file)
	if err != nil {
		http.Error(w, "Error extracting classes from CSV", http.StatusBadRequest)
		return
	}

	termSeason := strings.TrimSpace(r.FormValue("termSeason"))
	termYear := 0
	if rawYear := strings.TrimSpace(r.FormValue("termYear")); rawYear != "" {
		if parsedYear, parseErr := strconv.Atoi(rawYear); parseErr == nil && parsedYear > 0 {
			termYear = parsedYear
		}
	}

	if profile.AccountType == "full_time" {
		if strings.TrimSpace(r.FormValue("teamId")) == "" {
			http.Error(w, "Missing team id", http.StatusBadRequest)
			return
		}
		if termSeason != "" && termYear > 0 {
			extracted = filterExtractedClassesByTerm(extracted, termSeason, termYear)
		}
	}

	scopeSessions, err := loadCSVMatchScopeSessions(r, client, profile)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	candidates := buildCSVSessionCandidates(extracted.Sessions, scopeSessions, profile.ID)
	writeJSON(w, map[string]any{
		"sessions":         candidates,
		"classesBySession": extracted.ClassesBySession,
	})
}

func loadCSVMatchScopeSessions(r *http.Request, client *supabasesvc.Client, profile *profileRow) ([]sessionRow, error) {
	if profile.AccountType == "full_time" {
		teamID := strings.TrimSpace(r.FormValue("teamId"))
		termSeason := strings.ToLower(strings.TrimSpace(r.FormValue("termSeason")))
		termYear, _ := strconv.Atoi(strings.TrimSpace(r.FormValue("termYear")))

		query := url.Values{}
		query.Set("team_id", "eq."+teamID)
		query.Set("select", "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at")
		var rows []sessionRow
		if err := client.Get(r.Context(), "/rest/v1/sessions", query, &rows); err != nil {
			return nil, err
		}

		filtered := make([]sessionRow, 0, len(rows))
		for _, row := range rows {
			if termSeason != "" && termYear > 0 {
				season := strings.ToLower(strings.TrimSpace(csvStringValue(row.SessionSeason)))
				year := sessionYearValue(row)
				if season != termSeason || year != termYear {
					continue
				}
			}
			filtered = append(filtered, row)
		}
		return filtered, nil
	}

	ownQuery := url.Values{}
	ownQuery.Set("created_by", "eq."+profile.ID)
	ownQuery.Set("select", "id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at")
	var ownRows []sessionRow
	if err := client.Get(r.Context(), "/rest/v1/sessions", ownQuery, &ownRows); err != nil {
		return nil, err
	}

	shareQuery := url.Values{}
	shareQuery.Set("shared_with", "eq."+client.User.ID)
	shareQuery.Set("share_date", "eq."+torontoToday())
	shareQuery.Set("select", "sessions(id,team_id,created_by,session_day,session_season,session_year,start_date,end_date,location,source_locations,session_start_time24,session_end_time24,instructors,updated_at)")
	var sharedRows []struct {
		Sessions *sessionRow `json:"sessions"`
	}
	if err := client.Get(r.Context(), "/rest/v1/session_shares", shareQuery, &sharedRows); err != nil {
		return nil, err
	}

	merged := make(map[string]sessionRow)
	for _, row := range ownRows {
		merged[row.ID] = row
	}
	for _, row := range sharedRows {
		if row.Sessions == nil || strings.TrimSpace(row.Sessions.ID) == "" {
			continue
		}
		merged[row.Sessions.ID] = *row.Sessions
	}

	rows := make([]sessionRow, 0, len(merged))
	for _, row := range merged {
		rows = append(rows, row)
	}
	return rows, nil
}

func filterExtractedClassesByTerm(result *tasks.ExtractedCSVResult, season string, year int) *tasks.ExtractedCSVResult {
	normalizedSeason := strings.ToLower(strings.TrimSpace(season))
	if normalizedSeason == "" || year <= 0 {
		return result
	}

	filteredSessions := make([]tasks.ExtractedSession, 0, len(result.Sessions))
	filteredClassesBySession := make(map[string][]tasks.ExtractedClass)
	for _, session := range result.Sessions {
		if strings.ToLower(strings.TrimSpace(session.SessionSeason)) != normalizedSeason {
			continue
		}
		if session.SessionYear != year {
			continue
		}
		filteredSessions = append(filteredSessions, session)
		if classes := result.ClassesBySession[session.SessionKey]; len(classes) > 0 {
			filteredClassesBySession[session.SessionKey] = classes
		}
	}
	return &tasks.ExtractedCSVResult{
		Sessions:         filteredSessions,
		ClassesBySession: filteredClassesBySession,
	}
}

func buildCSVSessionCandidates(extractedSessions []tasks.ExtractedSession, sessions []sessionRow, userID string) []csvSessionCandidate {
	candidates := make([]csvSessionCandidate, 0, len(extractedSessions))
	grouped := make(map[string]*csvSessionCandidate)
	for _, extractedSession := range extractedSessions {
		bucket := &csvCandidateBucket{
			sessionKey:    extractedSession.SessionKey,
			dayOfWeek:     extractedSession.DayOfWeek,
			sessionSeason: extractedSession.SessionSeason,
			sessionYear:   extractedSession.SessionYear,
			location:      extractedSession.Location,
			startTime24:   extractedSession.SessionStartTime24,
			endTime24:     extractedSession.SessionEndTime24,
		}
		matchedRow := matchCSVSessionCandidateRow(bucket, sessions)
		if matchedRow == nil {
			candidates = append(candidates, csvSessionCandidate{
				SessionKey:         extractedSession.SessionKey,
				SourceSessionKeys:  []string{extractedSession.SessionKey},
				RawLocations:       sessionlocation.NormalizeAll([]string{extractedSession.Location}),
				DayOfWeek:          extractedSession.DayOfWeek,
				SessionSeason:      extractedSession.SessionSeason,
				SessionYear:        extractedSession.SessionYear,
				StartDate:          extractedSession.StartDate,
				EndDate:            extractedSession.EndDate,
				Location:           extractedSession.Location,
				SessionStartTime24: extractedSession.SessionStartTime24,
				SessionEndTime24:   extractedSession.SessionEndTime24,
				ClassCount:         extractedSession.ClassCount,
				StudentCount:       extractedSession.StudentCount,
				WaitlistCount:      extractedSession.WaitlistCount,
				CourseCodes:        append([]string(nil), extractedSession.CourseCodes...),
				MatchedSession:     nil,
			})
			continue
		}

		group, exists := grouped[matchedRow.ID]
		if !exists {
			displayLocation := csvStringValue(matchedRow.Location)
			if strings.TrimSpace(displayLocation) == "" {
				displayLocation = extractedSession.Location
			}
			next := csvSessionCandidate{
				SessionKey:         matchedRow.ID,
				SourceSessionKeys:  []string{extractedSession.SessionKey},
				RawLocations:       sessionlocation.NormalizeAll([]string{extractedSession.Location}),
				DayOfWeek:          extractedSession.DayOfWeek,
				SessionSeason:      extractedSession.SessionSeason,
				SessionYear:        extractedSession.SessionYear,
				StartDate:          extractedSession.StartDate,
				EndDate:            extractedSession.EndDate,
				Location:           displayLocation,
				SessionStartTime24: extractedSession.SessionStartTime24,
				SessionEndTime24:   extractedSession.SessionEndTime24,
				ClassCount:         extractedSession.ClassCount,
				StudentCount:       extractedSession.StudentCount,
				WaitlistCount:      extractedSession.WaitlistCount,
				CourseCodes:        append([]string(nil), extractedSession.CourseCodes...),
				MatchedSession:     buildCSVMatchedSession(*matchedRow, userID),
			}
			grouped[matchedRow.ID] = &next
			continue
		}

		group.SourceSessionKeys = appendUniqueStrings(group.SourceSessionKeys, extractedSession.SessionKey)
		group.RawLocations = appendUniqueStrings(group.RawLocations, extractedSession.Location)
		group.ClassCount += extractedSession.ClassCount
		group.StudentCount += extractedSession.StudentCount
		group.WaitlistCount += extractedSession.WaitlistCount
		group.CourseCodes = appendUniqueStrings(group.CourseCodes, extractedSession.CourseCodes...)
		group.SessionStartTime24 = pickEarlierValue(group.SessionStartTime24, extractedSession.SessionStartTime24)
		group.SessionEndTime24 = pickLaterValue(group.SessionEndTime24, extractedSession.SessionEndTime24)
		group.StartDate = pickEarlierValue(group.StartDate, extractedSession.StartDate)
		group.EndDate = pickLaterValue(group.EndDate, extractedSession.EndDate)
	}

	for _, groupedCandidate := range grouped {
		groupedCandidate.RawLocations = sessionlocation.NormalizeAll(groupedCandidate.RawLocations)
		sort.Strings(groupedCandidate.SourceSessionKeys)
		sort.Strings(groupedCandidate.CourseCodes)
		candidates = append(candidates, *groupedCandidate)
	}

	sort.Slice(candidates, func(i, j int) bool {
		dayI := csvCandidateDaySortKey(candidates[i].DayOfWeek)
		dayJ := csvCandidateDaySortKey(candidates[j].DayOfWeek)
		if dayI != dayJ {
			return dayI < dayJ
		}
		if candidates[i].SessionYear != candidates[j].SessionYear {
			return candidates[j].SessionYear < candidates[i].SessionYear
		}
		seasonI := strings.ToLower(strings.TrimSpace(candidates[i].SessionSeason))
		seasonJ := strings.ToLower(strings.TrimSpace(candidates[j].SessionSeason))
		if seasonI != seasonJ {
			return seasonI < seasonJ
		}
		return strings.ToLower(candidates[i].Location) < strings.ToLower(candidates[j].Location)
	})

	return candidates
}

func matchCSVSessionCandidate(bucket *csvCandidateBucket, sessions []sessionRow, userID string) *csvMatchedSession {
	match := matchCSVSessionCandidateRow(bucket, sessions)
	if match == nil {
		return nil
	}
	return buildCSVMatchedSession(*match, userID)
}

func matchCSVSessionCandidateRow(bucket *csvCandidateBucket, sessions []sessionRow) *sessionRow {
	exactMatches := make([]sessionRow, 0, len(sessions))
	legacyMatches := make([]sessionRow, 0, 1)
	candidateSeason := strings.ToLower(strings.TrimSpace(bucket.sessionSeason))
	candidateLocation := sessionlocation.NormalizeKey(bucket.location)
	for _, session := range sessions {
		sessionSeason := strings.ToLower(strings.TrimSpace(csvStringValue(session.SessionSeason)))
		if strings.TrimSpace(session.SessionDay) != bucket.dayOfWeek {
			continue
		}
		if sessionSeason != candidateSeason {
			continue
		}
		if sessionYearValue(session) != bucket.sessionYear {
			continue
		}
		if !sessionIncludesRawLocation(session, candidateLocation) {
			continue
		}

		sessionStartTime24 := strings.TrimSpace(csvStringValue(session.SessionStartTime24))
		sessionEndTime24 := strings.TrimSpace(csvStringValue(session.SessionEndTime24))
		if sessionStartTime24 == bucket.startTime24 && sessionEndTime24 == bucket.endTime24 {
			exactMatches = append(exactMatches, session)
			continue
		}
		if sessionStartTime24 == "" && sessionEndTime24 == "" {
			legacyMatches = append(legacyMatches, session)
		}
	}
	if len(exactMatches) > 0 {
		sortSessionRowsForMatch(exactMatches)
		return &exactMatches[0]
	}
	if len(legacyMatches) == 0 {
		return nil
	}
	sortSessionRowsForMatch(legacyMatches)
	return &legacyMatches[0]
}

func buildCSVMatchedSession(match sessionRow, userID string) *csvMatchedSession {
	return &csvMatchedSession{
		ID:          match.ID,
		Label:       csvSessionLabel(match),
		OwnedByUser: match.CreatedBy == userID,
		Session: map[string]any{
			"id":                   match.ID,
			"team_id":              match.TeamID,
			"created_by":           match.CreatedBy,
			"session_day":          match.SessionDay,
			"session_season":       match.SessionSeason,
			"session_year":         match.SessionYear,
			"start_date":           match.StartDate,
			"end_date":             match.EndDate,
			"location":             match.Location,
			"source_locations":     sessionlocation.EffectiveSourceLocations(match.Location, match.SourceLocations),
			"session_start_time24": match.SessionStartTime24,
			"session_end_time24":   match.SessionEndTime24,
			"instructors":          match.Instructors,
		},
	}
}

func sortSessionRowsForMatch(rows []sessionRow) {
	sort.Slice(rows, func(i, j int) bool {
		leftCombined := len(sessionlocation.EffectiveSourceLocations(rows[i].Location, rows[i].SourceLocations)) > 1
		rightCombined := len(sessionlocation.EffectiveSourceLocations(rows[j].Location, rows[j].SourceLocations)) > 1
		if leftCombined != rightCombined {
			return leftCombined
		}
		left := strings.TrimSpace(csvStringValue(rows[i].UpdatedAt))
		right := strings.TrimSpace(csvStringValue(rows[j].UpdatedAt))
		if left != right {
			return left > right
		}
		return rows[i].ID > rows[j].ID
	})
}

func sessionIncludesRawLocation(session sessionRow, candidateLocation string) bool {
	for _, sourceLocation := range sessionlocation.EffectiveSourceLocations(session.Location, session.SourceLocations) {
		if sessionlocation.NormalizeKey(sourceLocation) == candidateLocation {
			return true
		}
	}
	return false
}

func appendUniqueStrings(values []string, additions ...string) []string {
	if len(additions) == 0 {
		return values
	}
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values)+len(additions))
	for _, value := range values {
		key := strings.TrimSpace(value)
		if key == "" {
			continue
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, key)
	}
	for _, value := range additions {
		trimmed := strings.TrimSpace(value)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}

func pickEarlierValue(current, next string) string {
	current = strings.TrimSpace(current)
	next = strings.TrimSpace(next)
	switch {
	case current == "":
		return next
	case next == "":
		return current
	case next < current:
		return next
	default:
		return current
	}
}

func pickLaterValue(current, next string) string {
	current = strings.TrimSpace(current)
	next = strings.TrimSpace(next)
	switch {
	case current == "":
		return next
	case next == "":
		return current
	case next > current:
		return next
	default:
		return current
	}
}

func sessionYearValue(row sessionRow) int {
	if row.SessionYear != nil && *row.SessionYear > 0 {
		return *row.SessionYear
	}
	if row.StartDate == nil || strings.TrimSpace(*row.StartDate) == "" {
		return 0
	}
	if len(*row.StartDate) < 4 {
		return 0
	}
	year, err := strconv.Atoi((*row.StartDate)[:4])
	if err != nil {
		return 0
	}
	return year
}

func csvSessionLabel(row sessionRow) string {
	parts := make([]string, 0, 4)
	if day := strings.TrimSpace(row.SessionDay); day != "" {
		parts = append(parts, day)
	}
	if season := strings.TrimSpace(csvStringValue(row.SessionSeason)); season != "" {
		parts = append(parts, season)
	}
	if year := sessionYearValue(row); year > 0 {
		parts = append(parts, strconv.Itoa(year))
	}
	if location := strings.TrimSpace(csvStringValue(row.Location)); location != "" {
		parts = append(parts, location)
	}
	label := strings.Join(parts, " ")
	if timeRange := formatSessionTimeRange(csvStringValue(row.SessionStartTime24), csvStringValue(row.SessionEndTime24)); timeRange != "" {
		if label == "" {
			return timeRange
		}
		return label + " | " + timeRange
	}
	if label == "" {
		return "Session"
	}
	return label
}

func csvStringValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func formatSessionTimeRange(startTime24, endTime24 string) string {
	startLabel := formatTime24(startTime24)
	endLabel := formatTime24(endTime24)
	if startLabel == "" || endLabel == "" {
		return ""
	}
	return startLabel + "-" + endLabel
}

func formatTime24(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}
	parts := strings.Split(trimmed, ":")
	if len(parts) != 2 {
		return trimmed
	}
	hour, err := strconv.Atoi(parts[0])
	if err != nil {
		return trimmed
	}
	minute, err := strconv.Atoi(parts[1])
	if err != nil {
		return trimmed
	}
	suffix := "AM"
	switch {
	case hour == 0:
		hour = 12
	case hour == 12:
		suffix = "PM"
	case hour > 12:
		hour -= 12
		suffix = "PM"
	}
	return strconv.Itoa(hour) + ":" + fmt.Sprintf("%02d", minute) + " " + suffix
}

func csvCandidateDaySortKey(day string) int {
	switch strings.TrimSpace(day) {
	case "Mo":
		return 1
	case "Tu":
		return 2
	case "We":
		return 3
	case "Th":
		return 4
	case "Fr":
		return 5
	case "Sa":
		return 6
	case "Su":
		return 7
	case "Mo,Tu,We,Th,Fr":
		return 8
	case "Mini Session 1":
		return 9
	case "Mini Session 2":
		return 10
	case "Mini Session 3":
		return 11
	case "Mini Session 4":
		return 12
	default:
		return 99
	}
}

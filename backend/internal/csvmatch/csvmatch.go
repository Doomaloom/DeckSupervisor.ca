// Package csvmatch holds the pure rules that match the sessions found in an
// uploaded class CSV against a user's stored sessions.
package csvmatch

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"cob-aquatics/internal/sessionlocation"
	"cob-aquatics/tasks"
)

type SessionRow struct {
	ID                 string              `json:"id"`
	TeamID             *string             `json:"team_id"`
	CreatedBy          string              `json:"created_by"`
	SessionDay         string              `json:"session_day"`
	SessionSeason      *string             `json:"session_season"`
	SessionYear        *int                `json:"session_year"`
	StartDate          *string             `json:"start_date"`
	EndDate            *string             `json:"end_date"`
	Location           *string             `json:"location"`
	SourceLocations    []string            `json:"source_locations"`
	SessionStartTime24 *string             `json:"session_start_time24"`
	SessionEndTime24   *string             `json:"session_end_time24"`
	Instructors        []map[string]string `json:"instructors"`
	UpdatedAt          *string             `json:"updated_at,omitempty"`
}

type Candidate struct {
	SessionKey         string          `json:"sessionKey"`
	SourceSessionKeys  []string        `json:"sourceSessionKeys"`
	RawLocations       []string        `json:"rawLocations"`
	DayOfWeek          string          `json:"dayOfWeek"`
	SessionSeason      string          `json:"sessionSeason"`
	SessionYear        int             `json:"sessionYear"`
	StartDate          string          `json:"startDate"`
	EndDate            string          `json:"endDate"`
	Location           string          `json:"location"`
	SessionStartTime24 string          `json:"sessionStartTime24"`
	SessionEndTime24   string          `json:"sessionEndTime24"`
	ClassCount         int             `json:"classCount"`
	StudentCount       int             `json:"studentCount"`
	WaitlistCount      int             `json:"waitlistCount"`
	CourseCodes        []string        `json:"courseCodes"`
	MatchedSession     *MatchedSession `json:"matchedSession"`
}

type MatchedSession struct {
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

func FilterClassesByTerm(result *tasks.ExtractedCSVResult, season string, year int) *tasks.ExtractedCSVResult {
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

func BuildCandidates(extractedSessions []tasks.ExtractedSession, sessions []SessionRow, userID string) []Candidate {
	candidates := make([]Candidate, 0, len(extractedSessions))
	grouped := make(map[string]*Candidate)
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
			candidates = append(candidates, Candidate{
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
			displayLocation := StringValue(matchedRow.Location)
			if strings.TrimSpace(displayLocation) == "" {
				displayLocation = extractedSession.Location
			}
			next := Candidate{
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

func matchCSVSessionCandidate(bucket *csvCandidateBucket, sessions []SessionRow, userID string) *MatchedSession {
	match := matchCSVSessionCandidateRow(bucket, sessions)
	if match == nil {
		return nil
	}
	return buildCSVMatchedSession(*match, userID)
}

func matchCSVSessionCandidateRow(bucket *csvCandidateBucket, sessions []SessionRow) *SessionRow {
	exactMatches := make([]SessionRow, 0, len(sessions))
	legacyMatches := make([]SessionRow, 0, 1)
	candidateSeason := strings.ToLower(strings.TrimSpace(bucket.sessionSeason))
	candidateLocation := sessionlocation.NormalizeKey(bucket.location)
	for _, session := range sessions {
		sessionSeason := strings.ToLower(strings.TrimSpace(StringValue(session.SessionSeason)))
		if strings.TrimSpace(session.SessionDay) != bucket.dayOfWeek {
			continue
		}
		if sessionSeason != candidateSeason {
			continue
		}
		if SessionYearValue(session) != bucket.sessionYear {
			continue
		}
		if !sessionIncludesRawLocation(session, candidateLocation) {
			continue
		}

		sessionStartTime24 := strings.TrimSpace(StringValue(session.SessionStartTime24))
		sessionEndTime24 := strings.TrimSpace(StringValue(session.SessionEndTime24))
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

func buildCSVMatchedSession(match SessionRow, userID string) *MatchedSession {
	return &MatchedSession{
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

func sortSessionRowsForMatch(rows []SessionRow) {
	sort.Slice(rows, func(i, j int) bool {
		leftCombined := len(sessionlocation.EffectiveSourceLocations(rows[i].Location, rows[i].SourceLocations)) > 1
		rightCombined := len(sessionlocation.EffectiveSourceLocations(rows[j].Location, rows[j].SourceLocations)) > 1
		if leftCombined != rightCombined {
			return leftCombined
		}
		left := strings.TrimSpace(StringValue(rows[i].UpdatedAt))
		right := strings.TrimSpace(StringValue(rows[j].UpdatedAt))
		if left != right {
			return left > right
		}
		return rows[i].ID > rows[j].ID
	})
}

func sessionIncludesRawLocation(session SessionRow, candidateLocation string) bool {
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

func SessionYearValue(row SessionRow) int {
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

func csvSessionLabel(row SessionRow) string {
	parts := make([]string, 0, 4)
	if day := strings.TrimSpace(row.SessionDay); day != "" {
		parts = append(parts, day)
	}
	if season := strings.TrimSpace(StringValue(row.SessionSeason)); season != "" {
		parts = append(parts, season)
	}
	if year := SessionYearValue(row); year > 0 {
		parts = append(parts, strconv.Itoa(year))
	}
	if location := strings.TrimSpace(StringValue(row.Location)); location != "" {
		parts = append(parts, location)
	}
	label := strings.Join(parts, " ")
	if timeRange := FormatSessionTimeRange(StringValue(row.SessionStartTime24), StringValue(row.SessionEndTime24)); timeRange != "" {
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

func StringValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func FormatSessionTimeRange(startTime24, endTime24 string) string {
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

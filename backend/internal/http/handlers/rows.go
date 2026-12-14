package handlers

import "cob-aquatics/internal/csvmatch"

type profileRow struct {
	ID          string  `json:"id"`
	Email       string  `json:"email"`
	FirstName   string  `json:"first_name"`
	LastName    string  `json:"last_name"`
	Location    *string `json:"location"`
	AccountType string  `json:"account_type"`
}

type teamInviteRow struct {
	ID     string `json:"id"`
	TeamID string `json:"team_id"`
	Status string `json:"status"`
	Teams  *struct {
		Name string `json:"name"`
	} `json:"teams"`
}

type teamMembershipRow struct {
	TeamID string `json:"team_id"`
	Role   string `json:"role"`
	Teams  *struct {
		Name string `json:"name"`
	} `json:"teams"`
}

type teamRow struct {
	ID                 string   `json:"id"`
	Name               string   `json:"name"`
	OwnerID            string   `json:"owner_id,omitempty"`
	AvailableLocations []string `json:"available_locations"`
}

// sessionRow is the session shape shared with the CSV matching rules.
type sessionRow = csvmatch.SessionRow

type shareRow struct {
	AllowRosterEdits bool   `json:"allow_roster_edits"`
	ShareDate        string `json:"share_date"`
}

type reportCardRow struct {
	Instructor          *string `json:"instructor"`
	NumberOfReportCards *int    `json:"number_of_report_cards"`
}

type schematicRow struct {
	SessionID string         `json:"session_id"`
	Data      map[string]any `json:"data"`
}

type rosterLevelEditRow struct {
	Code  string `json:"code"`
	Level string `json:"level"`
}

type rosterStudentLevelEditRow struct {
	Code            string `json:"code"`
	StudentNameHash string `json:"student_name_hash"`
	Level           string `json:"level"`
}

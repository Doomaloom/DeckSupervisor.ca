package handlers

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

type sessionRow struct {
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

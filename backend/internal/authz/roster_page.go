package authz

import "context"

// SessionPage keeps the current-session wire shape. A missing section lets
// the client use its existing independent reader. An empty array is final.
type SessionPage struct {
	*SessionDetail
	Edits       *RosterEditsResult   `json:"edits,omitempty"`
	Groups      *[]CustomRosterGroup `json:"groups,omitempty"`
	Print       *PrintPage           `json:"print,omitempty"`
	ReportCards *ReportCardPage      `json:"report_cards,omitempty"`
	Results     *ResultsPage         `json:"results,omitempty"`
}

type PrintPage struct {
	Progress       *SetupProgress `json:"progress"`
	Record         *Schematic     `json:"record"`
	PendingUpdates *int           `json:"pending_updates"`
}

type ReportCardPage struct {
	Snapshot *ReportCardSnapshot `json:"snapshot"`
	Record   *Schematic          `json:"record"`
}

type ReportCardSnapshot struct {
	Revision *int              `json:"revision"`
	Counts   []ReportCardCount `json:"counts"`
}

func (p *ReportCardPage) valid(sessionID string) bool {
	if p == nil || p.Snapshot == nil || p.Snapshot.Revision == nil || *p.Snapshot.Revision < 0 || p.Snapshot.Counts == nil {
		return false
	}
	for _, count := range p.Snapshot.Counts {
		if !validID(count.SessionInstructorID) || count.Count == nil || *count.Count < 0 || *count.Count > 1000 {
			return false
		}
	}
	// No schematic is a valid opening state. An unrelated one is never usable.
	return p.Record == nil || (p.Record.SessionID == sessionID && p.Record.Revision >= 1 && len(p.Record.Data) > 0)
}

// LoadSessionPage keeps an unavailable optional RPC from blocking the
// ordinary session read. Never retry a refusal, missing session or cancellation.
func LoadSessionPage(ctx context.Context, c Caller, account, sessionID, include string) (*SessionPage, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	if include == "rosters" || include == "print" || include == "report-cards" || include == "results" {
		page, err := readSessionPage(ctx, c, account, sessionID, include)
		if err != ErrUpstream || ctx.Err() != nil {
			return page, err
		}
	}
	detail, err := CurrentSession(ctx, c, account, sessionID)
	if err != nil {
		return nil, err
	}
	return &SessionPage{SessionDetail: detail}, nil
}

func readSessionPage(ctx context.Context, c Caller, account, sessionID, include string) (*SessionPage, error) {
	var data struct {
		Detail      sessionSnapshot    `json:"detail"`
		Edits       *RosterEditsResult `json:"edits"`
		Print       *PrintPage         `json:"print"`
		ReportCards *ReportCardPage    `json:"report_cards"`
		Results     *ResultsPage       `json:"results"`
		Groups      []struct {
			CustomRosterGroup
			OwnerAccountID string `json:"owner_account_id"`
		} `json:"groups"`
	}
	name := "my_roster_page"
	args := map[string]any{"p_session": sessionID}
	switch include {
	case "report-cards":
		name = "my_report_card_page"
	case "results":
		name = "my_results_page"
	default:
		args["p_include"] = include
	}
	if err := c.RPC(ctx, name, args, &data); err != nil {
		return nil, Map(err)
	}
	if err := data.Detail.check(account); err != nil {
		return nil, err
	}
	detail, err := data.Detail.detail(sessionID)
	if err != nil {
		return nil, err
	}
	page := &SessionPage{SessionDetail: detail}
	if include == "results" {
		if detail.Access.Mode == "responsible" && detail.Session.ArchivedAt == nil {
			if !data.Results.valid(sessionID) {
				return nil, ErrUpstream
			}
			page.Results = data.Results
		}
		return page, nil
	}
	if include == "report-cards" {
		if detail.canReadSetup() {
			if !data.ReportCards.valid(sessionID) {
				return nil, ErrUpstream
			}
			page.ReportCards = data.ReportCards
			// Older page readers omit edits. The client can still request
			// them separately, but a partial list must never look complete.
			if data.Edits != nil && data.Edits.Classes != nil && data.Edits.Enrolments != nil {
				page.Edits = data.Edits
			}
		}
		return page, nil
	}
	if data.Edits == nil || data.Edits.Classes == nil || data.Edits.Enrolments == nil {
		return nil, ErrUpstream
	}
	page.Edits = data.Edits
	if include == "rosters" {
		if data.Groups == nil {
			return nil, ErrUpstream
		}
		groups := make([]CustomRosterGroup, 0, len(data.Groups))
		for _, group := range data.Groups {
			if group.OwnerAccountID != account || group.SessionID != sessionID {
				return nil, ErrNotAllowed
			}
			if group.ClassIDs == nil || group.EnrolmentIDs == nil {
				return nil, ErrUpstream
			}
			groups = append(groups, group.CustomRosterGroup)
		}
		page.Groups = &groups
	} else if detail.canReadSetup() {
		p := data.Print
		if p == nil || p.Progress == nil || !validDayOneStatus(p.Progress.DayOneStatus) ||
			p.PendingUpdates == nil || *p.PendingUpdates < 0 ||
			(p.Record != nil && p.Record.SessionID != sessionID) {
			return nil, ErrUpstream
		}
		page.Print = p
	}
	return page, nil
}

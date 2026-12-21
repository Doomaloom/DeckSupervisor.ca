package authz

import "context"

// SessionPage keeps the current-session wire shape. A missing section lets
// the client use its existing independent reader. An empty array is final.
type SessionPage struct {
	*SessionDetail
	Edits  *RosterEditsResult   `json:"edits,omitempty"`
	Groups *[]CustomRosterGroup `json:"groups,omitempty"`
	Print  *PrintPage           `json:"print,omitempty"`
}

type PrintPage struct {
	Progress       *SetupProgress `json:"progress"`
	Record         *Schematic     `json:"record"`
	PendingUpdates *int           `json:"pending_updates"`
}

// LoadSessionPage keeps an unavailable optional RPC from blocking the
// ordinary session read. Never retry a refusal, missing session or cancellation.
func LoadSessionPage(ctx context.Context, c Caller, account, sessionID, include string) (*SessionPage, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	if include == "rosters" || include == "print" {
		page, err := readRosterPage(ctx, c, account, sessionID, include)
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

func readRosterPage(ctx context.Context, c Caller, account, sessionID, include string) (*SessionPage, error) {
	var data struct {
		Detail sessionSnapshot    `json:"detail"`
		Edits  *RosterEditsResult `json:"edits"`
		Print  *PrintPage         `json:"print"`
		Groups []struct {
			CustomRosterGroup
			OwnerAccountID string `json:"owner_account_id"`
		} `json:"groups"`
	}
	if err := c.RPC(ctx, "my_roster_page", map[string]any{"p_session": sessionID, "p_include": include}, &data); err != nil {
		return nil, Map(err)
	}
	if err := data.Detail.check(account); err != nil {
		return nil, err
	}
	detail, err := data.Detail.detail(sessionID)
	if err != nil {
		return nil, err
	}
	if data.Edits == nil || data.Edits.Classes == nil || data.Edits.Enrolments == nil {
		return nil, ErrUpstream
	}
	page := &SessionPage{SessionDetail: detail, Edits: data.Edits}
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

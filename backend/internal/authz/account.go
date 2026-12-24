package authz

import "context"

type AccountProfile struct {
	InstructorSearch  bool    `json:"instructor_search,omitempty"`
	ID                string  `json:"id"`
	Email             *string `json:"email"`
	FirstName         *string `json:"first_name"`
	LastName          *string `json:"last_name"`
	PreferredLocation *string `json:"preferred_location"`
}

type AccountData struct {
	Profile      *AccountProfile `json:"profile"`
	Capabilities Capabilities    `json:"capabilities"`
	Invites      []Invite        `json:"invites"`
	Memberships  []Membership    `json:"memberships"`
	Home         *SwimmingHome   `json:"home,omitempty"`
}

type SwimmingHome struct {
	*MineSessionsResult
	Assignments []InstructorSession `json:"assignments"`
}

// Never send the raw snapshot: it still needs the same role precedence and
// staff masking as a standalone /sessions/mine read.
type homeSnapshot struct {
	Library     sessionSnapshot     `json:"library"`
	Assignments []InstructorSession `json:"assignments"`
}

func (s *homeSnapshot) view(account string) (*SwimmingHome, error) {
	if err := s.Library.check(account); err != nil {
		return nil, err
	}
	if s.Assignments == nil {
		return nil, ErrUpstream
	}
	library, err := s.Library.list(false)
	if err != nil {
		return nil, err
	}
	return &SwimmingHome{MineSessionsResult: library, Assignments: s.Assignments}, nil
}

func ReadSwimmingHome(ctx context.Context, c Caller, account string) (*SwimmingHome, error) {
	var data homeSnapshot
	if err := c.RPC(ctx, "my_swimming_home", map[string]any{"p_teaching": true}, &data); err != nil {
		return nil, Map(err)
	}
	return data.view(account)
}

func ReadAccount(ctx context.Context, c Caller, account string, home bool) (*AccountData, error) {
	var data struct {
		AccountData
		Initial *homeSnapshot `json:"home"`
	}
	if err := c.RPC(ctx, "my_account_snapshot", map[string]any{"p_home": home}, &data); err != nil {
		return nil, Map(err)
	}
	if !validID(account) || data.Capabilities.AccountID != account || (data.Profile != nil && data.Profile.ID != account) {
		return nil, ErrNotAllowed
	}
	if data.Capabilities.Roles == nil || data.Capabilities.Designations == nil || data.Memberships == nil || data.Invites == nil {
		return nil, ErrUpstream
	}
	if home && data.Capabilities.EmailConfirmed && data.Initial != nil {
		visible, err := data.Initial.view(account)
		if err != nil {
			return nil, err
		}
		data.Home = visible
	}
	return &data.AccountData, nil
}

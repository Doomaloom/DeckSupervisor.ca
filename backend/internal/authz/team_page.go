package authz

import "context"

// SwimmingTeamPage exposes names only for the selected team. The owner's
// invitations contain identifiers only, matching the invite controls.
type SwimmingTeamPage struct {
	CanManage bool         `json:"can_manage"`
	Centres   []TeamCentre `json:"centres"`
	Teams     []struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Owner bool   `json:"owner"`
	} `json:"teams"`
	Panel *struct {
		TeamID  string       `json:"team_id"`
		Members []TeamMember `json:"members"`
		Invites []struct {
			ID      string `json:"id"`
			Invitee string `json:"invitee_account_id"`
		} `json:"invites"`
	} `json:"panel"`
}

func ReadSwimmingTeams(ctx context.Context, c Caller, account, selected string, manage bool) (*SwimmingTeamPage, error) {
	var selection any
	if selected != "" {
		if !validID(selected) {
			return nil, ErrInvalid
		}
		selection = selected
	}
	var data struct {
		SwimmingTeamPage
		AccountID string `json:"account_id"`
	}
	args := map[string]any{"p_manage": manage, "p_selected": selection}
	if err := c.RPC(ctx, "my_swimming_teams", args, &data); err != nil {
		return nil, Map(err)
	}
	if data.AccountID != account || !validID(account) || (data.CanManage && !manage) {
		return nil, ErrNotAllowed
	}
	if data.Teams == nil || data.Centres == nil {
		return nil, ErrUpstream
	}
	if !data.CanManage && len(data.Centres) != 0 {
		return nil, ErrNotAllowed
	}

	// A member may have left the selected team since opening the picker.
	// Match the database's fallback to the first remaining visible team.
	var expected string
	var owner bool
	for _, team := range data.Teams {
		if !validID(team.ID) || team.Name == "" {
			return nil, ErrUpstream
		}
		if team.Owner && !data.CanManage {
			return nil, ErrNotAllowed
		}
		if expected == "" || team.ID == selected {
			expected, owner = team.ID, team.Owner
		}
	}
	if expected == "" {
		if data.Panel != nil {
			return nil, ErrNotAllowed
		}
	} else {
		panel := data.Panel
		if panel == nil || panel.Members == nil || panel.Invites == nil {
			return nil, ErrUpstream
		}
		if panel.TeamID != expected || (!owner && len(panel.Invites) > 0) {
			return nil, ErrNotAllowed
		}
	}
	return &data.SwimmingTeamPage, nil
}

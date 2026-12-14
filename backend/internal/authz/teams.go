package authz

import (
	"context"
	"net/url"
	"strings"
)

// RLS on teams admits only current owners and members. The additional filters
// narrow that set for the two tabs. Teams never confer access to other data.
type Team struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	ProgramID string   `json:"program_id"`
	Centres   []string `json:"centres"`
	Locations []string `json:"available_locations"`
}

func Teams(ctx context.Context, c Caller, account, view, id string) ([]Team, error) {
	q := url.Values{"select": {"id,name,program_id,team_centres(centre_id,centres(name))"}, "order": {"name,id"}}
	switch view {
	case "current":
	case "owned":
		q.Set("owner_account_id", "eq."+account)
	case "member":
		q.Set("select", q.Get("select")+",team_members!inner(account_id)")
		q.Set("team_members.account_id", "eq."+account)
	case "details":
		if !validID(id) {
			return nil, ErrInvalid
		}
		q.Set("id", "eq."+id)
	default:
		return nil, ErrInvalid
	}
	var rows []struct {
		Team
		Links []struct {
			CentreID string                `json:"centre_id"`
			Centre   struct{ Name string } `json:"centres"`
		} `json:"team_centres"`
	}
	if err := c.Get(ctx, "/rest/v1/teams", q, &rows); err != nil {
		return nil, Map(err)
	}
	if view == "details" && len(rows) == 0 {
		return nil, ErrNotAllowed
	}
	out := make([]Team, 0, len(rows))
	for _, r := range rows {
		t := r.Team
		t.Centres = []string{}
		t.Locations = []string{}
		for _, link := range r.Links {
			t.Centres = append(t.Centres, link.CentreID)
			t.Locations = append(t.Locations, link.Centre.Name)
		}
		out = append(out, t)
	}
	return out, nil
}

type TeamCentre struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Centre choices are hints for the form. create_team checks scopes at write time.
func SwimmingCentres(ctx context.Context, c Caller) ([]TeamCentre, error) {
	const swimming = "00000000-0000-0000-0000-000000005001"
	caps, err := GetCapabilities(ctx, c)
	if err != nil {
		return nil, err
	}
	allowed := map[string]bool{}
	var families []string
	for _, r := range caps.Roles {
		if r.Role != "programmer" || r.ProgramID == nil || *r.ProgramID != swimming {
			continue
		}
		for _, s := range r.Scopes {
			if s.CentreID != "" {
				allowed[s.CentreID] = true
			}
			if s.FamilyID != "" {
				families = append(families, s.FamilyID)
			}
		}
	}
	if len(families) > 0 {
		type link struct {
			CentreID string `json:"centre_id"`
		}
		links, err := scheduleRows[link](ctx, c, "family_centres", "family_id", families, url.Values{"select": {"centre_id"}, "effective_from": {"lte.now"}, "or": {"(effective_to.is.null,effective_to.gt.now)"}, "order": {"id"}})
		if err != nil {
			return nil, Map(err)
		}
		for _, l := range links {
			allowed[l.CentreID] = true
		}
	}
	out := []TeamCentre{}
	if len(allowed) == 0 {
		return out, nil
	}
	var rows []TeamCentre
	if err := c.Get(ctx, "/rest/v1/centres", url.Values{"select": {"id,name"}, "active": {"eq.true"}, "order": {"name,id"}}, &rows); err != nil {
		return nil, Map(err)
	}
	for _, r := range rows {
		if allowed[r.ID] {
			out = append(out, r)
		}
	}
	return out, nil
}

type teamName struct {
	Name string `json:"name"`
}
type Membership struct {
	TeamID string    `json:"team_id"`
	Role   string    `json:"role"`
	Teams  *teamName `json:"teams"`
}
type Invite struct {
	ID      string    `json:"id"`
	TeamID  string    `json:"team_id"`
	Invitee string    `json:"invitee_account_id"`
	Status  string    `json:"status"`
	Teams   *teamName `json:"teams"`
}

func AccountTeams(ctx context.Context, c Caller, account string) ([]Invite, []Membership, error) {
	memberships := []Membership{}
	q := url.Values{"select": {"team_id,role,teams(name)"}, "account_id": {"eq." + account}, "order": {"team_id"}}
	if err := c.Get(ctx, "/rest/v1/team_members", q, &memberships); err != nil {
		return nil, nil, Map(err)
	}
	invites, err := PendingInvites(ctx, c, account, "")
	if err != nil || len(invites) == 0 {
		return invites, memberships, err
	}
	var names []struct {
		TeamID string `json:"team_id"`
		Name   string `json:"name"`
	}
	if err := c.RPC(ctx, "my_pending_team_names", map[string]any{}, &names); err != nil {
		return nil, nil, Map(err)
	}
	byID := map[string]*teamName{}
	for _, n := range names {
		byID[n.TeamID] = &teamName{Name: n.Name}
	}
	for i := range invites {
		invites[i].Teams = byID[invites[i].TeamID]
	}
	return invites, memberships, nil
}

func PendingInvites(ctx context.Context, c Caller, account, team string) ([]Invite, error) {
	q := url.Values{"select": {"id,team_id,invitee_account_id,status"}, "status": {"eq.pending"}, "order": {"created_at,id"}}
	if team == "" {
		q.Set("invitee_account_id", "eq."+account)
	} else {
		if !validID(team) {
			return nil, ErrInvalid
		}
		q.Set("team_id", "eq."+team)
		q.Set("invited_by_account_id", "eq."+account)
	}
	rows := []Invite{}
	if err := c.Get(ctx, "/rest/v1/team_invites", q, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

type TeamMember struct {
	Account string  `json:"account_id"`
	First   *string `json:"first_name"`
	Last    *string `json:"last_name"`
}

func TeamMembers(ctx context.Context, c Caller, team string) ([]TeamMember, error) {
	if !validID(team) {
		return nil, ErrInvalid
	}
	rows := []TeamMember{}
	if err := c.RPC(ctx, "team_member_names", map[string]string{"p_team": team}, &rows); err != nil {
		return nil, Map(err)
	}
	return rows, nil
}

func CreateTeam(ctx context.Context, c Caller, name, program string, centres []string) (string, error) {
	if strings.TrimSpace(name) == "" || !validID(program) || centres == nil {
		return "", ErrInvalid
	}
	for _, id := range centres {
		if !validID(id) {
			return "", ErrInvalid
		}
	}
	var id string
	if err := c.RPC(ctx, "create_team", map[string]any{"p_name": name, "p_program": program, "p_centres": centres}, &id); err != nil {
		return "", Map(err)
	}
	return id, nil
}
func UpdateTeam(ctx context.Context, c Caller, id, name string) error {
	if !validID(id) || strings.TrimSpace(name) == "" {
		return ErrInvalid
	}
	return c.RPC(ctx, "update_team", map[string]string{"p_team": id, "p_name": name}, nil)
}
func CreateInvite(ctx context.Context, c Caller, team, account string) (*Invite, error) {
	if !validID(team) || !validID(account) {
		return nil, ErrInvalid
	}
	var id string
	if err := c.RPC(ctx, "create_team_invite", map[string]string{"p_team": team, "p_invitee": account}, &id); err != nil {
		return nil, Map(err)
	}
	return &Invite{ID: id, TeamID: team, Invitee: account, Status: "pending"}, nil
}
func RespondToInvite(ctx context.Context, c Caller, id, action string) error {
	if !validID(id) {
		return ErrInvalid
	}
	switch action {
	case "accept", "decline", "revoke":
		return c.RPC(ctx, action+"_team_invite", map[string]string{"invite_id": id}, nil)
	default:
		return ErrInvalid
	}
}
func RemoveTeamMember(ctx context.Context, c Caller, team, account string) error {
	if !validID(team) || !validID(account) {
		return ErrInvalid
	}
	return c.RPC(ctx, "remove_team_member", map[string]string{"p_team": team, "p_account": account}, nil)
}

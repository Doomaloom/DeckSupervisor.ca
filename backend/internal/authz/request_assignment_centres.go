package authz

import "context"

type AssignmentCentre struct {
	ID   string `json:"centre_id"`
	Name string `json:"centre_name"`
}

// RequestAssignmentCentres returns only the place labels needed to display and
// resolve assignments. CSV uploads still need the full schedule conflict check.
func RequestAssignmentCentres(ctx context.Context, c Caller, account, programID, centreID string) ([]AssignmentCentre, error) {
	if !validID(account) || !validID(programID) || (centreID != "" && !validID(centreID)) {
		return nil, ErrInvalid
	}
	var filter any
	if centreID != "" {
		filter = centreID
	}
	var data struct {
		AccountID string             `json:"account_id"`
		Centres   []AssignmentCentre `json:"centres"`
	}
	args := map[string]any{"p_program": programID, "p_centre": filter}
	if err := c.RPC(ctx, "my_request_assignment_centres", args, &data); err != nil {
		return nil, Map(err)
	}
	if data.AccountID != account {
		return nil, ErrNotAllowed
	}
	if data.Centres == nil {
		return nil, ErrUpstream
	}
	for _, place := range data.Centres {
		if !validID(place.ID) || (centreID != "" && place.ID != centreID) {
			return nil, ErrNotAllowed
		}
	}
	return data.Centres, nil
}

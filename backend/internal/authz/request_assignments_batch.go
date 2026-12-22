package authz

import "context"

// One result per input position. A null entry means that row was not saved.
type RequestAssignmentBatch struct {
	Assignments []*RequestAssignment `json:"assignments"`
}

func CreateRequestAssignments(ctx context.Context, c Caller, account string, input []CreateRequestAssignmentInput) (*RequestAssignmentBatch, error) {
	if !validID(account) || len(input) == 0 || len(input) > 100 {
		return nil, ErrInvalid
	}

	// Keep invalid labels out of the write while retaining the other rows'
	// positions. The RPC enforces the caller's permissions on every insert.
	rows := make([]*CreateRequestAssignmentInput, len(input))
	valid := false
	for i := range input {
		if input[i].valid() {
			rows[i] = &input[i]
			valid = true
		}
	}
	if !valid {
		return nil, ErrInvalid
	}

	var result RequestAssignmentBatch
	if err := c.RPC(ctx, "create_request_assignments", map[string]any{"p_assignments": rows}, &result); err != nil {
		return nil, Map(err)
	}
	if len(result.Assignments) != len(input) {
		return nil, ErrUpstream
	}
	for i, saved := range result.Assignments {
		if saved == nil {
			continue
		}
		row := rows[i]
		if saved.CreatedByAccountID != account {
			return nil, ErrNotAllowed
		}
		if row == nil || !validID(saved.ID) || saved.ProgramID != row.ProgramID || saved.CentreID != row.CentreID ||
			saved.EventID != row.EventID || saved.Term != row.Term || saved.InstructorLabel != row.InstructorLabel {
			return nil, ErrUpstream
		}
	}
	return &result, nil
}

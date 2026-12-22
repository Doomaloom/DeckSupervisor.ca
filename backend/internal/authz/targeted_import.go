package authz

import "context"

// A selected session still has to match the file uniquely. Send the usual
// list for that check, plus the detail the importer needs if it succeeds.
func targetedImport(ctx context.Context, c Caller, account string, blocks []ImportBlock, target string) (*ImportOptions, error) {
	if !validID(target) {
		return nil, ErrInvalid
	}
	var data struct {
		Options sessionSnapshot  `json:"options"`
		Target  *sessionSnapshot `json:"target"`
	}
	if err := c.RPC(ctx, "my_targeted_import", map[string]any{"p_session": target, "p_blocks": blocks}, &data); err != nil {
		return nil, Map(err)
	}
	if err := data.Options.check(account); err != nil {
		return nil, err
	}
	list, err := data.Options.list(true)
	if err != nil {
		return nil, err
	}
	result := &ImportOptions{MineSessionsResult: list, InitialSchedule: true}
	if data.Target == nil {
		return result, nil
	}
	if err := data.Target.check(account); err != nil {
		return nil, err
	}
	// Use the same masking as CurrentSession. Only attach this detail if the
	// visible list agrees on the selected session, role and revision.
	detail, err := data.Target.detail(target)
	if err != nil {
		return nil, err
	}
	for _, row := range list.Sessions {
		if row.ID == target && row.Access == detail.Access.Mode && row.Revision == detail.Session.Revision &&
			row.ProgramID == detail.Session.ProgramID && row.CentreID == detail.Session.CentreID && detail.Session.ArchivedAt == nil {
			result.Target = detail
			return result, nil
		}
	}
	return nil, ErrNotAllowed
}

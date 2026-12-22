package authz

import (
	"context"
	"encoding/json"
)

type SetupProgress struct {
	Step             *string `json:"step"`
	AcceptedRevision *int32  `json:"acceptedRevision"`
	DayOneStatus     string  `json:"dayOneStatus"`
}

type SetupInstructors struct {
	Instructors []SessionInstructor `json:"instructors"`
	Revision    int                 `json:"revision"`
	Progress    *SetupProgress      `json:"progress"`
}

// SaveSetupInstructors is for a known next step. If the next step depends
// on a saved schematic, the wizard still reviews the returned roster first.
func SaveSetupInstructors(ctx context.Context, c Caller, session string, roster []RosterInstructorInput, revision int, step string) (*SetupInstructors, error) {
	if revision < 1 || (step != "instructors" && step != "schematic") {
		return nil, ErrInvalid
	}
	entries, err := instructorEntries(session, roster)
	if err != nil {
		return nil, err
	}
	var saved SetupInstructors
	if err := c.RPC(ctx, "save_setup_instructors", map[string]any{
		"p_session": session, "p_roster": entries, "p_expected_revision": revision, "p_step": step,
	}, &saved); err != nil {
		return nil, Map(err)
	}
	if saved.Instructors == nil || len(saved.Instructors) != len(entries) ||
		saved.Progress == nil || saved.Progress.Step == nil || *saved.Progress.Step != step ||
		!validDayOneStatus(saved.Progress.DayOneStatus) {
		return nil, ErrUpstream
	}
	// Only the roster increments the revision. Progress belongs to the caller.
	saved.Revision = revision + 1
	return &saved, nil
}

func validDayOneStatus(status string) bool {
	return status == "pending" || status == "printed" || status == "skipped"
}

// SessionSetup reads when patch is nil. Explicit nulls clear nullable fields.
func SessionSetup(ctx context.Context, caller Caller, sessionID string, patch map[string]json.RawMessage) (*SetupProgress, error) {
	if !validID(sessionID) || (patch != nil && len(patch) == 0) {
		return nil, ErrInvalid
	}
	accepted, present := patch["acceptedRevision"]
	expected, supplied := patch["expectedSessionRevision"]
	if (present && string(accepted) != "null") != supplied || string(expected) == "null" {
		return nil, ErrInvalid
	}
	for key, value := range patch {
		var label string
		switch key {
		case "step":
			if string(value) != "null" && (json.Unmarshal(value, &label) != nil || (label != "instructors" && label != "schematic")) {
				return nil, ErrInvalid
			}
		case "acceptedRevision", "expectedSessionRevision":
			var revision int32
			if string(value) != "null" && (json.Unmarshal(value, &revision) != nil || revision < 1) {
				return nil, ErrInvalid
			}
		case "dayOneStatus":
			if json.Unmarshal(value, &label) != nil || !validDayOneStatus(label) {
				return nil, ErrInvalid
			}
		default:
			return nil, ErrInvalid
		}
	}
	var result SetupProgress
	if err := caller.RPC(ctx, "session_setup", map[string]any{"p_session": sessionID, "p_patch": patch}, &result); err != nil {
		return nil, Map(err)
	}
	return &result, nil
}

type SetupSnapshot struct {
	Detail   *SessionDetail `json:"detail"`
	Progress *SetupProgress `json:"progress"`
	Record   *Schematic     `json:"record"`
}

// The database returns all visible rows. Both setup reads and roster writes
// pass them through the same account check and session field masking.
type setupSnapshotData struct {
	Detail   sessionSnapshot `json:"detail"`
	Progress *SetupProgress  `json:"progress"`
	Record   *Schematic      `json:"record"`
}

func (detail *SessionDetail) canReadSetup() bool {
	return detail.Session.ArchivedAt == nil && (detail.Access.Mode == "responsible" || detail.Access.Mode == "oversight")
}

// LoadSessionSetup reuses CurrentSession's access and field masking rules.
// A non-editor can still open the manual overview without setup metadata.
func LoadSessionSetup(ctx context.Context, c Caller, account, sessionID string) (*SetupSnapshot, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	var data setupSnapshotData
	if err := c.RPC(ctx, "my_setup_snapshot", map[string]any{"p_session": sessionID}, &data); err != nil {
		return nil, Map(err)
	}
	return data.snapshot(account, sessionID)
}

func (data *setupSnapshotData) snapshot(account, sessionID string) (*SetupSnapshot, error) {
	if err := data.Detail.check(account); err != nil {
		return nil, err
	}
	detail, err := data.Detail.detail(sessionID)
	if err != nil {
		return nil, err
	}
	result := &SetupSnapshot{Detail: detail}
	if detail.canReadSetup() {
		if data.Progress == nil || (data.Record != nil && data.Record.SessionID != sessionID) {
			return nil, ErrUpstream
		}
		result.Progress, result.Record = data.Progress, data.Record
	}
	return result, nil
}

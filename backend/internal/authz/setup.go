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
			if json.Unmarshal(value, &label) != nil || (label != "pending" && label != "printed" && label != "skipped") {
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

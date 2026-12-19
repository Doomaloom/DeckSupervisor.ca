package authz

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"strconv"
	"strings"

	"cob-aquatics/internal/services/supabase"
)

const (
	schematicColumns       = "session_id,data,revision,updated_at"
	maxSchematicSessionIDs = 100
	maxSchematicBytes      = 1 << 20
	maxSchematicItems      = 200
	maxSchematicClassIDs   = 50
)

// Schematic is a session layout stored in public.schematics (no free text or names).
type Schematic struct {
	SessionID       string          `json:"session_id"`
	Data            json.RawMessage `json:"data"`
	Revision        int             `json:"revision"`
	UpdatedAt       string          `json:"updated_at"`
	SessionRevision int             `json:"session_revision,omitempty"`
	Classes         []SessionClass  `json:"classes,omitempty"`
}

// GetSchematics reads schematics for up to 100 session IDs as the caller.
// Sessions the caller cannot read are filtered out silently by RLS.
func GetSchematics(ctx context.Context, c Caller, sessionIDs []string) ([]Schematic, error) {
	if len(sessionIDs) > maxSchematicSessionIDs {
		return nil, ErrInvalid
	}
	if len(sessionIDs) == 0 {
		return []Schematic{}, nil
	}
	seen := make(map[string]bool, len(sessionIDs))
	unique := make([]string, 0, len(sessionIDs))
	for _, id := range sessionIDs {
		if !validID(id) {
			return nil, ErrInvalid
		}
		if !seen[id] {
			seen[id] = true
			unique = append(unique, id)
		}
	}
	rows := []Schematic{}
	if err := c.Get(ctx, "/rest/v1/schematics", url.Values{
		"select":     {schematicColumns},
		"session_id": {"in.(" + strings.Join(unique, ",") + ")"},
		"order":      {"session_id"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if rows == nil {
		rows = []Schematic{}
	}
	return rows, nil
}

// GetSchematic reads one session's schematic as the caller, returning ErrNotFound
// when missing or unreadable.
func GetSchematic(ctx context.Context, c Caller, sessionID string) (*Schematic, error) {
	if !validID(sessionID) {
		return nil, ErrInvalid
	}
	var rows []Schematic
	if err := c.Get(ctx, "/rest/v1/schematics", url.Values{
		"session_id": {"eq." + sessionID},
		"select":     {schematicColumns},
		"limit":      {"1"},
	}, &rows); err != nil {
		return nil, Map(err)
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	return &rows[0], nil
}

// SaveSchematic saves a validated layout through save_schematic with optimistic
// revision checking (0 for initial insert, stored revision afterwards).
func SaveSchematic(ctx context.Context, c Caller, sessionID string, data json.RawMessage, expectedRevision int) (*Schematic, error) {
	return SaveSchematicSchedule(ctx, c, sessionID, data, expectedRevision, nil, nil)
}

// A class replacement and its session revision must travel together. Omit
// both for the ordinary layout-only save.
func SaveSchematicSchedule(ctx context.Context, c Caller, sessionID string, data json.RawMessage, expectedRevision int, classes []ClassInput, expectedSessionRevision *int) (*Schematic, error) {
	if !validID(sessionID) || expectedRevision < 0 || (classes == nil) != (expectedSessionRevision == nil) {
		return nil, ErrInvalid
	}
	trimmed := bytes.TrimSpace(data)
	if err := ValidateSchematicData(trimmed); err != nil {
		return nil, ErrInvalid
	}
	rpc := "save_schematic"
	args := map[string]any{
		"p_session":           sessionID,
		"p_data":              json.RawMessage(trimmed),
		"p_expected_revision": expectedRevision,
	}
	if expectedSessionRevision != nil {
		entries, err := classEntries(sessionID, classes)
		if err != nil || len(entries) == 0 || *expectedSessionRevision < 1 {
			return nil, ErrInvalid
		}
		rpc = "save_schematic_schedule"
		args["p_classes"] = entries
		args["p_expected_session_revision"] = *expectedSessionRevision
	}
	var row Schematic
	if err := c.RPC(ctx, rpc, args, &row); err != nil {
		var api *supabase.APIError
		if errors.As(err, &api) && api.Code == "23514" {
			return nil, ErrInvalid
		}
		return nil, Map(err)
	}
	return &row, nil
}

// ValidateSchematicData enforces the schematics_no_names structural allow-list
// (0103_schematics_assignments_plans.sql) so free text and unapproved keys are
// rejected cleanly before reaching the database.
func ValidateSchematicData(raw json.RawMessage) error {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || len(trimmed) > maxSchematicBytes || trimmed[0] != '{' {
		return ErrInvalid
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	var root map[string]any
	if err := dec.Decode(&root); err != nil || root == nil {
		return ErrInvalid
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return ErrInvalid
	}
	for k, v := range root {
		switch k {
		case "version":
			if !jsonIntEquals(v, 1) {
				return ErrInvalid
			}
		case "cover":
			if _, ok := v.(bool); !ok {
				return ErrInvalid
			}
		case "assignments":
			if err := validateSchematicAssignments(v); err != nil {
				return err
			}
		case "spaces":
			if err := validateSchematicSpaces(v); err != nil {
				return err
			}
		default:
			return ErrInvalid
		}
	}
	return nil
}

func validateSchematicAssignments(raw any) error {
	list, ok := raw.([]any)
	if !ok || len(list) > maxSchematicItems {
		return ErrInvalid
	}
	for _, item := range list {
		obj, ok := item.(map[string]any)
		if !ok || obj == nil {
			return ErrInvalid
		}
		for k, v := range obj {
			switch k {
			case "instructorId":
				s, ok := v.(string)
				if !ok || !validID(s) {
					return ErrInvalid
				}
			case "classIds":
				ids, ok := v.([]any)
				if !ok || len(ids) > maxSchematicClassIDs {
					return ErrInvalid
				}
				for _, elem := range ids {
					s, ok := elem.(string)
					if !ok || !validID(s) {
						return ErrInvalid
					}
				}
			case "lane", "order":
				if !jsonIntInRange(v, 0, 999) {
					return ErrInvalid
				}
			default:
				return ErrInvalid
			}
		}
	}
	return nil
}

var validSpaceKinds = map[string]bool{
	"lane":  true,
	"area":  true,
	"deck":  true,
	"bench": true,
	"board": true,
}

func validateSchematicSpaces(raw any) error {
	list, ok := raw.([]any)
	if !ok || len(list) > maxSchematicItems {
		return ErrInvalid
	}
	for _, item := range list {
		obj, ok := item.(map[string]any)
		if !ok || obj == nil {
			return ErrInvalid
		}
		for k, v := range obj {
			switch k {
			case "id", "classId", "instructorId":
				s, ok := v.(string)
				if !ok || !validID(s) {
					return ErrInvalid
				}
			case "kind":
				s, ok := v.(string)
				if !ok || !validSpaceKinds[s] {
					return ErrInvalid
				}
			case "x", "y", "w", "h":
				if !jsonFloatInRange(v, -10000, 10000) {
					return ErrInvalid
				}
			default:
				return ErrInvalid
			}
		}
	}
	return nil
}

func jsonIntEquals(v any, target int64) bool {
	num, ok := v.(json.Number)
	if !ok {
		return false
	}
	n, err := strconv.ParseInt(num.String(), 10, 64)
	return err == nil && n == target
}

func jsonIntInRange(v any, lo, hi int64) bool {
	num, ok := v.(json.Number)
	if !ok {
		return false
	}
	n, err := strconv.ParseInt(num.String(), 10, 64)
	return err == nil && n >= lo && n <= hi
}

func jsonFloatInRange(v any, lo, hi float64) bool {
	num, ok := v.(json.Number)
	if !ok {
		return false
	}
	f, err := num.Float64()
	return err == nil && f >= lo && f <= hi
}

// HasPlannerOrMakerAuthority reports whether capabilities reflect a confirmed
// account with an active programmer scope or an active supervisor designation.
func HasPlannerOrMakerAuthority(caps *Capabilities) bool {
	if caps == nil || !caps.EmailConfirmed {
		return false
	}
	for _, d := range caps.Designations {
		if d.ProgramID != "" {
			return true
		}
	}
	for _, r := range caps.Roles {
		if r.Role != "programmer" || len(r.Scopes) == 0 {
			continue
		}
		for _, s := range r.Scopes {
			if s.CentreID != "" || s.FamilyID != "" {
				return true
			}
		}
	}
	return false
}

// RequirePlannerOrMakerAuthority verifies via my_capabilities that the caller
// has email confirmation and an active programmer scope or supervisor designation.
func RequirePlannerOrMakerAuthority(ctx context.Context, c Caller) (*Capabilities, error) {
	caps, err := GetCapabilities(ctx, c)
	if err != nil {
		return nil, err
	}
	if !HasPlannerOrMakerAuthority(caps) {
		return nil, ErrNotAllowed
	}
	return caps, nil
}

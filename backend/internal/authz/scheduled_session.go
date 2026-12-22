package authz

import (
	"context"
	"strings"
	"unicode/utf8"
)

type scheduledSessionResult struct {
	SessionID string          `json:"session_id"`
	SlotIDs   []string        `json:"slot_ids"`
	Detail    sessionSnapshot `json:"detail"`
}

// The RPC returns the authorized snapshot from the creation transaction.
// A second read could observe a later edit and lose the original slot order.
func createScheduledSession(ctx context.Context, c Caller, account, centreID string, fields map[string]any, schedule InitialScheduleInput) (*SessionDetail, error) {
	centreName := strings.Join(strings.Fields(schedule.CentreName), " ")
	if centreName == "" || utf8.RuneCountInString(centreName) > 200 || schedule.NewSlots < 1 {
		return nil, ErrInvalid
	}
	entries, err := classEntriesWithSlots(schedule.Classes, schedule.NewSlots, true)
	if err != nil || len(entries) == 0 || len(entries) != len(schedule.Classes) {
		return nil, ErrInvalid
	}

	var result scheduledSessionResult
	if err := c.RPC(ctx, "create_scheduled_session", map[string]any{
		"p_fields":      fields,
		"p_classes":     entries,
		"p_new_slots":   schedule.NewSlots,
		"p_centre_name": centreName,
	}, &result); err != nil {
		return nil, Map(err)
	}
	if err := result.Detail.check(account); err != nil {
		return nil, err
	}
	if !validID(result.SessionID) {
		return nil, ErrUpstream
	}
	detail, err := result.Detail.detail(result.SessionID)
	if err != nil {
		return nil, err
	}
	if detail.Access.Mode != "responsible" || detail.Session.ArchivedAt != nil || detail.Session.CentreName == "" {
		return nil, ErrNotAllowed
	}
	if detail.Session.ProgramID != swimmingProgram || !validID(detail.Session.CentreID) ||
		(centreID != "" && detail.Session.CentreID != centreID) || detail.Session.Revision < 1 ||
		len(result.SlotIDs) != schedule.NewSlots || len(detail.Classes) != len(entries) ||
		!validInitialSchedule(detail, result.SlotIDs) {
		return nil, ErrUpstream
	}
	detail.InitialSlots = result.SlotIDs
	return detail, nil
}

func validInitialSchedule(detail *SessionDetail, slotIDs []string) bool {
	if len(detail.Instructors) != len(slotIDs) {
		return false
	}
	for _, pool := range detail.Pools {
		if pool.CentreID != detail.Session.CentreID {
			return false
		}
	}
	// New sessions have only blank slots. Both arrays are in position order,
	// while classes in the snapshot are sorted by code.
	slots := make(map[string]bool, len(slotIDs))
	for i, id := range slotIDs {
		slot := detail.Instructors[i]
		if !validID(id) || slots[id] || slot.ID != id || !slot.Active || slot.AccountID != nil || slot.DisplayName != "" {
			return false
		}
		slots[id] = true
	}
	classes := make(map[string]bool, len(detail.Classes))
	for _, row := range detail.Classes {
		if row.SessionID != detail.Session.ID || !row.Active || row.PoolID != nil || !slots[row.SessionInstructorID] ||
			!validID(row.ID) || classes[row.ID] {
			return false
		}
		classes[row.ID] = true
	}
	return true
}

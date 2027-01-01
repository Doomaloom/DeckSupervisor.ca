package authz

import "context"

type PrivateLessonChange struct {
	BookingID   string  `json:"bookingId"`
	EnrolmentID string  `json:"enrolmentId"`
	Add         *bool   `json:"add"`
	Level       *string `json:"level"`
}

type PrivateLessonReceipt struct {
	Revision int     `json:"revision"`
	Level    *string `json:"level"`
}

// ChangePrivateLessonMember applies a delta against the current booked roster.
// Only opaque identifiers and the teaching level belong in this request.
func ChangePrivateLessonMember(ctx context.Context, caller Caller, class string, revision int, change PrivateLessonChange) (*PrivateLessonReceipt, error) {
	if revision < 1 || !validID(class) || !validID(change.BookingID) || !validID(change.EnrolmentID) ||
		change.BookingID == change.EnrolmentID || change.Add == nil || *change.Add != (change.Level != nil) ||
		(change.Level != nil && !validLevelText(*change.Level)) {
		return nil, ErrInvalid
	}
	var receipt PrivateLessonReceipt
	if err := caller.RPC(ctx, "change_private_lesson_member", map[string]any{
		"p_class": class, "p_expected_revision": revision, "p_booking": change.BookingID,
		"p_member": change.EnrolmentID, "p_add": *change.Add, "p_level": change.Level,
	}, &receipt); err != nil {
		return nil, Map(err)
	}
	if (receipt.Revision != revision && receipt.Revision != revision+1) ||
		*change.Add != (receipt.Level != nil) || (receipt.Level != nil && !validLevelText(*receipt.Level)) {
		return nil, ErrUpstream
	}
	return &receipt, nil
}

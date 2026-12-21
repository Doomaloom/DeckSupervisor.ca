package authz

import (
	"context"
	"net/url"
	"strings"

	"cob-aquatics/internal/config"
)

type RosterKeys struct {
	ClassID   string   `json:"class_id"`
	MatchKeys []string `json:"match_keys"`
}

type ResolvedRoster struct {
	ClassID      string    `json:"class_id"`
	Revision     *int      `json:"revision"`
	EnrolmentIDs []*string `json:"enrolment_ids"`
}

// RosterCommitInput uses zero-based positions in the original match keys.
// Only the server's resolution can supply the IDs and class revisions to save.
type RosterCommitInput struct {
	BookedIndices [][]*int               `json:"booked_indices"`
	Baselines     []RosterHashClassInput `json:"baselines"`
	EmptyHash     string                 `json:"empty_hash"`
	RepairLessons *bool                  `json:"repair_lessons"`
}

type CommittedRosterBatch struct {
	Setup     *SetupSnapshot    `json:"setup,omitempty"`
	Classes   []ResolvedRoster  `json:"classes"`
	Revisions map[string]string `json:"revisions"`
}

func (in RosterCommitInput) validate(session string, classes []RosterKeys) error {
	if in.RepairLessons == nil || len(in.BookedIndices) != len(classes) || len(in.Baselines) != len(classes) ||
		!sha256HexRe.MatchString(in.EmptyHash) {
		return ErrInvalid
	}
	if _, err := printBaselineArgs(session, SyncRosterHashesInput{Classes: in.Baselines, EmptyHash: &in.EmptyHash}); err != nil {
		return err
	}
	for i, cl := range classes {
		booked := in.BookedIndices[i]
		if in.Baselines[i].ClassID != cl.ClassID || booked == nil || len(booked) > len(cl.MatchKeys) {
			return ErrInvalid
		}
		last := -1
		for _, pos := range booked {
			if pos == nil || *pos <= last || *pos >= len(cl.MatchKeys) {
				return ErrInvalid
			}
			last = *pos
		}
		if d := in.Baselines[i].ClassDetails.Val; d != nil {
			if (d.Registered.Val != nil && *d.Registered.Val != len(booked)) ||
				(d.Waitlist.Val != nil && *d.Waitlist.Val != len(cl.MatchKeys)-len(booked)) {
				return ErrInvalid
			}
		}
	}
	return nil
}

// Mirror the CSV fields checked by sync_print_baselines. Postgres returns time
// with seconds and compares its HH:MM portion to the validated print value.
func matchesPrintDetails(row SessionClass, d *ClassDetailsInput) bool {
	return d == nil || ((d.Code.Val == nil || *d.Code.Val == row.Code) &&
		(d.Level.Val == nil || *d.Level.Val == row.Level) &&
		(d.StartTime.Val == nil || strings.HasPrefix(row.StartTime, *d.StartTime.Val)) &&
		(d.EndTime.Val == nil || strings.HasPrefix(row.EndTime, *d.EndTime.Val)))
}

// CommitRosterBatch runs the same revision-checked operations as the separate
// endpoints. Repair and registration may already have committed if a later
// operation fails. Roster replacement and print baselines stay atomic together.
func CommitRosterBatch(ctx context.Context, caller Caller, serviceFn func() (Caller, error),
	actor, session string, classes []RosterKeys, expectedRevision *int, commit RosterCommitInput, cfg config.Config) (*CommittedRosterBatch, error) {
	resolved, err := resolveRosterBatch(ctx, caller, serviceFn, actor, session, classes, false, expectedRevision, cfg, &commit)
	if err != nil {
		return nil, err
	}
	rosters := make([]RosterReplacement, len(resolved))
	for i, cl := range resolved {
		booked := commit.BookedIndices[i]
		ids := make([]string, len(booked))
		seen := make(map[string]bool, len(booked))
		for j, pos := range booked {
			id := cl.EnrolmentIDs[*pos]
			if id == nil || seen[*id] {
				return nil, ErrConflict
			}
			ids[j] = *id
			seen[*id] = true
		}
		rosters[i] = RosterReplacement{ClassID: cl.ClassID, ExpectedRevision: cl.Revision, EnrolmentIDs: ids}
	}
	revisions, err := SaveRosterBatch(ctx, caller, session, SaveRosterBatchInput{
		ExpectedRevision: *expectedRevision, Rosters: rosters, Baselines: commit.Baselines, EmptyHash: commit.EmptyHash,
	})
	if err != nil {
		return nil, err
	}
	return &CommittedRosterBatch{Classes: resolved, Revisions: revisions}, nil
}

// ResolveRosterBatch checks the caller's visible classes before using the
// service-only alias RPC. The RPC rechecks current authority for each class.
func ResolveRosterBatch(ctx context.Context, caller Caller, serviceFn func() (Caller, error),
	actor, session string, classes []RosterKeys, matchOnly bool, expectedRevision *int, cfg config.Config) ([]ResolvedRoster, error) {
	return resolveRosterBatch(ctx, caller, serviceFn, actor, session, classes, matchOnly, expectedRevision, cfg, nil)
}

func resolveRosterBatch(ctx context.Context, caller Caller, serviceFn func() (Caller, error),
	actor, session string, classes []RosterKeys, matchOnly bool, expectedRevision *int, cfg config.Config, commit *RosterCommitInput) ([]ResolvedRoster, error) {
	if !validID(actor) || !validID(session) || len(classes) == 0 || len(classes) > maxPrintBatch ||
		(!matchOnly && expectedRevision == nil) || (expectedRevision != nil && *expectedRevision < 1) || (matchOnly && commit != nil) {
		return nil, ErrInvalid
	}
	if commit != nil {
		if err := commit.validate(session, classes); err != nil {
			return nil, err
		}
	}
	seen := make(map[string]int, len(classes))
	positions := make([][]int, len(classes))
	for i, cl := range classes {
		if _, duplicate := seen[cl.ClassID]; !validID(cl.ClassID) || duplicate || cl.MatchKeys == nil || len(cl.MatchKeys) > 500 {
			return nil, ErrInvalid
		}
		seen[cl.ClassID] = i
		counts := make(map[string]int, len(cl.MatchKeys))
		for _, k := range cl.MatchKeys {
			if !sha256HexRe.MatchString(k) {
				return nil, ErrInvalid
			}
			counts[k]++
		}
		// Withhold duplicates across all 200-key RPC chunks. Preserve the
		// original null positions, and reject ambiguous bookings before repair.
		for j, k := range cl.MatchKeys {
			if counts[k] == 1 {
				positions[i] = append(positions[i], j)
			}
		}
		if commit != nil {
			if len(positions[i]) > 300 { // register_enrolments caps each class.
				return nil, ErrInvalid
			}
			for _, pos := range commit.BookedIndices[i] {
				if counts[cl.MatchKeys[*pos]] != 1 {
					return nil, ErrInvalid
				}
			}
		}
	}
	fields := "id"
	if commit != nil {
		fields = "id,code,level,start_time,end_time"
	}
	rows, err := allRows[SessionClass](ctx, caller, "classes", url.Values{
		"session_id": {"eq." + session}, "active": {"eq.true"}, "select": {fields}, "order": {"id"},
	})
	if err != nil {
		return nil, err
	}
	mismatched := false
	for _, row := range rows {
		if i, requested := seen[row.ID]; commit != nil && requested && !matchesPrintDetails(row, commit.Baselines[i].ClassDetails.Val) {
			mismatched = true
		}
		delete(seen, row.ID)
	}
	if len(seen) != 0 {
		return nil, ErrNotAllowed
	}
	if commit != nil && (mismatched || len(rows) != len(classes)) {
		return nil, ErrInvalid
	}

	secret, err := DeriveEnrolmentAliasKey(cfg)
	if err != nil {
		return nil, err
	}
	aliases := make([]RosterKeys, len(classes))
	for i, cl := range classes {
		aliases[i] = RosterKeys{ClassID: cl.ClassID, MatchKeys: make([]string, len(positions[i]))}
		for j, pos := range positions[i] {
			aliases[i].MatchKeys[j] = ComputeEnrolmentAlias(secret, session, cl.ClassID, cl.MatchKeys[pos])
		}
	}
	svc, err := serviceFn()
	if err != nil || svc == nil {
		return nil, ErrUnavailable
	}
	if commit != nil && *commit.RepairLessons {
		if err := CSVLessons(ctx, caller, session, *expectedRevision); err != nil {
			return nil, err
		}
	}
	var result []ResolvedRoster
	if err := svc.RPC(ctx, "resolve_roster_batch", map[string]any{
		"p_actor": actor, "p_session": session, "p_classes": aliases, "p_match_only": matchOnly,
		"p_expected_revision": expectedRevision,
	}, &result); err != nil {
		return nil, Map(err)
	}
	if len(result) != len(classes) {
		return nil, ErrUpstream
	}
	for i, r := range result {
		if r.ClassID != classes[i].ClassID || r.EnrolmentIDs == nil || len(r.EnrolmentIDs) != len(positions[i]) ||
			(!matchOnly && (r.Revision == nil || *r.Revision < 0)) || (matchOnly && r.Revision != nil) {
			return nil, ErrUpstream
		}
		ids := make([]*string, len(classes[i].MatchKeys))
		for j, id := range r.EnrolmentIDs {
			if id != nil && !validID(*id) {
				return nil, ErrUpstream
			}
			ids[positions[i][j]] = id
		}
		result[i].EnrolmentIDs = ids
	}
	return result, nil
}

type RosterReplacement struct {
	ClassID          string   `json:"class_id"`
	ExpectedRevision *int     `json:"expected_revision"`
	EnrolmentIDs     []string `json:"enrolment_ids"`
}

type SaveRosterBatchInput struct {
	ExpectedRevision int                    `json:"expected_revision"`
	Rosters          []RosterReplacement    `json:"rosters"`
	Baselines        []RosterHashClassInput `json:"baselines"`
	EmptyHash        string                 `json:"empty_hash"`
}

func SaveRosterBatch(ctx context.Context, caller Caller, session string, in SaveRosterBatchInput) (map[string]string, error) {
	if in.ExpectedRevision < 1 || len(in.Rosters) == 0 || len(in.Rosters) != len(in.Baselines) || !sha256HexRe.MatchString(in.EmptyHash) {
		return nil, ErrInvalid
	}
	args, err := printBaselineArgs(session, SyncRosterHashesInput{Classes: in.Baselines, EmptyHash: &in.EmptyHash})
	if err != nil {
		return nil, err
	}
	for i, r := range in.Rosters {
		if r.ClassID != in.Baselines[i].ClassID || r.ExpectedRevision == nil || *r.ExpectedRevision < 0 || r.EnrolmentIDs == nil || len(r.EnrolmentIDs) > 500 {
			return nil, ErrInvalid
		}
		seen := map[string]bool{}
		for _, id := range r.EnrolmentIDs {
			if !validID(id) || seen[id] {
				return nil, ErrInvalid
			}
			seen[id] = true
		}
	}
	var out struct {
		Revisions map[string]string `json:"revisions"`
	}
	if err := caller.RPC(ctx, "save_roster_batch", map[string]any{
		"p_session": session, "p_expected_revision": in.ExpectedRevision, "p_rosters": in.Rosters,
		"p_baselines": args["p_classes"], "p_empty_hash": in.EmptyHash,
	}, &out); err != nil {
		return nil, Map(err)
	}
	if out.Revisions == nil {
		return nil, ErrUpstream
	}
	return out.Revisions, nil
}

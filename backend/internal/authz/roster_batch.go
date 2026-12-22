package authz

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"

	"cob-aquatics/internal/config"
)

const (
	maxRosterEntries      = 500
	maxClassRegistrations = 300 // register_enrolments caps distinct identities per class.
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
	IncludeSetup  bool                   `json:"-"` // Set by the handler for ?include=setup.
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
		// A strict increase checks order and uniqueness in one pass. The
		// first position can be zero, and gaps represent waitlisted rows.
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
	rosters, err := bookedRosters(resolved, commit.BookedIndices)
	if err != nil {
		return nil, err
	}
	saved, err := saveRosterBatch(ctx, caller, session, SaveRosterBatchInput{
		ExpectedRevision: *expectedRevision,
		Rosters:          rosters,
		Baselines:        commit.Baselines,
		EmptyHash:        commit.EmptyHash,
	}, commit.IncludeSetup)
	if err != nil {
		return nil, err
	}
	result := &CommittedRosterBatch{Classes: resolved, Revisions: saved.Revisions}
	if commit.IncludeSetup {
		result.Setup = saved.setupFor(actor, session, *expectedRevision)
	}
	return result, nil
}

// The validated positions refer to the full CSV, including the waitlist.
// Only confirmed swimmers can appear on a results roster.
func bookedRosters(classes []ResolvedRoster, bookedIndices [][]*int) ([]RosterReplacement, error) {
	rosters := make([]RosterReplacement, len(classes))
	for classIndex, class := range classes {
		booked := bookedIndices[classIndex]
		ids := make([]string, len(booked))
		seen := make(map[string]bool, len(booked))
		for index, position := range booked {
			id := class.EnrolmentIDs[*position]
			if id == nil || seen[*id] {
				return nil, ErrConflict
			}
			ids[index] = *id
			seen[*id] = true
		}
		rosters[classIndex] = RosterReplacement{
			ClassID:          class.ClassID,
			ExpectedRevision: class.Revision,
			EnrolmentIDs:     ids,
		}
	}
	return rosters, nil
}

// ResolveRosterBatch checks the caller's visible classes before using the
// service-only alias RPC. The RPC rechecks current authority for each class.
func ResolveRosterBatch(ctx context.Context, caller Caller, serviceFn func() (Caller, error),
	actor, session string, classes []RosterKeys, matchOnly bool, expectedRevision *int, cfg config.Config) ([]ResolvedRoster, error) {
	return resolveRosterBatch(ctx, caller, serviceFn, actor, session, classes, matchOnly, expectedRevision, cfg, nil)
}

func resolveRosterBatch(ctx context.Context, caller Caller, serviceFn func() (Caller, error),
	actor, session string, classes []RosterKeys, matchOnly bool, expectedRevision *int, cfg config.Config, commit *RosterCommitInput) ([]ResolvedRoster, error) {
	if !validID(actor) || !validID(session) || len(classes) == 0 || len(classes) > maxPrintBatch {
		return nil, ErrInvalid
	}
	if expectedRevision != nil && *expectedRevision < 1 {
		return nil, ErrInvalid
	}
	// Registration requires a revision. A match-only request cannot carry writes.
	if (!matchOnly && expectedRevision == nil) || (matchOnly && commit != nil) {
		return nil, ErrInvalid
	}
	if commit != nil {
		if err := commit.validate(session, classes); err != nil {
			return nil, err
		}
	}
	positions, err := checkedRosterPositions(ctx, caller, session, classes, commit)
	if err != nil {
		return nil, err
	}

	secret, err := DeriveEnrolmentAliasKey(cfg)
	if err != nil {
		return nil, err
	}
	aliases := make([]RosterKeys, len(classes))
	for i, cl := range classes {
		// The service receives session- and class-specific aliases. Keep
		// the positions here to put IDs back beside the original CSV rows.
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
		"p_actor":             actor,
		"p_session":           session,
		"p_classes":           aliases,
		"p_match_only":        matchOnly,
		"p_expected_revision": expectedRevision,
	}, &result); err != nil {
		return nil, Map(err)
	}
	return restoreRosterPositions(classes, positions, result, matchOnly)
}

// Validate the entire batch before lesson repair or identity registration can
// write anything. A read can cover a subset of classes. A commit replaces all.
func checkedRosterPositions(ctx context.Context, caller Caller, session string, classes []RosterKeys, commit *RosterCommitInput) ([][]int, error) {
	requested := make(map[string]int, len(classes))
	positions := make([][]int, len(classes))
	for i, class := range classes {
		if _, duplicate := requested[class.ClassID]; duplicate || !validID(class.ClassID) {
			return nil, ErrInvalid
		}
		requested[class.ClassID] = i
		var booked []*int
		if commit != nil {
			booked = commit.BookedIndices[i]
		}
		unique, err := uniqueRosterPositions(class.MatchKeys, booked)
		if err != nil {
			return nil, err
		}
		positions[i] = unique
	}

	fields := "id"
	if commit != nil {
		fields = "id,code,level,start_time,end_time"
	}
	visible, err := allRows[SessionClass](ctx, caller, "classes", url.Values{
		"session_id": {"eq." + session},
		"active":     {"eq.true"},
		"select":     {fields},
		"order":      {"id"},
	})
	if err != nil {
		return nil, err
	}
	mismatched := false
	for _, row := range visible {
		index, found := requested[row.ID]
		if !found {
			continue
		}
		if commit != nil && !matchesPrintDetails(row, commit.Baselines[index].ClassDetails.Val) {
			mismatched = true
		}
		delete(requested, row.ID)
	}
	// An inaccessible class takes precedence over stale print details.
	if len(requested) != 0 {
		return nil, ErrNotAllowed
	}
	if commit != nil && (mismatched || len(visible) != len(classes)) {
		return nil, ErrInvalid
	}
	return positions, nil
}

// Count the entire class before the database splits it into 200-key chunks.
// For [A, B, A, C] only positions [1, 3] are safe to resolve.
func uniqueRosterPositions(keys []string, booked []*int) ([]int, error) {
	if keys == nil || len(keys) > maxRosterEntries {
		return nil, ErrInvalid
	}
	counts := make(map[string]int, len(keys))
	for _, key := range keys {
		if !sha256HexRe.MatchString(key) {
			return nil, ErrInvalid
		}
		counts[key]++
	}
	var positions []int
	for index, key := range keys {
		if counts[key] == 1 {
			positions = append(positions, index)
		}
	}

	// A read has no bookings. An empty but present list commits an empty
	// results roster, so the registration limit still applies to that class.
	if booked != nil {
		if len(positions) > maxClassRegistrations {
			return nil, ErrInvalid
		}
		for _, pos := range booked {
			if counts[keys[*pos]] != 1 {
				return nil, ErrInvalid
			}
		}
	}
	return positions, nil
}

func restoreRosterPositions(classes []RosterKeys, positions [][]int, result []ResolvedRoster, matchOnly bool) ([]ResolvedRoster, error) {
	if len(result) != len(classes) {
		return nil, ErrUpstream
	}
	for i, row := range result {
		if row.ClassID != classes[i].ClassID || row.EnrolmentIDs == nil || len(row.EnrolmentIDs) != len(positions[i]) {
			return nil, ErrUpstream
		}
		if matchOnly {
			if row.Revision != nil {
				return nil, ErrUpstream
			}
		} else if row.Revision == nil || *row.Revision < 0 {
			return nil, ErrUpstream
		}

		// Preserve nulls for duplicate and unmatched keys. Compacting this
		// array would attach later swimmers' results to the wrong CSV rows.
		ids := make([]*string, len(classes[i].MatchKeys))
		for j, id := range row.EnrolmentIDs {
			if id != nil && !validID(*id) {
				return nil, ErrUpstream
			}
			originalIndex := positions[i][j]
			ids[originalIndex] = id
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

type rosterSaveResult struct {
	Revisions map[string]string `json:"revisions"`
	Setup     json.RawMessage   `json:"setup"`
}

// Decode the optional page separately. If it is incomplete or belongs to a
// different revision, navigation can fetch it again without repeating the save.
func (saved *rosterSaveResult) setupFor(account, session string, revision int) *SetupSnapshot {
	var data setupSnapshotData
	if len(saved.Setup) == 0 || json.Unmarshal(saved.Setup, &data) != nil {
		return nil
	}
	page, err := data.snapshot(account, session)
	if err != nil || page.Progress == nil || !validDayOneStatus(page.Progress.DayOneStatus) ||
		page.Detail.Access.Mode != "responsible" || page.Detail.Session.Revision != revision ||
		page.Detail.Classes == nil || page.Detail.Instructors == nil || page.Detail.Pools == nil {
		return nil
	}
	return page
}

func SaveRosterBatch(ctx context.Context, caller Caller, session string, in SaveRosterBatchInput) (map[string]string, error) {
	saved, err := saveRosterBatch(ctx, caller, session, in, false)
	if err != nil {
		return nil, err
	}
	return saved.Revisions, nil
}

func saveRosterBatch(ctx context.Context, caller Caller, session string, in SaveRosterBatchInput, includeSetup bool) (*rosterSaveResult, error) {
	if in.ExpectedRevision < 1 || len(in.Rosters) == 0 || len(in.Rosters) != len(in.Baselines) || !sha256HexRe.MatchString(in.EmptyHash) {
		return nil, ErrInvalid
	}
	args, err := printBaselineArgs(session, SyncRosterHashesInput{Classes: in.Baselines, EmptyHash: &in.EmptyHash})
	if err != nil {
		return nil, err
	}
	for i, r := range in.Rosters {
		if r.ClassID != in.Baselines[i].ClassID || r.ExpectedRevision == nil || *r.ExpectedRevision < 0 || r.EnrolmentIDs == nil || len(r.EnrolmentIDs) > maxRosterEntries {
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
	rpc := "save_roster_batch"
	if includeSetup {
		rpc = "save_roster_with_setup"
	}
	var out rosterSaveResult
	if err := caller.RPC(ctx, rpc, map[string]any{
		"p_session": session, "p_expected_revision": in.ExpectedRevision, "p_rosters": in.Rosters,
		"p_baselines": args["p_classes"], "p_empty_hash": in.EmptyHash,
	}, &out); err != nil {
		return nil, Map(err)
	}
	if out.Revisions == nil {
		return nil, ErrUpstream
	}
	return &out, nil
}

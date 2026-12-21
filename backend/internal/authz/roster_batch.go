package authz

import (
	"context"
	"net/url"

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

// ResolveRosterBatch checks the caller's visible classes before using the
// service-only alias RPC. The RPC rechecks current authority for each class.
func ResolveRosterBatch(ctx context.Context, caller Caller, serviceFn func() (Caller, error),
	actor, session string, classes []RosterKeys, matchOnly bool, expectedRevision *int, cfg config.Config) ([]ResolvedRoster, error) {
	if !validID(actor) || !validID(session) || len(classes) == 0 || len(classes) > maxPrintBatch ||
		(!matchOnly && expectedRevision == nil) || (expectedRevision != nil && *expectedRevision < 1) {
		return nil, ErrInvalid
	}
	seen := map[string]bool{}
	for _, cl := range classes {
		if !validID(cl.ClassID) || seen[cl.ClassID] || cl.MatchKeys == nil || len(cl.MatchKeys) > 500 {
			return nil, ErrInvalid
		}
		seen[cl.ClassID] = true
		for _, k := range cl.MatchKeys {
			if !sha256HexRe.MatchString(k) {
				return nil, ErrInvalid
			}
		}
	}
	rows, err := allRows[struct {
		ID string `json:"id"`
	}](ctx, caller, "classes", url.Values{
		"session_id": {"eq." + session}, "active": {"eq.true"}, "select": {"id"}, "order": {"id"},
	})
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		delete(seen, row.ID)
	}
	if len(seen) != 0 {
		return nil, ErrNotAllowed
	}

	secret, err := DeriveEnrolmentAliasKey(cfg)
	if err != nil {
		return nil, err
	}
	aliases := make([]RosterKeys, len(classes))
	positions := make([][]int, len(classes))
	for i, cl := range classes {
		// Withhold all occurrences of a duplicate, including across 200-key
		// RPC chunks. Preserve their null positions in the browser response.
		counts := make(map[string]int, len(cl.MatchKeys))
		for _, k := range cl.MatchKeys {
			counts[k]++
		}
		aliases[i] = RosterKeys{ClassID: cl.ClassID, MatchKeys: make([]string, 0, len(cl.MatchKeys))}
		for j, k := range cl.MatchKeys {
			if counts[k] != 1 {
				continue
			}
			aliases[i].MatchKeys = append(aliases[i].MatchKeys, ComputeEnrolmentAlias(secret, session, cl.ClassID, k))
			positions[i] = append(positions[i], j)
		}
	}
	svc, err := serviceFn()
	if err != nil || svc == nil {
		return nil, ErrUnavailable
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

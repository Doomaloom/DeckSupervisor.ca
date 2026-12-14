package contract

import (
	"fmt"
	"regexp"
	"time"
)

// Helpers specific to the planner family.
//
// Planner share state lives in process memory and codes and participant ids
// are generated with crypto/rand. Scenarios never predict them and never touch
// the random source: create and join steps capture the values from the
// response (see BodyCapture) and later requests and goldens name them as
// {{VAR:CODE}}, {{VAR:HOST}}, {{VAR:P2}}, {{VAR:P3}}. Real randomness keeps rooms
// of different scenarios and -count=N runs apart. One scenario checks the
// shapes of generated values with Gen rules (planner_create_real_random_shape).

// Generated timestamps. The service stamps joinedAt, lastSeenAt and expiresAt
// with the wall clock; the contract is their shape and rough window, not the
// value. Earlier steps ran before the compared request, so the lower bound is
// slackened by a minute.
var (
	plTimePattern = `\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z`
	plExpiresGen  = Gen{Name: "expires_at", Find: regexp.MustCompile(`"expiresAt":"([^"]+)"`)}
	plJoinedGen   = Gen{Name: "joined_at", Find: regexp.MustCompile(`"joinedAt":"([^"]+)"`)}
	plSeenGen     = Gen{Name: "last_seen_at", Find: regexp.MustCompile(`"lastSeenAt":"([^"]+)"`)}
	plHostGen     = Gen{Name: "base_host", Find: regexp.MustCompile(`"shareUrl":"https?://([^/"]+)/session-planning`)}
)

func plWithin(lo, hi time.Duration) func(value string, w Window) error {
	return func(value string, w Window) error {
		at, err := time.Parse(time.RFC3339Nano, value)
		if err != nil {
			return err
		}
		if at.Before(w.Start.Add(lo)) || at.After(w.End.Add(hi)) {
			return fmt.Errorf("%s outside [%s, %s]", value, w.Start.Add(lo).UTC(), w.End.Add(hi).UTC())
		}
		return nil
	}
}

func plTimeRules() map[string]GenRule {
	return map[string]GenRule{
		"expires_at":   {Pattern: plTimePattern, Check: plWithin(24*time.Hour-time.Minute, 24*time.Hour+time.Second)},
		"joined_at":    {Pattern: plTimePattern, Check: plWithin(-time.Minute, time.Second)},
		"last_seen_at": {Pattern: plTimePattern, Check: plWithin(-time.Minute, time.Second)},
		"base_host":    {Pattern: `127\.0\.0\.1:\d{2,5}`},
	}
}

func plTimeGens() []Gen { return []Gen{plExpiresGen, plJoinedGen, plSeenGen} }

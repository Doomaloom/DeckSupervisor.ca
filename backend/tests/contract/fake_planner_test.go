package contract

import (
	"crypto/rand"
	"fmt"
	"math/big"
	mrand "math/rand"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Helpers specific to the planner family.
//
// Planner share state lives in process memory (a package-level service in the
// handlers) and codes and participant ids are generated with crypto/rand. A
// scenario therefore cannot know them in advance, and the shared runner can
// only capture cookies from earlier steps. To still build multi-step flows
// (create, join, mutate, read, close) the scenario's Upstream hook, which the
// runner calls before it copies Scenario.Vars, does two things:
//
//  1. it replaces crypto/rand.Reader with a scripted byte stream for the
//     duration of the scenario (restored by t.Cleanup), and
//  2. it computes, from the same script, the code and participant ids the
//     backend will generate, and stores them in the scenario's Vars as CODE,
//     HOST, P2 and P3.
//
// The goldens only ever hold {{VAR:CODE}}-style placeholders. Each scenario run
// uses a stream no other run uses, so rooms left in the process-global service
// by earlier scenarios or by -count=N runs never collide. One scenario uses the
// real random source and checks shapes instead (planner_create_real_random_shape).

// shareAlphabet is the alphabet the production code and participant ids use.
const shareAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

var plStreamCounter atomic.Int64

type scriptedReader struct {
	mu  sync.Mutex
	src *mrand.Rand
}

func newScriptedReader(seed int64) *scriptedReader {
	return &scriptedReader{src: mrand.New(mrand.NewSource(seed))}
}

func (s *scriptedReader) Read(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range p {
		p[i] = byte(s.src.Intn(256))
	}
	return len(p), nil
}

// expectedChars returns the next n alphabet characters the production
// randomCode would draw from this stream (one byte per character, low five bits).
func (s *scriptedReader) expectedChars(n int) string {
	var b strings.Builder
	for i := 0; i < n; i++ {
		b.WriteByte(shareAlphabet[s.src.Intn(256)&31])
	}
	return b.String()
}

// plScript is the Upstream hook for a planner scenario: see the file comment.
// vars must be the same map the Scenario carries in Vars.
func plScript(vars map[string]string, upstream func(*Fake)) func(*Fake) {
	return func(f *Fake) {
		seed := 7000 + plStreamCounter.Add(1)
		reader := newScriptedReader(seed)
		model := newScriptedReader(seed)
		vars["CODE"] = model.expectedChars(6)
		vars["CODE_LC"] = strings.ToLower(vars["CODE"])
		vars["HOST"] = model.expectedChars(16)
		vars["P2"] = model.expectedChars(16)
		vars["P3"] = model.expectedChars(16)
		original := rand.Reader
		rand.Reader = reader
		if t, ok := f.t.(*testing.T); ok {
			t.Cleanup(func() { rand.Reader = original })
		}
		if upstream != nil {
			upstream(f)
		}
	}
}

// plCharsSanity proves the byte to character mapping assumption of
// expectedChars against the real rand.Int call the production code makes.
func plCharsSanity() error {
	reader := newScriptedReader(1)
	model := newScriptedReader(1)
	var b strings.Builder
	for i := 0; i < 64; i++ {
		v, err := rand.Int(reader, big.NewInt(int64(len(shareAlphabet))))
		if err != nil {
			return err
		}
		b.WriteByte(shareAlphabet[v.Int64()])
	}
	if got, want := b.String(), model.expectedChars(64); got != want {
		return fmt.Errorf("rand.Int stream mapping differs: %s vs %s", got, want)
	}
	return nil
}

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

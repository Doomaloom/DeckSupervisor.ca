// Package tabletrendezvous holds short-lived encrypted tablet deliveries.
// A code is only a rendezvous hint, never proof of the tablet's identity.
package tabletrendezvous

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"math/big"
	"sync"
	"time"
)

var ErrUnavailable = errors.New("rendezvous unavailable")
var ErrLimited = errors.New("too many attempts")

const lifetime = 30 * time.Second
const maxEntries = 50
const maxPayload = 2 << 20

type entry struct {
	nonce, ciphertext []byte
	expires           time.Time
}

// Store is process-local; deployments must route the approval and redemption to
// the same instance. Its local limiter is not a distributed rate limit.
type Store struct {
	mu      sync.Mutex
	now     func() time.Time
	aead    cipher.AEAD
	entries map[string]entry
	hits    map[string][]time.Time
	global  []time.Time
}

func New(now func() time.Time) (*Store, error) {
	if now == nil {
		now = time.Now
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Store{now: now, aead: aead, entries: make(map[string]entry), hits: make(map[string][]time.Time)}, nil
}

// Issue stores an already-authorized delivery. Callers must perform recipient
// authentication, handoff authorization and live grant checks themselves.
func (s *Store) Issue(payload []byte) (string, time.Time, error) {
	if len(payload) == 0 || len(payload) > maxPayload {
		return "", time.Time{}, ErrUnavailable
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.purge(now)
	if len(s.entries) >= maxEntries {
		return "", time.Time{}, ErrUnavailable
	}
	nonce := make([]byte, s.aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", time.Time{}, err
	}
	for tries := 0; tries < 100; tries++ {
		n, err := rand.Int(rand.Reader, big.NewInt(1000000))
		if err != nil {
			return "", time.Time{}, err
		}
		code := fmt.Sprintf("%06d", n.Int64())
		if _, exists := s.entries[code]; exists {
			continue
		}
		expires := now.Add(lifetime)
		s.entries[code] = entry{nonce: nonce, ciphertext: s.aead.Seal(nil, nonce, payload, []byte(code)), expires: expires}
		return code, expires, nil
	}
	return "", time.Time{}, ErrUnavailable
}

// Take consumes a code before decrypting. Every attempt counts against a local
// per-client and global limit, including malformed codes and misses.
func (s *Store) Take(code, client string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.purge(now)
	if client == "" {
		client = "unknown"
	}
	if len(s.global) >= 30 {
		return nil, ErrLimited
	}
	s.global = append(s.global, now)
	if len(s.hits[client]) >= 5 {
		return nil, ErrLimited
	}
	s.hits[client] = append(s.hits[client], now)
	e, ok := s.entries[code]
	if !ok {
		return nil, ErrUnavailable
	}
	delete(s.entries, code)
	plain, err := s.aead.Open(nil, e.nonce, e.ciphertext, []byte(code))
	if err != nil {
		return nil, ErrUnavailable
	}
	return plain, nil
}
func (s *Store) purge(now time.Time) {
	for code, e := range s.entries {
		if !now.Before(e.expires) {
			delete(s.entries, code)
		}
	}
	trim := func(h []time.Time) []time.Time {
		i := 0
		for i < len(h) && !h[i].After(now.Add(-time.Minute)) {
			i++
		}
		return h[i:]
	}
	s.global = trim(s.global)
	for id, h := range s.hits {
		h = trim(h)
		if len(h) == 0 {
			delete(s.hits, id)
		} else {
			s.hits[id] = h
		}
	}
}

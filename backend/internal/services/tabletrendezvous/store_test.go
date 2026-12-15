package tabletrendezvous

import (
	"bytes"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestOneUseEncryptedAndExpiry(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s, err := New(func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	payload := []byte(`{"name":"synthetic"}`)
	code, expires, err := s.Issue(payload)
	if err != nil {
		t.Fatal(err)
	}
	if len(code) != 6 || !expires.Equal(now.Add(30*time.Second)) {
		t.Fatal("bad code or deadline")
	}
	if bytes.Contains(s.entries[code].ciphertext, payload) {
		t.Fatal("payload is not encrypted")
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	successes := 0
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			p, e := s.Take(code, "client")
			if e == nil {
				if !bytes.Equal(p, payload) {
					t.Error("wrong payload")
				}
				mu.Lock()
				successes++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if successes != 1 {
		t.Fatalf("got %d successful redemptions", successes)
	}
	code, _, err = s.Issue(payload)
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(30 * time.Second)
	if _, err = s.Take(code, "client"); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("expiry: %v", err)
	}
}
func TestAttemptsAndCapacityAreBounded(t *testing.T) {
	now := time.Now()
	s, err := New(func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < maxEntries; i++ {
		if _, _, err := s.Issue([]byte("x")); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := s.Issue([]byte("x")); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("capacity: %v", err)
	}
	for i := 0; i < 5; i++ {
		if _, err := s.Take("wrong", "same"); !errors.Is(err, ErrUnavailable) {
			t.Fatal(err)
		}
	}
	if _, err := s.Take("wrong", "same"); !errors.Is(err, ErrLimited) {
		t.Fatal("client limit not enforced")
	}
	now = now.Add(time.Minute)
	if _, err := s.Take("wrong", "same"); !errors.Is(err, ErrUnavailable) {
		t.Fatal("limit did not expire")
	}
}

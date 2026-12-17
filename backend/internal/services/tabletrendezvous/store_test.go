package tabletrendezvous

import (
	"bytes"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestApprovalRequiresLiveAttempt(t *testing.T) {
	now := time.Now()
	s, e := New(func() time.Time { return now })
	if e != nil {
		t.Fatal(e)
	}
	p := []byte("synthetic payload")
	code, secret, _, e := s.Issue(p)
	if e != nil {
		t.Fatal(e)
	}
	if bytes.Contains(s.entries[code].ciphertext, p) {
		t.Fatal("plaintext stored")
	}
	if _, _, err := s.Begin(code, "wrong-secret", "bystander"); !errors.Is(err, ErrUnavailable) {
		t.Fatal("code alone opened rendezvous")
	}
	if attempt, ok := s.Status(code, secret); !ok || attempt != "" {
		t.Fatal("wrong secret created pending attempt")
	}
	if e = s.Approve(code, "guess"); !errors.Is(e, ErrUnavailable) {
		t.Fatal("approved without request")
	}
	if _, ok := s.Status(code, "previous issuance"); ok {
		t.Fatal("stale issuance returned current status")
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	count := 0
	var id string
	var ch <-chan []byte
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			a, c, e := s.Begin(code, secret, "peer")
			if e == nil {
				mu.Lock()
				count++
				id = a
				ch = c
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if count != 1 {
		t.Fatalf("%d live requests", count)
	}
	if e = s.Approve(code, "wrong"); !errors.Is(e, ErrUnavailable) {
		t.Fatal("wrong attempt approved")
	}
	if e = s.Approve(code, id); e != nil {
		t.Fatal(e)
	}
	if !bytes.Equal(<-ch, p) {
		t.Fatal("wrong payload")
	}
	if e = s.Approve(code, id); !errors.Is(e, ErrUnavailable) {
		t.Fatal("repeated approval")
	}
	code, secret, _, e = s.Issue(p)
	if e != nil {
		t.Fatal(e)
	}
	id, ch, e = s.Begin(code, secret, "peer")
	if e != nil {
		t.Fatal(e)
	}
	now = now.Add(30 * time.Second)
	if e = s.Approve(code, id); !errors.Is(e, ErrUnavailable) {
		t.Fatal("expired")
	}
	if _, ok := <-ch; ok {
		t.Fatal("delivered expired")
	}
}
func TestLimits(t *testing.T) {
	now := time.Now()
	s, e := New(func() time.Time { return now })
	if e != nil {
		t.Fatal(e)
	}
	for i := 0; i < maxEntries; i++ {
		if _, _, _, e = s.Issue([]byte("x")); e != nil {
			t.Fatal(e)
		}
	}
	if _, _, _, e = s.Issue([]byte("x")); !errors.Is(e, ErrUnavailable) {
		t.Fatal("capacity")
	}
	for i := 0; i < 5; i++ {
		if _, _, e = s.Begin("bad", "wrong", "peer"); !errors.Is(e, ErrUnavailable) {
			t.Fatal(e)
		}
	}
	if _, _, e = s.Begin("bad", "wrong", "peer"); !errors.Is(e, ErrLimited) {
		t.Fatal("limit")
	}
	now = now.Add(time.Minute)
	if _, _, e = s.Begin("bad", "wrong", "peer"); !errors.Is(e, ErrUnavailable) {
		t.Fatal("limit expiry")
	}
}

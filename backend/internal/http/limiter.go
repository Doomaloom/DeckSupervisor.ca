package httpapi

import (
	"sync"
	"time"
)

// limiter is a per-account sliding-window limiter, in process memory: a
// restart or a second instance starts from zero (residual risk, documented).
// Every attempt is recorded, including the refused ones, so a client that keeps
// hammering keeps itself locked out.
type limiter struct {
	now             func() time.Time
	perMin, perHour int
	mu              sync.Mutex
	hits            map[string][]time.Time
}

func newLimiter(now func() time.Time, perMin, perHour int) *limiter {
	return &limiter{now: now, perMin: perMin, perHour: perHour, hits: map[string][]time.Time{}}
}

// allow records an attempt of account and reports whether it may proceed; when
// it may not, wait is the seconds until it could.
func (l *limiter) allow(account string) (ok bool, wait int) {
	t := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	h := l.hits[account]
	i := 0
	for i < len(h) && !h[i].After(t.Add(-time.Hour)) {
		i++
	}
	h = append(h[i:], t)
	var w time.Duration
	// Refusals count too. Include this attempt when calculating the first
	// instant at which another request would fit in both windows.
	if n := l.countSince(h, t.Add(-time.Minute)); n > l.perMin {
		idx := len(h) - l.perMin
		w = max(w, h[idx].Add(time.Minute).Sub(t))
	}
	if len(h) > l.perHour {
		w = max(w, h[len(h)-l.perHour].Add(time.Hour).Sub(t))
	}
	if len(h) > 4*l.perHour { // bounded memory under hammering
		h = h[len(h)-4*l.perHour:]
	}
	l.hits[account] = h
	if len(l.hits) > 10000 { // forget accounts with nothing in the last hour
		for k, v := range l.hits {
			if len(v) == 0 || !v[len(v)-1].After(t.Add(-time.Hour)) {
				delete(l.hits, k)
			}
		}
	}
	if w <= 0 {
		return true, 0
	}
	return false, int((w + time.Second - 1) / time.Second)
}

func (l *limiter) countSince(h []time.Time, since time.Time) int {
	n := 0
	for _, x := range h {
		if x.After(since) {
			n++
		}
	}
	return n
}

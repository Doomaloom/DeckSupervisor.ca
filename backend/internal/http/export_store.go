package httpapi

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"sync"
	"time"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/routeparams"
)

const (
	exportLifetime         = 5 * time.Minute
	exportHostLease        = time.Minute
	exportMaxRooms         = 64
	exportMaxInstructors   = 100 // same as the setup roster
	exportMaxRequestBytes  = 16 << 20
	exportMaxControlBytes  = 8 << 10
	exportMaxStoredBytes   = 64 << 20
	exportMaxClients       = 4096
	exportCreatesPerMinute = 10
	exportRedeemsPerIP     = 20
	exportRedeemsPerMinute = 200
)

type exportPackage struct {
	instructor string
	data       json.RawMessage
}

type exportCode struct {
	Instructor string `json:"instructor"`
	Code       string `json:"code"`
}
type exportWindow struct {
	ID        string       `json:"id"`
	HostToken string       `json:"hostToken"`
	Codes     []exportCode `json:"codes"`
	ExpiresAt time.Time    `json:"expiresAt"`
}
type exportRoom struct {
	exportWindow
	owner, session string
	packages       map[string]json.RawMessage
	leaseUntil     time.Time // zero while suspended for a possible reload
	pendingHost    string
	timer          *time.Timer
}
type exportStore struct {
	sync.Mutex
	rooms    map[string]*exportRoom
	resetAt  time.Time
	attempts map[string]int
	total    int
}

// All callers hold the store lock. Timers promptly discard roster names even
// without another request. The clock check also covers delayed callbacks.
func (s *exportStore) purge(now time.Time) {
	for id, room := range s.rooms {
		if !now.Before(room.ExpiresAt) || (!room.leaseUntil.IsZero() && !now.Before(room.leaseUntil)) {
			room.timer.Stop()
			delete(s.rooms, id)
		}
	}
	if !now.Before(s.resetAt) {
		s.resetAt = now.Add(time.Minute)
		s.attempts = make(map[string]int)
		s.total = 0
	}
}

func (s *exportStore) publish(now time.Time, owner, session string, packages []exportPackage) (exportWindow, *authz.Error) {
	s.Lock()
	defer s.Unlock()
	s.purge(now)
	if s.rooms == nil {
		s.rooms = make(map[string]*exportRoom)
	}
	key := "create:" + owner
	if len(s.rooms) >= exportMaxRooms || s.attempts[key] >= exportCreatesPerMinute || len(s.attempts) >= exportMaxClients {
		return exportWindow{}, authz.ErrRateLimited
	}
	s.attempts[key]++
	used := make(map[string]bool)
	size := 0
	for _, room := range s.rooms {
		for code, data := range room.packages {
			used[code] = true
			size += len(data)
		}
	}
	id := rand.Text()
	room := &exportRoom{
		exportWindow: exportWindow{ID: id, HostToken: rand.Text(), ExpiresAt: now.Add(exportLifetime)},
		owner:        owner, session: session, packages: make(map[string]json.RawMessage),
	}
	for _, item := range packages {
		size += len(item.data)
		if size > exportMaxStoredBytes {
			return exportWindow{}, authz.ErrRateLimited
		}
		for {
			n, err := rand.Int(rand.Reader, big.NewInt(1000000))
			if err != nil {
				return exportWindow{}, authz.ErrUnavailable
			}
			code := fmt.Sprintf("%06d", n.Int64())
			if used[code] {
				continue
			}
			used[code] = true
			room.Codes = append(room.Codes, exportCode{item.instructor, code})
			room.packages[code] = item.data
			break
		}
	}
	room.renew(now)
	s.rooms[id] = room
	room.timer = time.AfterFunc(exportLifetime, func() { s.Lock(); defer s.Unlock(); delete(s.rooms, id) })
	return room.exportWindow, nil
}

func (r *exportRoom) renew(now time.Time) {
	r.leaseUntil = now.Add(exportHostLease)
	if r.leaseUntil.After(r.ExpiresAt) {
		r.leaseUntil = r.ExpiresAt
	}
}

func (r *exportRoom) accepts(token string) bool {
	return token != "" && (token == r.HostToken || token == r.pendingHost)
}

// On reload, keep redemption suspended until the new page confirms it
// received the rotated token. A lost response leaves the old handle usable
// for closing the room. A late heartbeat from a hidden page cannot resume it.
func (s *exportStore) heartbeat(now time.Time, id, owner, session, token string, packages []exportPackage) (exportWindow, *authz.Error) {
	s.Lock()
	defer s.Unlock()
	s.purge(now)
	room := s.rooms[id]
	if room == nil || room.owner != owner || room.session != session || !room.accepts(token) {
		return exportWindow{}, authz.ErrNotFound
	}
	if packages == nil {
		if room.leaseUntil.IsZero() && token != room.pendingHost {
			return exportWindow{}, authz.ErrNotFound
		}
		room.HostToken, room.pendingHost = token, ""
		room.renew(now)
		return exportWindow{}, nil
	}
	if len(room.Codes) != len(packages) {
		return exportWindow{}, authz.ErrNotFound
	}
	for i, code := range room.Codes {
		if !bytes.Equal(room.packages[code.Code], packages[i].data) {
			return exportWindow{}, authz.ErrInvalid
		}
	}
	room.leaseUntil = time.Time{}
	room.pendingHost = rand.Text()
	result := room.exportWindow
	result.HostToken = room.pendingHost
	return result, nil
}

// Reject an oversized code or close request before implicitly sending
// 100 Continue. The bounded read still handles unknown-length streams.
func decodeExportControl(w http.ResponseWriter, r *http.Request, v any) bool {
	if r.ContentLength > exportMaxControlBytes {
		fail(w, authz.ErrInvalid)
		return false
	}
	return decodeLimit(w, r, v, false, exportMaxControlBytes)
}

func (s *server) redeemExport(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct {
		Code string `json:"code"`
	}
	if !decodeExportControl(w, r, &input) {
		return
	}
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	store := &s.shares
	store.Lock()
	store.purge(s.api.Now())
	if store.total >= exportRedeemsPerMinute || store.attempts[ip] >= exportRedeemsPerIP {
		store.Unlock()
		fail(w, authz.ErrRateLimited)
		return
	}
	store.total++
	store.attempts[ip]++
	var data json.RawMessage
	for _, room := range store.rooms {
		if !room.leaseUntil.IsZero() && room.packages[input.Code] != nil {
			data = room.packages[input.Code]
			break
		}
	}
	store.Unlock()
	if data == nil {
		fail(w, authz.ErrNotFound)
		return
	}
	ok(w, 200, map[string]json.RawMessage{"package": data})
}

// A hard navigation and a reload both fire pagehide. Suspend immediately;
// only the authenticated host can reactivate the room on reload.
func (s *server) closeExports(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct {
		HostToken string `json:"hostToken"`
		Suspend   bool   `json:"suspend"`
	}
	if !decodeExportControl(w, r, &input) {
		return
	}
	store := &s.shares
	store.Lock()
	defer store.Unlock()
	id := routeparams.Param(r, "id")
	if room := store.rooms[id]; room != nil && room.accepts(input.HostToken) {
		if input.Suspend {
			room.leaseUntil = time.Time{}
			// The new document left before its confirmation arrived.
			if input.HostToken == room.pendingHost {
				room.HostToken, room.pendingHost = input.HostToken, ""
			}
		} else {
			room.timer.Stop()
			delete(store.rooms, id)
		}
	}
	noContent(w)
}

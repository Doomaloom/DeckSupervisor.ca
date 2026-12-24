package httpapi

import (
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
	exportMaxRooms         = 64
	exportMaxInstructors   = 100 // same as the setup roster
	exportMaxRequestBytes  = 16 << 20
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
	suspended      bool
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
		if !now.Before(room.ExpiresAt) {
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
	s.rooms[id] = room
	room.timer = time.AfterFunc(exportLifetime, func() { s.Lock(); defer s.Unlock(); delete(s.rooms, id) })
	return room.exportWindow, nil
}

func (s *server) redeemExport(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct {
		Code string `json:"code"`
	}
	if !decode(w, r, &input, false) {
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
		if !room.suspended && room.packages[input.Code] != nil {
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
	if !decode(w, r, &input, false) {
		return
	}
	store := &s.shares
	store.Lock()
	defer store.Unlock()
	id := routeparams.Param(r, "id")
	if room := store.rooms[id]; room != nil && room.HostToken == input.HostToken {
		if input.Suspend {
			room.suspended = true
		} else {
			room.timer.Stop()
			delete(store.rooms, id)
		}
	}
	noContent(w)
}

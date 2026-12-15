package newmode

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/mux"

	"cob-aquatics/internal/authz"
	"cob-aquatics/internal/http/handlers"
	"cob-aquatics/internal/http/routeparams"
)

const (
	plannerShareTTL            = 24 * time.Hour
	plannerShareCodeLen        = 6
	plannerMaxActivePerCreator = 5
	plannerMaxAllowedAccounts  = 50
	plannerCreateMaxBytes      = 512 << 10
	plannerSaveStateMaxBytes   = 256 << 10
	plannerMutateMaxBytes      = 32 << 10
	plannerJoinPerMin          = 20
	plannerJoinPerHour         = 120
	plannerCodeAlphabet        = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

var (
	plannerSevenDigitsRe = regexp.MustCompile(`[0-9]{7,}`)
	plannerPhoneDashRe   = regexp.MustCompile(`(?:\+?[0-9]{1,3}[-.])?[0-9]{3}[-.][0-9]{3}[-.][0-9]{4}`)
	plannerUUIDRe        = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	plannerCodeRe        = regexp.MustCompile(`^[A-Za-z0-9]{6}$`)
)

type plannerParticipant struct {
	id          string
	accountID   string
	displayName string
	joinedAt    time.Time
	lastSeenAt  time.Time
}

type plannerShareV2 struct {
	code                string
	creatorAccountID    string
	hostParticipantID   string
	allowedAccountIDs   []string
	allowedSet          map[string]bool
	shareURL            string
	locationOverrides   map[string]string
	callbackPhoneNumber string
	ccEmail             string
	expiresAt           time.Time
	version             int
	dataset             map[string]any
	participants        map[string]*plannerParticipant
}

type plannerV2Store struct {
	mu          sync.Mutex
	api         *handlers.API
	shares      map[string]*plannerShareV2
	joinLimiter *limiter
}

func newPlannerV2Store(api *handlers.API) *plannerV2Store {
	return &plannerV2Store{
		api:         api,
		shares:      map[string]*plannerShareV2{},
		joinLimiter: newLimiter(api.Now, plannerJoinPerMin, plannerJoinPerHour),
	}
}

func (s *server) registerPlanner(r *mux.Router) {
	store := newPlannerV2Store(s.api)
	replaceOrAddRoutes(r, []routeSpec{
		{path: "/api/planner-shares", method: "POST", handler: s.plannerCreate(store)},
		{path: "/api/planner-shares/{code}/join", method: "POST", handler: s.plannerJoin(store)},
		{path: "/api/planner-shares/{code}", method: "GET", handler: s.plannerGet(store)},
		{path: "/api/planner-shares/{code}/heartbeat", method: "POST", handler: s.plannerHeartbeat(store)},
		{path: "/api/planner-shares/{code}/leave", method: "POST", handler: s.plannerLeave(store)},
		{path: "/api/planner-shares/{code}/close", method: "POST", handler: s.plannerClose(store)},
		{path: "/api/planner-shares/{code}/call-record", method: "POST", handler: s.plannerCallRecord(store)},
		{path: "/api/planner-shares/{code}/class-lanes", method: "POST", handler: s.plannerClassLanes(store)},
		{path: "/api/planner-shares/{code}/class-metadata", method: "POST", handler: s.plannerClassMetadata(store)},
		{path: "/api/planner-shares/{code}/class-move", method: "POST", handler: s.plannerClassMove(store)},
		{path: "/api/planner-shares/{code}/class-status", method: "POST", handler: s.plannerClassStatus(store)},
		{path: "/api/planner-shares/{code}/details", method: "POST", handler: s.plannerDetails(store)},
		{path: "/api/planner-shares/{code}/save-state", method: "POST", handler: s.plannerSaveState(store)},
	})
}

func (st *plannerV2Store) cleanupLocked(now time.Time) {
	for code, sh := range st.shares {
		if !now.Before(sh.expiresAt) {
			delete(st.shares, code)
		}
	}
}

func (st *plannerV2Store) generateCodeLocked() (string, error) {
	for range 32 {
		code, err := plannerRandomToken(plannerShareCodeLen)
		if err != nil {
			return "", err
		}
		if _, exists := st.shares[code]; !exists {
			return code, nil
		}
	}
	return "", errors.New("failed to generate unique share code")
}

func plannerRandomToken(n int) (string, error) {
	var b strings.Builder
	b.Grow(n)
	max := big.NewInt(int64(len(plannerCodeAlphabet)))
	for range n {
		idx, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		b.WriteByte(plannerCodeAlphabet[idx.Int64()])
	}
	return b.String(), nil
}

func (s *server) plannerCreate(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		var body struct {
			Dataset             map[string]any    `json:"dataset"`
			DisplayName         string            `json:"displayName"`
			AllowedAccountIDs   []string          `json:"allowedAccountIds"`
			LocationOverrides   map[string]string `json:"locationOverrides"`
			CallbackPhoneNumber string            `json:"callbackPhoneNumber"`
			CCEmail             string            `json:"ccEmail"`
		}
		if !decodeLimit(w, r, &body, false, plannerCreateMaxBytes) {
			return
		}
		if len(body.Dataset) == 0 {
			fail(w, authz.ErrInvalid)
			return
		}
		displayName, okName := cleanPlannerDisplayName(body.DisplayName, "Host")
		if !okName {
			fail(w, authz.ErrInvalid)
			return
		}
		allowedList, allowedSet, okAllowed := validateAllowedAccounts(body.AllowedAccountIDs)
		if !okAllowed {
			fail(w, authz.ErrInvalid)
			return
		}
		locOverrides, okLoc := validateLocationOverrides(body.LocationOverrides)
		if !okLoc {
			fail(w, authz.ErrInvalid)
			return
		}
		if !validShortOptional(body.CallbackPhoneNumber, 64) || !validShortOptional(body.CCEmail, 254) {
			fail(w, authz.ErrInvalid)
			return
		}
		if !validateDatasetOpaqueIDs(body.Dataset) {
			fail(w, authz.ErrInvalid)
			return
		}
		cbPhone := strings.TrimSpace(body.CallbackPhoneNumber)
		ccEmail := strings.TrimSpace(body.CCEmail)
		if datasetHasRestrictedData(body.Dataset) || cbPhone != "" || ccEmail != "" {
			if _, err := authz.RequirePlannerOrMakerAuthority(r.Context(), c); err != nil {
				fail(w, authz.Map(err))
				return
			}
		}

		nm, err := s.api.ConfigSource().Load().NewMode()
		if err != nil || len(nm.AllowedOrigins) == 0 {
			fail(w, authz.ErrUnavailable)
			return
		}
		origin := nm.AllowedOrigins[0]

		now := st.api.Now().UTC()
		st.mu.Lock()
		st.cleanupLocked(now)
		activeCount := 0
		for _, sh := range st.shares {
			if sh.creatorAccountID == c.User.ID {
				activeCount++
			}
		}
		if activeCount >= plannerMaxActivePerCreator {
			st.mu.Unlock()
			fail(w, authz.ErrRateLimited)
			return
		}
		code, err := st.generateCodeLocked()
		if err != nil {
			st.mu.Unlock()
			fail(w, authz.ErrUpstream)
			return
		}
		participantID, err := plannerRandomToken(16)
		if err != nil {
			st.mu.Unlock()
			fail(w, authz.ErrUpstream)
			return
		}
		shareURL := origin + "/session-planning?share=" + code
		storedDataset := clonePlannerMap(body.Dataset)
		sh := &plannerShareV2{
			code:                code,
			creatorAccountID:    c.User.ID,
			hostParticipantID:   participantID,
			allowedAccountIDs:   allowedList,
			allowedSet:          allowedSet,
			shareURL:            shareURL,
			locationOverrides:   locOverrides,
			callbackPhoneNumber: cbPhone,
			ccEmail:             ccEmail,
			expiresAt:           now.Add(plannerShareTTL),
			version:             1,
			dataset:             storedDataset,
			participants: map[string]*plannerParticipant{
				participantID: {
					id:          participantID,
					accountID:   c.User.ID,
					displayName: displayName,
					joinedAt:    now,
					lastSeenAt:  now,
				},
			},
		}
		st.shares[code] = sh
		outDataset := clonePlannerMap(sh.dataset)
		outLoc := cloneLocationOverridesMap(sh.locationOverrides)
		st.mu.Unlock()

		w.Header().Set("Cache-Control", "no-store")
		ok(w, http.StatusCreated, map[string]any{
			"code":                code,
			"participantId":       participantID,
			"hostParticipantId":   participantID,
			"version":             1,
			"dataset":             outDataset,
			"shareUrl":            shareURL,
			"allowedAccountIds":   allowedList,
			"locationOverrides":   outLoc,
			"callbackPhoneNumber": cbPhone,
			"ccEmail":             ccEmail,
		})
	}
}

func (s *server) plannerJoin(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		if allowed, wait := st.joinLimiter.allow(c.User.ID); !allowed {
			w.Header().Set("Retry-After", strconv.Itoa(wait))
			fail(w, authz.ErrRateLimited)
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			DisplayName string `json:"displayName"`
		}
		if !decode(w, r, &body, false) {
			return
		}
		displayName, okName := cleanPlannerDisplayName(body.DisplayName, "Collaborator")
		if !okName {
			fail(w, authz.ErrInvalid)
			return
		}

		_, authorityErr := authz.RequirePlannerOrMakerAuthority(r.Context(), c)
		now := st.api.Now().UTC()
		st.mu.Lock()
		st.cleanupLocked(now)
		sh := st.shares[code]
		if sh == nil {
			st.mu.Unlock()
			fail(w, authz.ErrNotFound)
			return
		}
		if c.User.ID != sh.creatorAccountID && !sh.allowedSet[c.User.ID] {
			st.mu.Unlock()
			fail(w, authz.ErrNotAllowed)
			return
		}
		if authorityErr != nil && plannerShareRestricted(sh) {
			st.mu.Unlock()
			fail(w, authz.Map(authorityErr))
			return
		}
		participantID, err := plannerRandomToken(16)
		if err != nil {
			st.mu.Unlock()
			fail(w, authz.ErrUpstream)
			return
		}
		sh.participants[participantID] = &plannerParticipant{
			id:          participantID,
			accountID:   c.User.ID,
			displayName: displayName,
			joinedAt:    now,
			lastSeenAt:  now,
		}
		ver := sh.version
		hostPID := sh.hostParticipantID
		ds := clonePlannerMap(sh.dataset)
		outLoc := cloneLocationOverridesMap(sh.locationOverrides)
		cbPhone := sh.callbackPhoneNumber
		ccEmail := sh.ccEmail
		st.mu.Unlock()

		w.Header().Set("Cache-Control", "no-store")
		ok(w, http.StatusOK, map[string]any{
			"participantId":       participantID,
			"hostParticipantId":   hostPID,
			"version":             ver,
			"dataset":             ds,
			"locationOverrides":   outLoc,
			"callbackPhoneNumber": cbPhone,
			"ccEmail":             ccEmail,
		})
	}
}

func (s *server) plannerGet(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		q := r.URL.Query()
		participantID := q.Get("participantId")
		if !validPlannerParticipantID(participantID) {
			fail(w, authz.ErrInvalid)
			return
		}
		hasSince := false
		var sinceVersion int
		if rawSince := q.Get("sinceVersion"); rawSince != "" {
			v, err := strconv.Atoi(rawSince)
			if err != nil || v < 0 {
				fail(w, authz.ErrInvalid)
				return
			}
			hasSince = true
			sinceVersion = v
		}

		_, authorityErr := authz.RequirePlannerOrMakerAuthority(r.Context(), c)
		now := st.api.Now().UTC()
		st.mu.Lock()
		st.cleanupLocked(now)
		sh := st.shares[code]
		if sh == nil {
			st.mu.Unlock()
			fail(w, authz.ErrNotFound)
			return
		}
		p := sh.participants[participantID]
		if p == nil || p.accountID != c.User.ID {
			st.mu.Unlock()
			fail(w, authz.ErrNotAllowed)
			return
		}
		if authorityErr != nil && plannerShareRestricted(sh) {
			st.mu.Unlock()
			fail(w, authz.Map(authorityErr))
			return
		}
		p.lastSeenAt = now
		ver := sh.version
		hostPID := sh.hostParticipantID
		outLoc := cloneLocationOverridesMap(sh.locationOverrides)
		cbPhone := sh.callbackPhoneNumber
		ccEmail := sh.ccEmail
		if hasSince && sinceVersion == ver {
			st.mu.Unlock()
			w.Header().Set("Cache-Control", "no-store")
			ok(w, http.StatusOK, map[string]any{
				"hostParticipantId":   hostPID,
				"version":             ver,
				"dataset":             nil,
				"unchanged":           true,
				"locationOverrides":   outLoc,
				"callbackPhoneNumber": cbPhone,
				"ccEmail":             ccEmail,
			})
			return
		}
		ds := clonePlannerMap(sh.dataset)
		st.mu.Unlock()

		w.Header().Set("Cache-Control", "no-store")
		ok(w, http.StatusOK, map[string]any{
			"hostParticipantId":   hostPID,
			"version":             ver,
			"dataset":             ds,
			"locationOverrides":   outLoc,
			"callbackPhoneNumber": cbPhone,
			"ccEmail":             ccEmail,
		})
	}
}

func (s *server) plannerHeartbeat(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID string `json:"participantId"`
		}
		if !decode(w, r, &body, false) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) {
			fail(w, authz.ErrInvalid)
			return
		}

		now := st.api.Now().UTC()
		st.mu.Lock()
		st.cleanupLocked(now)
		sh := st.shares[code]
		if sh == nil {
			st.mu.Unlock()
			fail(w, authz.ErrNotFound)
			return
		}
		p := sh.participants[body.ParticipantID]
		if p == nil || p.accountID != c.User.ID {
			st.mu.Unlock()
			fail(w, authz.ErrNotAllowed)
			return
		}
		p.lastSeenAt = now
		st.mu.Unlock()

		ok(w, http.StatusOK, map[string]any{"ok": true})
	}
}

func (s *server) plannerLeave(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID string `json:"participantId"`
		}
		if !decode(w, r, &body, false) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) {
			fail(w, authz.ErrInvalid)
			return
		}

		now := st.api.Now().UTC()
		st.mu.Lock()
		st.cleanupLocked(now)
		sh := st.shares[code]
		if sh == nil {
			st.mu.Unlock()
			fail(w, authz.ErrNotFound)
			return
		}
		p := sh.participants[body.ParticipantID]
		if p == nil || p.accountID != c.User.ID {
			st.mu.Unlock()
			fail(w, authz.ErrNotAllowed)
			return
		}
		delete(sh.participants, body.ParticipantID)
		st.mu.Unlock()

		ok(w, http.StatusOK, map[string]any{"ok": true})
	}
}

func (s *server) plannerClose(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID string `json:"participantId"`
		}
		if !decode(w, r, &body, false) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) {
			fail(w, authz.ErrInvalid)
			return
		}

		now := st.api.Now().UTC()
		st.mu.Lock()
		st.cleanupLocked(now)
		sh := st.shares[code]
		if sh == nil {
			st.mu.Unlock()
			fail(w, authz.ErrNotFound)
			return
		}
		p := sh.participants[body.ParticipantID]
		if p == nil || p.accountID != c.User.ID || c.User.ID != sh.creatorAccountID {
			st.mu.Unlock()
			fail(w, authz.ErrNotAllowed)
			return
		}
		delete(st.shares, code)
		st.mu.Unlock()

		ok(w, http.StatusOK, map[string]any{"ok": true})
	}
}

type plannerClassMovePatch struct {
	PlannedMoveType      *string `json:"plannedMoveType"`
	PlannedMoveTime      *string `json:"plannedMoveTime"`
	PlannedMoveTargetKey *string `json:"plannedMoveTargetClassKey"`
	Type                 *string `json:"type"`
	Time                 *string `json:"time"`
	TargetClassKey       *string `json:"targetClassKey"`
}

func (p *plannerClassMovePatch) normalized() (moveType, moveTime, targetKey *string) {
	moveType = p.PlannedMoveType
	if moveType == nil {
		moveType = p.Type
	}
	moveTime = p.PlannedMoveTime
	if moveTime == nil {
		moveTime = p.Time
	}
	targetKey = p.PlannedMoveTargetKey
	if targetKey == nil {
		targetKey = p.TargetClassKey
	}
	return moveType, moveTime, targetKey
}

type plannerCallRecordPatch struct {
	ParticipantID                  *string `json:"participantId"`
	ClassKey                       *string `json:"classKey"`
	Status                         *string `json:"status"`
	Notes                          *string `json:"notes"`
	OfferedAlternativeClassKey     *string `json:"offeredAlternativeClassKey"`
	AcceptedAlternativeClassKey    *string `json:"acceptedAlternativeClassKey"`
	CompletedAt                    *string `json:"completedAt"`
	EmailSentAt                    *string `json:"emailSentAt"`
	WithdrawRefundAt               *string `json:"withdrawRefundAt"`
	RefundReceiptSentAt            *string `json:"refundReceiptSentAt"`
	ReRegisteredAt                 *string `json:"reRegisteredAt"`
	RegistrationConfirmationSentAt *string `json:"registrationConfirmationSentAt"`
}

type plannerDetailsPatch struct {
	LocationOverrides   map[string]string `json:"locationOverrides"`
	CallbackPhoneNumber *string           `json:"callbackPhoneNumber"`
	CCEmail             *string           `json:"ccEmail"`
}

func (s *server) applyShareMutation(
	st *plannerV2Store,
	w http.ResponseWriter,
	r *http.Request,
	code, participantID, accountID string,
	expectedVersion int,
	mutate func(sh *plannerShareV2) *authz.Error,
) {
	c, good := s.caller(w, r)
	if !good {
		return
	}
	_, authorityErr := authz.RequirePlannerOrMakerAuthority(r.Context(), c)
	now := st.api.Now().UTC()
	st.mu.Lock()
	st.cleanupLocked(now)
	sh := st.shares[code]
	if sh == nil {
		st.mu.Unlock()
		fail(w, authz.ErrNotFound)
		return
	}
	p := sh.participants[participantID]
	if p == nil || p.accountID != accountID {
		st.mu.Unlock()
		fail(w, authz.ErrNotAllowed)
		return
	}
	if authorityErr != nil && plannerShareRestricted(sh) {
		st.mu.Unlock()
		fail(w, authz.Map(authorityErr))
		return
	}
	if expectedVersion != sh.version {
		currentVer := sh.version
		st.mu.Unlock()
		writePlannerConflict(w, currentVer)
		return
	}
	if err := mutate(sh); err != nil {
		st.mu.Unlock()
		fail(w, err)
		return
	}
	sh.version++
	p.lastSeenAt = now
	ver := sh.version
	hostPID := sh.hostParticipantID
	ds := clonePlannerMap(sh.dataset)
	outLoc := cloneLocationOverridesMap(sh.locationOverrides)
	cbPhone := sh.callbackPhoneNumber
	ccEmail := sh.ccEmail
	st.mu.Unlock()

	w.Header().Set("Cache-Control", "no-store")
	ok(w, http.StatusOK, map[string]any{
		"hostParticipantId":   hostPID,
		"version":             ver,
		"dataset":             ds,
		"locationOverrides":   outLoc,
		"callbackPhoneNumber": cbPhone,
		"ccEmail":             ccEmail,
	})
}

func writePlannerConflict(w http.ResponseWriter, version int) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusConflict)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error":   "conflict",
		"version": version,
	})
}

func (s *server) plannerClassStatus(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID string            `json:"participantId"`
			Version       *int              `json:"version"`
			ClassKey      string            `json:"classKey"`
			Status        *string           `json:"status"`
			Updates       map[string]string `json:"updates"`
			Changes       map[string]string `json:"changes"`
		}
		if !decodeLimit(w, r, &body, false, plannerMutateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 {
			fail(w, authz.ErrInvalid)
			return
		}
		merged := map[string]string{}
		for k, v := range body.Updates {
			merged[k] = v
		}
		for k, v := range body.Changes {
			merged[k] = v
		}
		if body.ClassKey != "" || body.Status != nil {
			if strings.TrimSpace(body.ClassKey) == "" || body.Status == nil {
				fail(w, authz.ErrInvalid)
				return
			}
			merged[body.ClassKey] = *body.Status
		}
		if len(merged) == 0 {
			fail(w, authz.ErrInvalid)
			return
		}
		for k, v := range merged {
			if strings.TrimSpace(k) == "" || !validShortValue(v, 64) {
				fail(w, authz.ErrInvalid)
				return
			}
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			if !updateClassesInDataset(sh.dataset, func(classKey string, cls map[string]any) {
				if stVal, exists := merged[classKey]; exists {
					cls["planningStatus"] = strings.TrimSpace(stVal)
				}
			}) {
				return authz.ErrInvalid
			}
			return nil
		})
	}
}

func (s *server) plannerClassLanes(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID    string         `json:"participantId"`
			Version          *int           `json:"version"`
			ClassLaneIndexes map[string]int `json:"classLaneIndexes"`
			Updates          map[string]int `json:"updates"`
			Changes          map[string]int `json:"changes"`
			ClassKey         string         `json:"classKey"`
			Lane             *int           `json:"lane"`
		}
		if !decodeLimit(w, r, &body, false, plannerMutateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 {
			fail(w, authz.ErrInvalid)
			return
		}
		lanes := map[string]int{}
		for _, m := range []map[string]int{body.ClassLaneIndexes, body.Updates, body.Changes} {
			for k, v := range m {
				lanes[k] = v
			}
		}
		if body.ClassKey != "" || body.Lane != nil {
			if strings.TrimSpace(body.ClassKey) == "" || body.Lane == nil {
				fail(w, authz.ErrInvalid)
				return
			}
			lanes[body.ClassKey] = *body.Lane
		}
		if len(lanes) == 0 {
			fail(w, authz.ErrInvalid)
			return
		}
		for k := range lanes {
			if strings.TrimSpace(k) == "" {
				fail(w, authz.ErrInvalid)
				return
			}
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			if !updateClassesInDataset(sh.dataset, func(classKey string, cls map[string]any) {
				if lane, exists := lanes[classKey]; exists {
					if lane < 0 {
						lane = 0
					}
					cls["laneIndex"] = lane
				}
			}) {
				return authz.ErrInvalid
			}
			return nil
		})
	}
}

func (s *server) plannerClassMove(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID        string                 `json:"participantId"`
			Version              *int                   `json:"version"`
			ClassKey             string                 `json:"classKey"`
			PlannedMoveType      *string                `json:"plannedMoveType"`
			PlannedMoveTime      *string                `json:"plannedMoveTime"`
			PlannedMoveTargetKey *string                `json:"plannedMoveTargetClassKey"`
			Move                 *plannerClassMovePatch `json:"move"`
		}
		if !decodeLimit(w, r, &body, false, plannerMutateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 || strings.TrimSpace(body.ClassKey) == "" {
			fail(w, authz.ErrInvalid)
			return
		}
		moveType, moveTime, targetKey := body.PlannedMoveType, body.PlannedMoveTime, body.PlannedMoveTargetKey
		if body.Move != nil {
			mt, mtm, tk := body.Move.normalized()
			if moveType == nil {
				moveType = mt
			}
			if moveTime == nil {
				moveTime = mtm
			}
			if targetKey == nil {
				targetKey = tk
			}
		}
		if moveType == nil && moveTime == nil && targetKey == nil {
			fail(w, authz.ErrInvalid)
			return
		}
		if (moveType != nil && !validShortOptional(*moveType, 64)) ||
			(moveTime != nil && !validShortOptional(*moveTime, 128)) ||
			(targetKey != nil && !validShortOptional(*targetKey, 200)) {
			fail(w, authz.ErrInvalid)
			return
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			found := false
			updateClassesInDataset(sh.dataset, func(classKey string, cls map[string]any) {
				if classKey != body.ClassKey {
					return
				}
				found = true
				if moveType != nil {
					cls["plannedMoveType"] = strings.TrimSpace(*moveType)
				}
				if moveTime != nil {
					cls["plannedMoveTime"] = strings.TrimSpace(*moveTime)
				}
				if targetKey != nil {
					cls["plannedMoveTargetClassKey"] = strings.TrimSpace(*targetKey)
				}
			})
			if !found {
				return authz.ErrInvalid
			}
			return nil
		})
	}
}

func (s *server) plannerClassMetadata(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID      string  `json:"participantId"`
			Version            *int    `json:"version"`
			ClassKey           string  `json:"classKey"`
			BarcodeCancelledAt *string `json:"barcodeCancelledAt"`
			Metadata           *struct {
				BarcodeCancelledAt *string `json:"barcodeCancelledAt"`
			} `json:"metadata"`
		}
		if !decodeLimit(w, r, &body, false, plannerMutateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 || strings.TrimSpace(body.ClassKey) == "" {
			fail(w, authz.ErrInvalid)
			return
		}
		barcode := body.BarcodeCancelledAt
		if barcode == nil && body.Metadata != nil {
			barcode = body.Metadata.BarcodeCancelledAt
		}
		if barcode == nil || !validShortOptional(*barcode, 64) {
			fail(w, authz.ErrInvalid)
			return
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			found := false
			updateClassesInDataset(sh.dataset, func(classKey string, cls map[string]any) {
				if classKey != body.ClassKey {
					return
				}
				found = true
				cls["barcodeCancelledAt"] = strings.TrimSpace(*barcode)
			})
			if !found {
				return authz.ErrInvalid
			}
			return nil
		})
	}
}

func (s *server) plannerCallRecord(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		if _, err := authz.RequirePlannerOrMakerAuthority(r.Context(), c); err != nil {
			fail(w, authz.Map(err))
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID       string                  `json:"participantId"`
			Version             *int                    `json:"version"`
			ParticipantRecordID string                  `json:"participantRecordId"`
			RecordID            string                  `json:"recordId"`
			Update              *plannerCallRecordPatch `json:"update"`
			CallRecord          *plannerCallRecordPatch `json:"callRecord"`
		}
		if !decodeLimit(w, r, &body, false, plannerMutateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 {
			fail(w, authz.ErrInvalid)
			return
		}
		recordID := body.ParticipantRecordID
		if recordID == "" {
			recordID = body.RecordID
		}
		patch := body.Update
		if patch == nil {
			patch = body.CallRecord
		}
		if !validCallRecordKey(recordID) || patch == nil || !validCallRecordPatch(patch) {
			fail(w, authz.ErrInvalid)
			return
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			mergeCallRecordIntoDataset(sh.dataset, recordID, patch)
			return nil
		})
	}
}

func (s *server) plannerDetails(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID       string               `json:"participantId"`
			Version             *int                 `json:"version"`
			LocationOverrides   map[string]string    `json:"locationOverrides"`
			CallbackPhoneNumber *string              `json:"callbackPhoneNumber"`
			CCEmail             *string              `json:"ccEmail"`
			Details             *plannerDetailsPatch `json:"details"`
		}
		if !decodeLimit(w, r, &body, false, plannerMutateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 {
			fail(w, authz.ErrInvalid)
			return
		}
		locOverrides := body.LocationOverrides
		cbPhone := body.CallbackPhoneNumber
		ccEmail := body.CCEmail
		if body.Details != nil {
			if locOverrides == nil {
				locOverrides = body.Details.LocationOverrides
			}
			if cbPhone == nil {
				cbPhone = body.Details.CallbackPhoneNumber
			}
			if ccEmail == nil {
				ccEmail = body.Details.CCEmail
			}
		}
		if locOverrides == nil && cbPhone == nil && ccEmail == nil {
			fail(w, authz.ErrInvalid)
			return
		}
		if cbPhone != nil || ccEmail != nil {
			if _, err := authz.RequirePlannerOrMakerAuthority(r.Context(), c); err != nil {
				fail(w, authz.Map(err))
				return
			}
		}
		if (cbPhone != nil && !validShortOptional(*cbPhone, 64)) || (ccEmail != nil && !validShortOptional(*ccEmail, 254)) {
			fail(w, authz.ErrInvalid)
			return
		}
		for k, v := range locOverrides {
			if strings.TrimSpace(k) == "" || !validShortValue(v, 200) {
				fail(w, authz.ErrInvalid)
				return
			}
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			if locOverrides != nil {
				if sh.locationOverrides == nil {
					sh.locationOverrides = map[string]string{}
				}
				existing, _ := sh.dataset["locationOverrides"].(map[string]any)
				if existing == nil {
					existing = map[string]any{}
				}
				for k, v := range locOverrides {
					tk := strings.TrimSpace(k)
					tv := strings.TrimSpace(v)
					sh.locationOverrides[tk] = tv
					existing[tk] = tv
				}
				sh.dataset["locationOverrides"] = existing
			}
			if cbPhone != nil {
				tv := strings.TrimSpace(*cbPhone)
				sh.callbackPhoneNumber = tv
				sh.dataset["callbackPhoneNumber"] = tv
			}
			if ccEmail != nil {
				tv := strings.TrimSpace(*ccEmail)
				sh.ccEmail = tv
				sh.dataset["ccEmail"] = tv
			}
			return nil
		})
	}
}

func (s *server) plannerSaveState(st *plannerV2Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, good := s.caller(w, r)
		if !good {
			return
		}
		code, okCode := parsePlannerCode(routeparams.Param(r, "code"))
		if !okCode {
			fail(w, authz.ErrInvalid)
			return
		}
		var body struct {
			ParticipantID           string                            `json:"participantId"`
			Version                 *int                              `json:"version"`
			ClassStatuses           map[string]string                 `json:"classStatuses"`
			ClassLaneIndexes        map[string]int                    `json:"classLaneIndexes"`
			ClassMoves              map[string]plannerClassMovePatch  `json:"classMoves"`
			ClassBarcodeCancelledAt map[string]string                 `json:"classBarcodeCancelledAt"`
			CallRecords             map[string]plannerCallRecordPatch `json:"callRecords"`
			LocationOverrides       map[string]string                 `json:"locationOverrides"`
			CallbackPhoneNumber     *string                           `json:"callbackPhoneNumber"`
			CCEmail                 *string                           `json:"ccEmail"`
			Dataset                 map[string]any                    `json:"dataset"`
		}
		if !decodeLimit(w, r, &body, false, plannerSaveStateMaxBytes) {
			return
		}
		if !validPlannerParticipantID(body.ParticipantID) || body.Version == nil || *body.Version < 1 {
			fail(w, authz.ErrInvalid)
			return
		}
		needsElevated := body.CallRecords != nil ||
			body.CallbackPhoneNumber != nil ||
			body.CCEmail != nil ||
			(body.Dataset != nil && datasetHasRestrictedFields(body.Dataset))
		if needsElevated {
			if _, err := authz.RequirePlannerOrMakerAuthority(r.Context(), c); err != nil {
				fail(w, authz.Map(err))
				return
			}
		}
		if _, okLoc := validateLocationOverrides(body.LocationOverrides); !okLoc {
			fail(w, authz.ErrInvalid)
			return
		}
		if body.Dataset != nil {
			if !validSaveStateDatasetKeys(body.Dataset) || !validateDatasetOpaqueIDs(body.Dataset) {
				fail(w, authz.ErrInvalid)
				return
			}
		}
		for recordID, patch := range body.CallRecords {
			p := patch
			if !validCallRecordKey(recordID) || !validCallRecordPatch(&p) {
				fail(w, authz.ErrInvalid)
				return
			}
		}
		for _, status := range body.ClassStatuses {
			if !validShortValue(status, 64) {
				fail(w, authz.ErrInvalid)
				return
			}
		}
		for _, move := range body.ClassMoves {
			mt, mtm, tk := move.normalized()
			if (mt != nil && !validShortOptional(*mt, 64)) ||
				(mtm != nil && !validShortOptional(*mtm, 128)) ||
				(tk != nil && !validShortOptional(*tk, 200)) {
				fail(w, authz.ErrInvalid)
				return
			}
		}
		for _, bc := range body.ClassBarcodeCancelledAt {
			if !validShortOptional(bc, 64) {
				fail(w, authz.ErrInvalid)
				return
			}
		}
		if (body.CallbackPhoneNumber != nil && !validShortOptional(*body.CallbackPhoneNumber, 64)) ||
			(body.CCEmail != nil && !validShortOptional(*body.CCEmail, 254)) {
			fail(w, authz.ErrInvalid)
			return
		}

		s.applyShareMutation(st, w, r, code, body.ParticipantID, c.User.ID, *body.Version, func(sh *plannerShareV2) *authz.Error {
			ds := sh.dataset
			if body.Dataset != nil {
				for k, v := range body.Dataset {
					ds[k] = clonePlannerAny(v)
				}
			}
			updateClassesInDataset(ds, func(classKey string, cls map[string]any) {
				if stVal, ok := body.ClassStatuses[classKey]; ok && strings.TrimSpace(stVal) != "" {
					cls["planningStatus"] = strings.TrimSpace(stVal)
				}
				if lane, ok := body.ClassLaneIndexes[classKey]; ok {
					if lane < 0 {
						lane = 0
					}
					cls["laneIndex"] = lane
				}
				if move, ok := body.ClassMoves[classKey]; ok {
					mt, mtm, tk := move.normalized()
					if mt != nil {
						cls["plannedMoveType"] = strings.TrimSpace(*mt)
					}
					if mtm != nil {
						cls["plannedMoveTime"] = strings.TrimSpace(*mtm)
					}
					if tk != nil {
						cls["plannedMoveTargetClassKey"] = strings.TrimSpace(*tk)
					}
				}
				if bc, ok := body.ClassBarcodeCancelledAt[classKey]; ok {
					cls["barcodeCancelledAt"] = strings.TrimSpace(bc)
				}
			})
			for recordID, patch := range body.CallRecords {
				p := patch
				mergeCallRecordIntoDataset(ds, recordID, &p)
			}
			if body.LocationOverrides != nil {
				if sh.locationOverrides == nil {
					sh.locationOverrides = map[string]string{}
				}
				existing, _ := ds["locationOverrides"].(map[string]any)
				if existing == nil {
					existing = map[string]any{}
				}
				for k, v := range body.LocationOverrides {
					tk := strings.TrimSpace(k)
					tv := strings.TrimSpace(v)
					sh.locationOverrides[tk] = tv
					existing[tk] = tv
				}
				ds["locationOverrides"] = existing
			}
			if body.CallbackPhoneNumber != nil {
				tv := strings.TrimSpace(*body.CallbackPhoneNumber)
				sh.callbackPhoneNumber = tv
				ds["callbackPhoneNumber"] = tv
			}
			if body.CCEmail != nil {
				tv := strings.TrimSpace(*body.CCEmail)
				sh.ccEmail = tv
				ds["ccEmail"] = tv
			}
			return nil
		})
	}
}

func updateClassesInDataset(ds map[string]any, fn func(classKey string, cls map[string]any)) bool {
	rawClasses, ok := ds["classes"].([]any)
	if !ok {
		return false
	}
	matched := false
	for _, item := range rawClasses {
		cls, ok := item.(map[string]any)
		if !ok {
			continue
		}
		classKey, _ := cls["classKey"].(string)
		if classKey == "" {
			continue
		}
		fn(classKey, cls)
		matched = true
	}
	return matched
}

func mergeCallRecordIntoDataset(ds map[string]any, recordID string, patch *plannerCallRecordPatch) {
	records, ok := ds["callRecords"].(map[string]any)
	if !ok || records == nil {
		records = map[string]any{}
		ds["callRecords"] = records
	}
	rec, ok := records[recordID].(map[string]any)
	if !ok || rec == nil {
		rec = map[string]any{}
	}
	setOpt := func(key string, val *string) {
		if val != nil {
			rec[key] = *val
		}
	}
	setOpt("participantId", patch.ParticipantID)
	setOpt("classKey", patch.ClassKey)
	setOpt("status", patch.Status)
	setOpt("notes", patch.Notes)
	setOpt("offeredAlternativeClassKey", patch.OfferedAlternativeClassKey)
	setOpt("acceptedAlternativeClassKey", patch.AcceptedAlternativeClassKey)
	setOpt("completedAt", patch.CompletedAt)
	setOpt("emailSentAt", patch.EmailSentAt)
	setOpt("withdrawRefundAt", patch.WithdrawRefundAt)
	setOpt("refundReceiptSentAt", patch.RefundReceiptSentAt)
	setOpt("reRegisteredAt", patch.ReRegisteredAt)
	setOpt("registrationConfirmationSentAt", patch.RegistrationConfirmationSentAt)
	records[recordID] = rec
}

func parsePlannerCode(raw string) (string, bool) {
	if !plannerCodeRe.MatchString(raw) {
		return "", false
	}
	return strings.ToUpper(raw), true
}

func validPlannerParticipantID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	return strings.IndexFunc(id, unicode.IsSpace) == -1
}

func cleanPlannerDisplayName(raw, fallback string) (string, bool) {
	if strings.ContainsAny(raw, "\r\n\x00") {
		return "", false
	}
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > 80 {
		return "", false
	}
	if trimmed == "" {
		return fallback, true
	}
	return trimmed, true
}

func validateAllowedAccounts(ids []string) ([]string, map[string]bool, bool) {
	if len(ids) > plannerMaxAllowedAccounts {
		return nil, nil, false
	}
	out := make([]string, 0, len(ids))
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !plannerUUIDRe.MatchString(id) {
			return nil, nil, false
		}
		if !set[id] {
			set[id] = true
			out = append(out, id)
		}
	}
	return out, set, true
}

func validOpaqueID(s string) bool {
	if s == "" || len(s) > 128 {
		return false
	}
	if strings.ContainsRune(s, '@') || strings.IndexFunc(s, unicode.IsSpace) != -1 {
		return false
	}
	if plannerUUIDRe.MatchString(strings.ToLower(s)) {
		return true
	}
	return !plannerSevenDigitsRe.MatchString(s) && !plannerPhoneDashRe.MatchString(s)
}

func validCallRecordKey(key string) bool {
	if key == "" || len(key) > 256 {
		return false
	}
	if idx := strings.LastIndex(key, "::"); idx != -1 {
		if strings.ContainsRune(key, '@') || plannerSevenDigitsRe.MatchString(key) || plannerPhoneDashRe.MatchString(key) {
			return false
		}
		return validOpaqueID(key[idx+2:])
	}
	return validOpaqueID(key)
}

func validCallRecordPatch(p *plannerCallRecordPatch) bool {
	if p.ParticipantID != nil && !validOpaqueID(*p.ParticipantID) {
		return false
	}
	if p.ClassKey != nil && !validShortOptional(*p.ClassKey, 200) {
		return false
	}
	if p.Status != nil && !validShortValue(*p.Status, 64) {
		return false
	}
	if p.Notes != nil && (strings.ContainsRune(*p.Notes, '\x00') || utf8.RuneCountInString(*p.Notes) > 2000) {
		return false
	}
	for _, opt := range []*string{
		p.OfferedAlternativeClassKey,
		p.AcceptedAlternativeClassKey,
		p.CompletedAt,
		p.EmailSentAt,
		p.WithdrawRefundAt,
		p.RefundReceiptSentAt,
		p.ReRegisteredAt,
		p.RegistrationConfirmationSentAt,
	} {
		if opt != nil && !validShortOptional(*opt, 200) {
			return false
		}
	}
	return true
}

func validShortValue(s string, maxRunes int) bool {
	if strings.ContainsAny(s, "\r\n\x00") {
		return false
	}
	trimmed := strings.TrimSpace(s)
	return trimmed != "" && utf8.RuneCountInString(trimmed) <= maxRunes
}

func validShortOptional(s string, maxRunes int) bool {
	if strings.ContainsAny(s, "\r\n\x00") {
		return false
	}
	return utf8.RuneCountInString(strings.TrimSpace(s)) <= maxRunes
}

var allowedSaveStateDatasetKeys = map[string]bool{
	"sourceFileName":      true,
	"importedAt":          true,
	"sessions":            true,
	"classes":             true,
	"participants":        true,
	"students":            true,
	"swimmers":            true,
	"callRecords":         true,
	"locationOverrides":   true,
	"callbackPhoneNumber": true,
	"ccEmail":             true,
}

func validSaveStateDatasetKeys(ds map[string]any) bool {
	for k := range ds {
		if !allowedSaveStateDatasetKeys[k] {
			return false
		}
	}
	return true
}

func validateDatasetOpaqueIDs(ds map[string]any) bool {
	for _, listKey := range []string{"participants", "students", "swimmers"} {
		rawList, exists := ds[listKey]
		if !exists || rawList == nil {
			continue
		}
		list, ok := rawList.([]any)
		if !ok {
			return false
		}
		for _, item := range list {
			obj, ok := item.(map[string]any)
			if !ok {
				return false
			}
			hasID := false
			for _, idKey := range []string{"id", "participantId", "studentId", "swimmerId", "participant_id", "student_id", "swimmer_id"} {
				if val, has := obj[idKey]; has && val != nil {
					s, ok := val.(string)
					if !ok || !validOpaqueID(s) {
						return false
					}
					hasID = true
				}
			}
			if !hasID {
				return false
			}
		}
	}

	if rawClasses, exists := ds["classes"]; exists && rawClasses != nil {
		classes, ok := rawClasses.([]any)
		if !ok {
			return false
		}
		for _, item := range classes {
			cls, ok := item.(map[string]any)
			if !ok {
				return false
			}
			for _, idsKey := range []string{"participantIds", "waitingParticipantIds", "studentIds", "swimmerIds"} {
				if rawIDs, has := cls[idsKey]; has && rawIDs != nil {
					if !validateOpaqueIDSlice(rawIDs) {
						return false
					}
				}
			}
		}
	}

	if rawRecords, exists := ds["callRecords"]; exists && rawRecords != nil {
		records, ok := rawRecords.(map[string]any)
		if !ok {
			return false
		}
		for k, v := range records {
			if !validCallRecordKey(k) {
				return false
			}
			if rec, ok := v.(map[string]any); ok {
				if pid, has := rec["participantId"]; has && pid != nil {
					s, ok := pid.(string)
					if !ok || !validOpaqueID(s) {
						return false
					}
				}
			}
		}
	}

	return walkOpaqueKeys(ds)
}

func validateOpaqueIDSlice(raw any) bool {
	list, ok := raw.([]any)
	if !ok {
		return false
	}
	for _, elem := range list {
		s, ok := elem.(string)
		if !ok || !validOpaqueID(s) {
			return false
		}
	}
	return true
}

func walkOpaqueKeys(v any) bool {
	switch node := v.(type) {
	case map[string]any:
		for k, child := range node {
			switch k {
			case "participantId", "studentId", "swimmerId", "participant_id", "student_id", "swimmer_id":
				if child != nil {
					s, ok := child.(string)
					if !ok || !validOpaqueID(s) {
						return false
					}
				}
			case "participantIds", "waitingParticipantIds", "studentIds", "swimmerIds":
				if child != nil && !validateOpaqueIDSlice(child) {
					return false
				}
			}
			if !walkOpaqueKeys(child) {
				return false
			}
		}
	case []any:
		for _, child := range node {
			if !walkOpaqueKeys(child) {
				return false
			}
		}
	}
	return true
}

func isContactKey(key string) bool {
	k := strings.ToLower(strings.TrimSpace(key))
	if k == "" || k == "emailsentat" || k == "emailsent" {
		return false
	}
	if k == "phone" || k == "email" || k == "address" {
		return true
	}
	if strings.HasSuffix(k, "phone") || strings.HasSuffix(k, "phonenumber") || strings.HasPrefix(k, "phone") {
		return true
	}
	if strings.HasSuffix(k, "email") || strings.HasSuffix(k, "emailaddress") || strings.HasPrefix(k, "email") {
		return true
	}
	if strings.HasSuffix(k, "address") || strings.HasPrefix(k, "address") {
		return true
	}
	return false
}

func isNonEmptyContactValue(v any) bool {
	if v == nil {
		return false
	}
	switch val := v.(type) {
	case string:
		return strings.TrimSpace(val) != ""
	case []any:
		return len(val) > 0
	case map[string]any:
		return len(val) > 0
	default:
		return true
	}
}

func plannerShareRestricted(sh *plannerShareV2) bool {
	return sh.callbackPhoneNumber != "" || sh.ccEmail != "" || datasetHasRestrictedData(sh.dataset)
}

func datasetHasRestrictedData(ds map[string]any) bool {
	if raw, ok := ds["callRecords"]; ok && isNonEmptyContactValue(raw) {
		return true
	}
	return datasetHasContactFields(ds, false)
}

func datasetHasRestrictedFields(ds map[string]any) bool {
	if _, ok := ds["callRecords"]; ok {
		return true
	}
	return datasetHasContactFields(ds, true)
}

func datasetHasContactFields(v any, includeEmpty bool) bool {
	switch node := v.(type) {
	case map[string]any:
		for k, child := range node {
			if isContactKey(k) && (includeEmpty || isNonEmptyContactValue(child)) {
				return true
			}
			if datasetHasContactFields(child, includeEmpty) {
				return true
			}
		}
	case []any:
		for _, child := range node {
			if datasetHasContactFields(child, includeEmpty) {
				return true
			}
		}
	}
	return false
}

func validateLocationOverrides(in map[string]string) (map[string]string, bool) {
	out := make(map[string]string, len(in))
	for k, v := range in {
		tk := strings.TrimSpace(k)
		if tk == "" || !validShortValue(v, 200) {
			return nil, false
		}
		out[tk] = strings.TrimSpace(v)
	}
	return out, true
}

func cloneLocationOverridesMap(in map[string]string) map[string]string {
	out := make(map[string]string, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func clonePlannerMap(m map[string]any) map[string]any {
	if m == nil {
		return nil
	}
	out := make(map[string]any, len(m))
	for k, v := range m {
		out[k] = clonePlannerAny(v)
	}
	return out
}

func clonePlannerAny(v any) any {
	switch typed := v.(type) {
	case map[string]any:
		return clonePlannerMap(typed)
	case []any:
		out := make([]any, len(typed))
		for i, item := range typed {
			out[i] = clonePlannerAny(item)
		}
		return out
	default:
		return v
	}
}

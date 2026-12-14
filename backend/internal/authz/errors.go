package authz

import (
	"errors"
	"net/http"
	"strings"

	authsvc "cob-aquatics/internal/services/auth"
	"cob-aquatics/internal/services/supabase"
)

// Error is a uniform API error. Status and Code are the whole contract; there
// is no message from the database in it.
type Error struct {
	Status int
	Code   string
}

func (e *Error) Error() string { return e.Code }

// Body is the fixed JSON body of the error.
func (e *Error) Body() []byte { return []byte(`{"error":"` + e.Code + `"}` + "\n") }

var (
	ErrUnauthorized = &Error{http.StatusUnauthorized, "unauthorized"}
	ErrNotAllowed   = &Error{http.StatusForbidden, "not_allowed"}
	ErrNotFound     = &Error{http.StatusNotFound, "not_found"}
	ErrInvalid      = &Error{http.StatusBadRequest, "invalid_request"}
	ErrConflict     = &Error{http.StatusConflict, "conflict"}
	ErrStale        = &Error{http.StatusConflict, "stale"}
	ErrUnavailable  = &Error{http.StatusServiceUnavailable, "unavailable"}
	ErrUpstream     = &Error{http.StatusBadGateway, "upstream_error"}
	ErrRateLimited  = &Error{http.StatusTooManyRequests, "rate_limited"}
)

// Map converts any error of a Caller into one of the uniform errors.
//
//	42501                      -> 403 not_allowed   (every refusal of authority)
//	P0002                      -> 404 not_found     (only reached by a caller already authorised)
//	22023                      -> 400 invalid_request
//	55000, 23xxx               -> 409 conflict
//	40001                      -> 409 stale
//	PGRST301/302, HTTP 401     -> 401 unauthorized
//	provider outage            -> 503 unavailable
//	anything else              -> 502 upstream_error
func Map(err error) *Error {
	if err == nil {
		return nil
	}
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	if errors.Is(err, authsvc.ErrAuthUnavailable) {
		return ErrUnavailable
	}
	var api *supabase.APIError
	if !errors.As(err, &api) {
		return ErrUpstream
	}
	switch {
	case api.Code == "42501":
		return ErrNotAllowed
	case api.Code == "P0002":
		return ErrNotFound
	case api.Code == "22023":
		return ErrInvalid
	case api.Code == "55000" || strings.HasPrefix(api.Code, "23"):
		return ErrConflict
	case api.Code == "40001":
		return ErrStale
	case api.Code == "PGRST301" || api.Code == "PGRST302" || api.StatusCode == http.StatusUnauthorized:
		return ErrUnauthorized
	case api.Code == "" && api.StatusCode == http.StatusForbidden:
		return ErrNotAllowed
	}
	return ErrUpstream
}

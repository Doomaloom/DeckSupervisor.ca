// Package authz is the server-side policy layer of the new schema (M5-9).
//
// Every operation calls a foundation RPC AS THE USER: the Caller it receives is
// bound to the signed-in account's own access token, so the database policies
// and the RPCs' own checks decide. Go may refuse a request earlier (malformed
// ids, unknown reasons) but never allows anything the database would not: this
// package holds no role table and derives nothing from user metadata, account
// type or Team membership.
//
// Database denials become the uniform *Error values below. The body of an error
// depends only on its Code, never on the database message, so an unknown id and
// a forbidden one are byte-identical.
package authz

import (
	"context"
	"net/url"
)

// Caller is the part of *supabase.Client the policy layer uses. The production
// value is a per-request client holding the caller's own token.
type Caller interface {
	RPC(ctx context.Context, name string, body any, out any) error
	Get(ctx context.Context, path string, query url.Values, out any) error
}

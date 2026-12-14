package authzqa

import "net/http"

type httpResponse struct{ h http.Header }

func (r *httpResponse) cookies() []*http.Cookie { return (&http.Response{Header: r.h}).Cookies() }

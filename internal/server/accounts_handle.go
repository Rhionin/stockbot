package server

import (
	"net/http"

	"github.com/Rhionin/stockbot/internal/auth"
)

// noBody marks an accounts route that has no request body or path parameters.
type noBody struct{}

// accountHandler is an accounts route that needs a signed-in account. It runs
// after the "accounts unavailable" and "needs an account principal" checks,
// and before the body is read.
type accountHandler[TBody, TPathParams, TResp any] func(req Request[TBody, TPathParams], p auth.Principal) (TResp, error)

// accountJSON puts an account route on the shared JSON wrapper. A route with
// a body keeps the accounts contract: the body must be one valid JSON value
// and any failure is the plain validation sentence. auth errors keep their
// own status and code.
func accountJSON[TBody, TPathParams, TResp any](s *accounts, fn accountHandler[TBody, TPathParams, TResp]) http.HandlerFunc {
	mode := bodyAccounts
	if _, none := any(*new(TBody)).(noBody); none {
		mode = bodyIgnored
	}
	return accountRoute(s, fn, mode)
}

// accountJSONOptional is accountJSON for a body that may be left out.
func accountJSONOptional[TBody, TPathParams, TResp any](s *accounts, fn accountHandler[TBody, TPathParams, TResp]) http.HandlerFunc {
	return accountRoute(s, fn, bodyAccountsOptional)
}

func accountRoute[TBody, TPathParams, TResp any](s *accounts, fn accountHandler[TBody, TPathParams, TResp], mode bodyMode) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, ok := s.account(w, r)
		if !ok {
			return
		}
		handleJSON(func(req Request[TBody, TPathParams]) (TResp, error) {
			resp, err := fn(req, p)
			return resp, accountsHTTPError(err)
		}, mode).ServeHTTP(w, r)
	}
}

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
	return guardedRoute(s, s.account, fn, accountsBodyMode[TBody]())
}

// accountJSONOptional is accountJSON for a body that may be left out.
func accountJSONOptional[TBody, TPathParams, TResp any](s *accounts, fn accountHandler[TBody, TPathParams, TResp]) http.HandlerFunc {
	return guardedRoute(s, s.account, fn, bodyAccountsOptional)
}

// deviceJSON is accountJSON for a route that needs a paired device.
func deviceJSON[TBody, TPathParams, TResp any](s *accounts, fn accountHandler[TBody, TPathParams, TResp]) http.HandlerFunc {
	return guardedRoute(s, s.devicePrincipal, fn, accountsBodyMode[TBody]())
}

// publicJSON is accountJSON for a route anyone may call. The handler gets an
// empty principal.
func publicJSON[TBody, TPathParams, TResp any](s *accounts, fn accountHandler[TBody, TPathParams, TResp]) http.HandlerFunc {
	return guardedRoute(s, s.publicGuard, fn, accountsBodyMode[TBody]())
}

func accountsBodyMode[TBody any]() bodyMode {
	if _, none := any(*new(TBody)).(noBody); none {
		return bodyIgnored
	}
	return bodyAccounts
}

func (s *accounts) publicGuard(w http.ResponseWriter, r *http.Request) (auth.Principal, bool) {
	return auth.Principal{}, !s.unavailable(w, r)
}

func guardedRoute[TBody, TPathParams, TResp any](s *accounts, guard func(http.ResponseWriter, *http.Request) (auth.Principal, bool), fn accountHandler[TBody, TPathParams, TResp], mode bodyMode) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, ok := guard(w, r)
		if !ok {
			return
		}
		handleJSON(func(req Request[TBody, TPathParams]) (TResp, error) {
			resp, err := fn(req, p)
			return resp, accountsHTTPError(err)
		}, mode).ServeHTTP(w, r)
	}
}

// respondFunc is a response that writes itself, for routes that set a cookie,
// send a file or answer with a status the wrapper has no type for.
type respondFunc func(w http.ResponseWriter, r *http.Request)

func jsonStatus(status int, value any) respondFunc {
	return func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, status, value) }
}

func attachment(contentType, filename string, body []byte) respondFunc {
	return func(w http.ResponseWriter, _ *http.Request) { writeAttachment(w, contentType, filename, body) }
}

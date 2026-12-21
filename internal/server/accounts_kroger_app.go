package server

import "net/http"

func (s *accounts) registerKrogerAppRoutes(apiMux *http.ServeMux) {
	apiMux.HandleFunc("GET /api/households/{id}/kroger-app", krogerAppJSON(s, (*KrogerAppHandler).Get))
	apiMux.HandleFunc("PUT /api/households/{id}/kroger-app", krogerAppJSON(s, (*KrogerAppHandler).Put))
	apiMux.HandleFunc("DELETE /api/households/{id}/kroger-app", krogerAppJSON(s, (*KrogerAppHandler).Delete))
	apiMux.HandleFunc("POST /api/households/{id}/kroger-app/test", krogerAppJSON(s, (*KrogerAppHandler).Test))
}

// krogerAppJSON puts a kroger-app route behind the account check, and answers
// not found when the server has no kroger-app handler.
func krogerAppJSON[TBody, TPathParams, TResp any](s *accounts, fn func(*KrogerAppHandler, Request[TBody, TPathParams]) (TResp, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, ok := s.account(w, r); !ok {
			return
		}
		if s.krogerApp == nil {
			writeError(w, r, http.StatusNotFound, codeNotFound, "Not found.")
			return
		}
		HandleJSON(func(req Request[TBody, TPathParams]) (TResp, error) {
			return fn(s.krogerApp, req)
		}).ServeHTTP(w, r)
	}
}

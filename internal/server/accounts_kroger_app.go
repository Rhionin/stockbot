package server

import "net/http"

func (s *accounts) serveGetKrogerApp(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.account(w, r); !ok {
		return
	}
	if s.krogerApp == nil {
		writeError(w, r, http.StatusNotFound, codeNotFound, "Not found.")
		return
	}
	HandleJSON(s.krogerApp.Get).ServeHTTP(w, r)
}

func (s *accounts) servePutKrogerApp(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.account(w, r); !ok {
		return
	}
	if s.krogerApp == nil {
		writeError(w, r, http.StatusNotFound, codeNotFound, "Not found.")
		return
	}
	HandleJSON(s.krogerApp.Put).ServeHTTP(w, r)
}

func (s *accounts) serveDeleteKrogerApp(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.account(w, r); !ok {
		return
	}
	if s.krogerApp == nil {
		writeError(w, r, http.StatusNotFound, codeNotFound, "Not found.")
		return
	}
	HandleJSON(s.krogerApp.Delete).ServeHTTP(w, r)
}

func (s *accounts) serveTestKrogerApp(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.account(w, r); !ok {
		return
	}
	if s.krogerApp == nil {
		writeError(w, r, http.StatusNotFound, codeNotFound, "Not found.")
		return
	}
	HandleJSON(s.krogerApp.Test).ServeHTTP(w, r)
}

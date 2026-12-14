package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"database/sql"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/changes"
	"github.com/Rhionin/stockbot/internal/scan"
)

// WithAccounts turns on personal sessions, setup, and household membership.
// The listener marks every request as the public entry.
func WithAccounts(svc *auth.Service, site app.RuntimeConfig) Option {
	return func(c *config) {
		c.accountsSvc = svc
		c.site = site
	}
}

func (s *accounts) db() *sql.DB {
	if s == nil || s.svc == nil {
		return nil
	}
	return s.svc.DB()
}

func registerAccounts(apiMux *http.ServeMux, cfg *config) {
	var gate *accounts
	if cfg != nil {
		gate = cfg.gate
	}
	if gate == nil {
		gate = &accounts{}
	}
	apiMux.HandleFunc("GET /api/config", gate.serveConfig)
	apiMux.HandleFunc("GET /api/auth/session", gate.serveSession)
	apiMux.HandleFunc("POST /api/auth/login", gate.serveLogin)
	apiMux.HandleFunc("POST /api/auth/logout", gate.serveLogout)
	apiMux.HandleFunc("DELETE /api/sessions/{id}", gate.serveRevokeSession)
	apiMux.HandleFunc("POST /api/auth/reset", gate.serveReset)
	apiMux.HandleFunc("POST /api/auth/session/household", gate.serveSwitchHousehold)
	apiMux.HandleFunc("GET /api/auth/login", gate.serveHostedOnly)
	apiMux.HandleFunc("GET /api/auth/callback", gate.serveHostedOnly)
	apiMux.HandleFunc("GET /api/households", gate.serveListHouseholds)
	apiMux.HandleFunc("POST /api/households", gate.serveCreateHousehold)
	apiMux.HandleFunc("GET /api/households/{id}", gate.serveGetHousehold)
	apiMux.HandleFunc("PATCH /api/households/{id}", gate.serveRenameHousehold)
	apiMux.HandleFunc("DELETE /api/households/{id}", gate.serveDeleteHousehold)
	apiMux.HandleFunc("POST /api/households/{id}/restore", gate.serveRestoreHousehold)
	apiMux.HandleFunc("GET /api/households/{id}/members", gate.serveListMembers)
	apiMux.HandleFunc("PATCH /api/households/{id}/members/{userId}", gate.serveChangeRole)
	apiMux.HandleFunc("DELETE /api/households/{id}/members/{userId}", gate.serveRemoveMember)
	apiMux.HandleFunc("POST /api/households/{id}/members/{userId}/reset-link", gate.serveResetLink)
	apiMux.HandleFunc("GET /api/household/settings", gate.serveSettings)
	apiMux.HandleFunc("PATCH /api/household/settings", gate.servePatchSettings)
	apiMux.HandleFunc("POST /api/invites", gate.serveCreateInvite)
	apiMux.HandleFunc("GET /api/invites", gate.serveListInvites)
	apiMux.HandleFunc("POST /api/invites/{id}/revoke", gate.serveRevokeInvite)
	apiMux.HandleFunc("POST /api/invites/preview", gate.servePreviewInvite)
	apiMux.HandleFunc("POST /api/invites/accept", gate.serveAcceptInvite)
	apiMux.HandleFunc("POST /api/operator/household-invites", gate.serveOperatorInvite)
	apiMux.HandleFunc("GET /api/operator/alerts", gate.serveOperatorAlerts)
	apiMux.HandleFunc("GET /api/operator/households", gate.serveOperatorHouseholds)
	apiMux.HandleFunc("POST /api/devices/pair", gate.serveStartPairing)
	apiMux.HandleFunc("GET /api/devices/pair/{id}", gate.servePairingStatus)
	apiMux.HandleFunc("POST /api/devices/pair/complete", gate.serveCompletePairing)
	apiMux.HandleFunc("GET /api/devices", gate.serveListDevices)
	apiMux.HandleFunc("PATCH /api/devices/{id}", gate.servePatchDevice)
	apiMux.HandleFunc("DELETE /api/devices/{id}", gate.serveRevokeDevice)
	apiMux.HandleFunc("POST /api/device/scans", gate.serveDeviceScans)
	apiMux.HandleFunc("POST /api/device/heartbeat", gate.serveHeartbeat)
	apiMux.HandleFunc("POST /api/device/token/rotate", gate.serveRotateToken)
	apiMux.HandleFunc("DELETE /api/me", gate.serveDeleteAccount)
	apiMux.HandleFunc("POST /api/export", gate.serveCreateExport)
	apiMux.HandleFunc("GET /api/export/{id}", gate.serveExportStatus)
	apiMux.HandleFunc("GET /api/export/{id}/download", gate.serveExportZip)
	apiMux.HandleFunc("GET /api/export/{id}/stockbot-export.json", gate.serveExportJSON)
	apiMux.HandleFunc("GET /api/export/{id}/items.csv", gate.serveExportItems)
	apiMux.HandleFunc("GET /api/export/{id}/shopping-list.csv", gate.serveExportShopping)
	// The contract names the export routes under /api/household/exports too;
	// the app uses /api/export. Both reach the same handlers, so keep the pair
	// in step until the contract drops one.
	apiMux.HandleFunc("POST /api/household/exports", gate.serveCreateExport)
	apiMux.HandleFunc("GET /api/household/exports/{id}", gate.serveExportStatus)
	apiMux.HandleFunc("GET /api/household/exports/{id}/download", gate.serveExportZip)
	apiMux.HandleFunc("GET /api/households/{id}/export", gate.serveHouseholdExport)
	apiMux.HandleFunc("GET /api/households/{id}/kroger-app", gate.serveGetKrogerApp)
	apiMux.HandleFunc("PUT /api/households/{id}/kroger-app", gate.servePutKrogerApp)
	apiMux.HandleFunc("DELETE /api/households/{id}/kroger-app", gate.serveDeleteKrogerApp)
	apiMux.HandleFunc("POST /api/households/{id}/kroger-app/test", gate.serveTestKrogerApp)
	apiMux.HandleFunc("POST /api/household/import/uploads", gate.serveHostedOnly)
	apiMux.HandleFunc("POST /api/import", gate.serveHostedOnly)
	apiMux.HandleFunc("GET /api/import/{id}", gate.serveHostedOnly)
}

func (s *accounts) unavailable(w http.ResponseWriter, r *http.Request) bool {
	if s == nil || s.svc == nil {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeNotFound, Message: auth.SentenceNotFound})
		return true
	}
	return false
}

func (s *accounts) account(w http.ResponseWriter, r *http.Request) (auth.Principal, bool) {
	if s.unavailable(w, r) {
		return auth.Principal{}, false
	}
	p, ok := auth.PrincipalFrom(r.Context())
	if !ok || p.Kind != "account" || p.UserID == "" {
		writeAccounts(w, r, unauthorizedSentinel())
		return auth.Principal{}, false
	}
	return p, true
}

func readAccounts(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return false
	}
	return true
}

func countsAttempt(err error) bool {
	var ae *auth.Error
	if !errors.As(err, &ae) || ae == nil {
		return false
	}
	switch ae.Code {
	case auth.CodeValidation, auth.CodeBusy, auth.CodeNoSpace, auth.CodeRateLimited:
		return false
	default:
		return true
	}
}

func (s *accounts) noteAttempt(err error, note func() error) {
	if err != nil && !countsAttempt(err) {
		return
	}
	if hit := note(); hit != nil && err == nil {
		return
	}
}

func sessionKindFor(r *http.Request) string {
	if expoClient(r) {
		return "bearer"
	}
	return "cookie"
}

func (s *accounts) publishSession(w http.ResponseWriter, r *http.Request, view auth.SessionView, status int) {
	token := view.Token
	if !expoClient(r) {
		view.Token = ""
	}
	s.setCookie(w, r, token)
	writeJSON(w, status, view)
}

// serveHostedOnly answers routes that only the hosted service implements
// (web PKCE sign-in and household import). They stay registered so these
// contract paths return the not_found envelope on the Pi: without them,
// GET /api/auth/login would match POST /api/auth/login's path and answer 405,
// and the isolation tests that walk every contract route would lose them.
func (s *accounts) serveHostedOnly(w http.ResponseWriter, r *http.Request) {
	writeAccounts(w, r, &auth.Error{Code: auth.CodeNotFound, Message: auth.SentenceNotFound})
}

func (s *accounts) serveConfig(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	body := struct {
		Live             string `json:"live"`
		MinClientVersion struct {
			Expo string `json:"expo"`
		} `json:"minClientVersion"`
		AppBaseURL string `json:"appBaseUrl,omitempty"`
		Entry      string `json:"entry,omitempty"`
	}{
		Live:       "sse",
		AppBaseURL: s.site.AppBaseURL,
	}
	body.MinClientVersion.Expo = s.site.ExpoMinVersion
	if entry, ok := app.EntryFrom(r.Context()); ok {
		body.Entry = string(entry)
	}
	writeJSON(w, http.StatusOK, body)
}

func (s *accounts) serveSession(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	p, ok := auth.PrincipalFrom(r.Context())
	if !ok || p.Kind == "" {
		writeJSON(w, http.StatusOK, auth.SessionView{Kind: "signed_out", Memberships: []auth.SessionHousehold{}, Households: []auth.HouseholdCard{}})
		return
	}
	view, err := s.svc.View(r.Context(), p)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, view)
}

type loginBody struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (s *accounts) serveLogin(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	var body loginBody
	if !readAccounts(w, r, &body) {
		return
	}
	if _, ok := normalizeLoginEmail(body.Email); !ok {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: "email"})
		return
	}
	if len(body.Password) < 10 {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentencePasswordShort, Field: "password"})
		return
	}
	if len(body.Password) > 256 {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: "password"})
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockLoginIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	if err := s.svc.BlockLoginEmail(body.Email); err != nil {
		writeAccounts(w, r, err)
		return
	}
	view, err := s.svc.LoginAccount(r.Context(), body.Email, body.Password, sessionKindFor(r))
	if err != nil {
		var ae *auth.Error
		if errors.As(err, &ae) && ae.Count {
			_ = s.svc.FailLoginIP(ip)
			_ = s.svc.FailLoginEmail(body.Email)
		}
		writeAccounts(w, r, err)
		return
	}
	s.svc.ClearLogin(ip, body.Email)
	s.publishSession(w, r, view, http.StatusOK)
}

func normalizeLoginEmail(raw string) (string, bool) {
	email := strings.ToLower(strings.TrimSpace(raw))
	if email == "" || strings.ContainsAny(email, " \t\r\n") || !strings.Contains(email, "@") {
		return "", false
	}
	return email, true
}

func (s *accounts) serveLogout(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	if token := presentedToken(r, s.site); token != "" {
		_ = s.svc.RevokeSession(r.Context(), token)
	}
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *accounts) serveRevokeSession(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if err := s.svc.RevokeSessionByID(r.Context(), p.UserID, r.PathValue("id")); err != nil {
		writeAccounts(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type resetBody struct {
	Code     string `json:"code"`
	Password string `json:"password"`
}

func (s *accounts) serveReset(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	var body resetBody
	if !readAccounts(w, r, &body) {
		return
	}
	if body.Code == "" || len(body.Password) < 10 || len(body.Password) > 256 {
		field := ""
		if len(body.Password) < 10 {
			field = "password"
		}
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: field})
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockResetIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	view, err := s.svc.ResetPassword(r.Context(), body.Code, body.Password, sessionKindFor(r))
	if countsAttempt(err) || err == nil {
		_ = s.svc.NoteResetIP(ip)
	}
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	s.publishSession(w, r, view, http.StatusOK)
}

type switchBody struct {
	HouseholdID string `json:"householdId"`
}

func (s *accounts) serveSwitchHousehold(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body switchBody
	if !readAccounts(w, r, &body) {
		return
	}
	token := presentedToken(r, s.site)
	view, err := s.svc.SwitchHousehold(r.Context(), token, body.HouseholdID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	_ = p
	writeJSON(w, http.StatusOK, view)
}

func (s *accounts) serveListHouseholds(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	list, err := s.svc.ListHouseholds(r.Context(), p.UserID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if list == nil {
		list = []auth.SessionHousehold{}
	}
	writeJSON(w, http.StatusOK, struct {
		Households []auth.SessionHousehold `json:"households"`
	}{Households: list})
}

type createHouseholdBody struct {
	Name        string `json:"name"`
	RestockMode string `json:"restockMode"`
	InviteCode  string `json:"inviteCode"`
}

func (s *accounts) serveCreateHousehold(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body createHouseholdBody
	if !readAccounts(w, r, &body) {
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockInviteIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	token := presentedToken(r, s.site)
	detail, err := s.svc.CreateHousehold(r.Context(), p.UserID, token, body.Name, body.RestockMode, body.InviteCode)
	if err == nil || countsAttempt(err) {
		_ = s.svc.NoteInviteIP(ip)
	}
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Role string `json:"role"`
	}{ID: detail.ID, Name: detail.Name, Role: "owner"})
}

func (s *accounts) serveGetHousehold(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	detail, err := s.svc.GetHousehold(r.Context(), p.UserID, r.PathValue("id"))
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

type nameBody struct {
	Name string `json:"name"`
}

func (s *accounts) serveRenameHousehold(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body nameBody
	if !readAccounts(w, r, &body) {
		return
	}
	detail, err := s.svc.RenameHousehold(r.Context(), p.UserID, r.PathValue("id"), body.Name)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

type confirmBody struct {
	Confirmation string `json:"confirmation"`
}

func (s *accounts) serveDeleteHousehold(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body confirmBody
	if !readAccounts(w, r, &body) {
		return
	}
	detail, err := s.svc.DeleteHousehold(r.Context(), p.UserID, r.PathValue("id"), body.Confirmation)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *accounts) serveRestoreHousehold(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	detail, err := s.svc.RestoreHousehold(r.Context(), p.UserID, r.PathValue("id"))
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *accounts) serveListMembers(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	members, err := s.svc.ListMembers(r.Context(), p.UserID, r.PathValue("id"))
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if members == nil {
		members = []auth.Member{}
	}
	writeJSON(w, http.StatusOK, struct {
		Members []auth.Member `json:"members"`
	}{Members: members})
}

type roleBody struct {
	Role string `json:"role"`
}

func (s *accounts) serveChangeRole(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body roleBody
	if !readAccounts(w, r, &body) {
		return
	}
	member, err := s.svc.ChangeRole(r.Context(), p.UserID, r.PathValue("id"), r.PathValue("userId"), body.Role)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, member)
}

func (s *accounts) serveRemoveMember(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if err := s.svc.RemoveMember(r.Context(), p.UserID, r.PathValue("id"), r.PathValue("userId")); err != nil {
		writeAccounts(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *accounts) serveResetLink(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	link, err := s.svc.CreateResetLink(r.Context(), p.UserID, r.PathValue("id"), r.PathValue("userId"), p.Operator)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, struct {
		URL       string `json:"url"`
		ExpiresAt string `json:"expiresAt"`
	}{URL: s.site.AbsoluteURL("/reset/" + link.Code), ExpiresAt: link.ExpiresAt})
}

func (s *accounts) serveSettings(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if p.HouseholdID == "" {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: householdHeader})
		return
	}
	settings, err := s.svc.Settings(r.Context(), p.HouseholdID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

type settingsBody struct {
	RestockMode string `json:"restockMode"`
}

func (s *accounts) servePatchSettings(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body settingsBody
	if !readAccounts(w, r, &body) {
		return
	}
	settings, err := s.svc.UpdateRestock(r.Context(), p.UserID, p.HouseholdID, body.RestockMode)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

type inviteCreateBody struct {
	Email string `json:"email"`
	Role  string `json:"role"`
}

func (s *accounts) serveCreateInvite(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body inviteCreateBody
	if r.ContentLength != 0 || r.Body != nil {
		raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
			return
		}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &body); err != nil {
				writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
				return
			}
		}
	}
	created, err := s.svc.CreateJoinInvite(r.Context(), p.UserID, p.HouseholdID, body.Role)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	created.URL = s.site.AbsoluteURL("/invite/" + created.Code)
	writeJSON(w, http.StatusCreated, created)
}

func (s *accounts) serveListInvites(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	list, err := s.svc.ListInvites(r.Context(), p.UserID, p.HouseholdID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if list == nil {
		list = []auth.InviteSummary{}
	}
	writeJSON(w, http.StatusOK, struct {
		Invites []auth.InviteSummary `json:"invites"`
	}{Invites: list})
}

func (s *accounts) serveRevokeInvite(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if err := s.svc.RevokeInvite(r.Context(), p.UserID, revokeHouseholdID(r, p.HouseholdID), r.PathValue("id"), p.Operator); err != nil {
		writeAccounts(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// revokeHouseholdID is the household a join invite must belong to.
// A header wins over the session's active household. A start_household
// invite ignores this value.
func revokeHouseholdID(r *http.Request, active string) string {
	header := strings.TrimSpace(r.Header.Get(householdHeader))
	if header == "" {
		return active
	}
	if id := canonicalID(header); id != "" {
		return id
	}
	return header
}

type codeBody struct {
	Code string `json:"code"`
}

func (s *accounts) servePreviewInvite(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	var body codeBody
	if !readAccounts(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Code) == "" {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockInviteIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	preview, err := s.svc.PreviewInvite(r.Context(), body.Code)
	if err == nil || countsAttempt(err) {
		_ = s.svc.NoteInviteIP(ip)
	}
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, preview)
}

type acceptBody struct {
	Code      string          `json:"code"`
	Account   *acceptAccount  `json:"account"`
	Household *acceptHouse    `json:"household"`
	Role      json.RawMessage `json:"role"`
}

type acceptAccount struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

type acceptHouse struct {
	Name        string `json:"name"`
	RestockMode string `json:"restockMode"`
}

func (s *accounts) serveAcceptInvite(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	var body acceptBody
	if !readAccounts(w, r, &body) {
		return
	}
	if len(body.Role) > 0 && string(body.Role) != "null" {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: "role"})
		return
	}
	if strings.TrimSpace(body.Code) == "" {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockInviteIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	var name, email, password, house, restock string
	if body.Account != nil {
		name, email, password = body.Account.Name, body.Account.Email, body.Account.Password
	}
	if body.Household != nil {
		house, restock = body.Household.Name, body.Household.RestockMode
	}
	signedIn := ""
	if p, ok := auth.PrincipalFrom(r.Context()); ok && p.Kind == "account" {
		signedIn = p.UserID
	}
	result, err := s.svc.AcceptInvite(r.Context(), signedIn, body.Code, name, email, password, house, restock, sessionKindFor(r))
	if err == nil || countsAttempt(err) {
		_ = s.svc.NoteInviteIP(ip)
	}
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	token := result.Session.Token
	if !expoClient(r) {
		result.Session.Token = ""
	}
	s.setCookie(w, r, token)
	writeJSON(w, http.StatusOK, struct {
		auth.SessionView
		HouseholdID string `json:"householdId"`
		Name        string `json:"name"`
		Role        string `json:"role"`
	}{SessionView: result.Session, HouseholdID: result.HouseholdID, Name: result.Name, Role: result.Role})
}

// rejectOperatorInviteBody rejects a role, unknown fields, and invalid JSON.
// An empty body and {} are the stage-1 request. email, when sent, is ignored.
func rejectOperatorInviteBody(r *http.Request) error {
	if r == nil || r.Body == nil {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation}
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return nil
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	var body struct {
		Email string          `json:"email"`
		Role  json.RawMessage `json:"role"`
	}
	if err := dec.Decode(&body); err != nil {
		return &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation}
	}
	var extra struct{}
	if err := dec.Decode(&extra); err != io.EOF {
		return &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation}
	}
	if len(body.Role) > 0 {
		return &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: "role"}
	}
	return nil
}

func (s *accounts) serveOperatorInvite(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if err := rejectOperatorInviteBody(r); err != nil {
		writeAccounts(w, r, err)
		return
	}
	created, err := s.svc.CreateStartInvite(r.Context(), p.UserID, p.Operator)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	created.URL = s.site.AbsoluteURL("/invite/" + created.Code)
	writeJSON(w, http.StatusCreated, created)
}

func (s *accounts) serveStartPairing(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	code, err := s.svc.StartPairing(r.Context(), p.UserID, p.HouseholdID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, code)
}

func (s *accounts) servePairingStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	status, err := s.svc.PairingStatus(r.Context(), p.UserID, p.HouseholdID, r.PathValue("id"))
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

type completePairBody struct {
	Code  string `json:"code"`
	Label string `json:"label"`
	Hub   *struct {
		Kind    string `json:"kind"`
		Version string `json:"version"`
		BootID  string `json:"bootId"`
	} `json:"hub"`
}

func (s *accounts) serveCompletePairing(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	var body completePairBody
	if !readAccounts(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Code) == "" {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockPairIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	var hubKind, hubVersion, bootID string
	if body.Hub != nil {
		hubKind, hubVersion, bootID = body.Hub.Kind, body.Hub.Version, body.Hub.BootID
	}
	paired, err := s.svc.CompletePairing(r.Context(), body.Code, body.Label, hubKind, hubVersion, bootID)
	if err == nil || countsAttempt(err) {
		_ = s.svc.NotePairIP(ip)
	}
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	resp := struct {
		DeviceID         string `json:"deviceId"`
		Label            string `json:"label,omitempty"`
		Token            string `json:"token"`
		HouseholdName    string `json:"householdName,omitempty"`
		Config           any    `json:"config,omitempty"`
		HeartbeatSeconds int    `json:"heartbeatSeconds,omitempty"`
	}{DeviceID: paired.DeviceID, Label: paired.Label, Token: paired.Token}
	if name, err := s.svc.HouseholdName(r.Context(), paired.HouseholdID); err == nil {
		resp.HouseholdName = name
	}
	if paired.Hub {
		cfg, err := s.svc.HubConfigForDevice(r.Context(), paired.HouseholdID, paired.DeviceID, s.stockIn, s.stockOut)
		if err != nil {
			writeAccounts(w, r, err)
			return
		}
		resp.Config = cfg
		resp.HeartbeatSeconds = 60
	}
	writeJSON(w, http.StatusCreated, resp)
}

func (s *accounts) deviceHubConfig(ctx context.Context, householdID, deviceID string) auth.DeviceHubConfig {
	cfg, err := s.svc.HubConfigForDevice(ctx, householdID, deviceID, s.stockIn, s.stockOut)
	if err != nil {
		return auth.DeviceHubConfig{}
	}
	return cfg
}

func (s *accounts) hubConfigLegacy() auth.DeviceHubConfig {
	var cfg auth.DeviceHubConfig
	cfg.ControlBarcodes.StockIn = s.stockIn
	cfg.ControlBarcodes.StockOut = s.stockOut
	if cfg.ControlBarcodes.StockIn == "" {
		cfg.ControlBarcodes.StockIn = defaultStockInBarcode
	}
	if cfg.ControlBarcodes.StockOut == "" {
		cfg.ControlBarcodes.StockOut = defaultStockOutBarcode
	}
	cfg.IdleSeconds = int(scannerIdleTimeout.Seconds())
	cfg.DefaultDirection = "stock_out"
	cfg.InactivityRevertSeconds = int(scannerIdleTimeout.Seconds())
	cfg.CommitMode = "queue"
	cfg.ConfigVersion = 1
	return cfg
}

func (s *accounts) serveListDevices(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	list, err := s.svc.ListDevices(r.Context(), p.UserID, p.HouseholdID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if list == nil {
		list = []auth.DeviceView{}
	}
	since := strings.TrimSpace(r.URL.Query().Get("since"))
	if since == "" {
		writeJSON(w, http.StatusOK, struct {
			Devices []auth.DeviceView `json:"devices"`
		}{Devices: list})
		return
	}
	out, err := changes.Compare(r.Context(), s.db(), p.HouseholdID, changes.ScopeDevices, since)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if !out.Changed {
		writeJSON(w, http.StatusOK, struct {
			Cursor  string `json:"cursor"`
			Changed bool   `json:"changed"`
		}{Cursor: out.Cursor, Changed: false})
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Cursor  string            `json:"cursor"`
		Changed bool              `json:"changed"`
		Devices []auth.DeviceView `json:"devices"`
	}{Cursor: out.Cursor, Changed: true, Devices: list})
}

func (s *accounts) servePatchDevice(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body struct {
		Label                   *string `json:"label"`
		Name                    *string `json:"name"`
		DefaultDirection        *string `json:"defaultDirection"`
		InactivityRevertSeconds *int    `json:"inactivityRevertSeconds"`
		CommitMode              *string `json:"commitMode"`
	}
	if !readAccounts(w, r, &body) {
		return
	}
	if body.Label == nil && body.Name != nil && strings.TrimSpace(*body.Name) != "" {
		body.Label = body.Name
	}
	device, err := s.svc.UpdateDevice(r.Context(), p.UserID, p.HouseholdID, r.PathValue("id"), auth.UpdateDevicePatch{
		Label:                   body.Label,
		DefaultDirection:        body.DefaultDirection,
		InactivityRevertSeconds: body.InactivityRevertSeconds,
		CommitMode:              body.CommitMode,
	})
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, device)
}

func (s *accounts) serveRevokeDevice(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if err := s.svc.RevokeDevice(r.Context(), p.UserID, p.HouseholdID, r.PathValue("id")); err != nil {
		writeAccounts(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *accounts) devicePrincipal(w http.ResponseWriter, r *http.Request) (auth.Principal, bool) {
	if s.unavailable(w, r) {
		return auth.Principal{}, false
	}
	p, ok := auth.PrincipalFrom(r.Context())
	if !ok || p.Kind != "device" {
		writeAccounts(w, r, unauthorizedSentinel())
		return auth.Principal{}, false
	}
	return p, true
}

func (s *accounts) serveDeviceScans(w http.ResponseWriter, r *http.Request) {
	p, ok := s.devicePrincipal(w, r)
	if !ok {
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, deviceScanLimit+1))
	if err != nil {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	if len(body) > deviceScanLimit {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeTooLarge, Message: auth.SentenceTooLarge})
		return
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(body, &raw); err != nil {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	_, hasScans := raw["scans"]
	_, hasID := raw["id"]
	if hasScans && hasID {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	if hasScans {
		var batch struct {
			Scans []struct {
				ID        string          `json:"id"`
				Barcode   string          `json:"barcode"`
				ScannedAt json.RawMessage `json:"scannedAt"`
				Direction *string         `json:"direction"`
				UnitCount int             `json:"unitCount"`
				AgeMs     *int64          `json:"ageMs"`
				BootID    string          `json:"bootId"`
			} `json:"scans"`
			DroppedCount int `json:"droppedCount"`
		}
		if err := json.Unmarshal(body, &batch); err != nil || batch.DroppedCount < 0 {
			writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
			return
		}
		items := make([]auth.ScanInput, 0, len(batch.Scans))
		for _, item := range batch.Scans {
			items = append(items, scanInputFrom(item.ID, item.Barcode, item.ScannedAt, item.Direction, item.UnitCount, false, item.AgeMs, item.BootID))
		}
		results, err := s.svc.IngestScans(r.Context(), p, items, batch.DroppedCount)
		if err != nil {
			writeAccounts(w, r, err)
			return
		}
		if results == nil {
			results = []auth.ScanResult{}
		}
		writeJSON(w, http.StatusOK, struct {
			Results []auth.ScanResult    `json:"results"`
			Config  auth.DeviceHubConfig `json:"config"`
		}{Results: results, Config: s.deviceHubConfig(r.Context(), p.HouseholdID, p.DeviceID)})
		return
	}
	var one struct {
		ID        string          `json:"id"`
		Barcode   string          `json:"barcode"`
		ScannedAt json.RawMessage `json:"scannedAt"`
		Direction *string         `json:"direction"`
		UnitCount int             `json:"unitCount"`
		Heartbeat bool            `json:"heartbeat"`
		AgeMs     *int64          `json:"ageMs"`
		BootID    string          `json:"bootId"`
	}
	if err := json.Unmarshal(body, &one); err != nil {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	item := scanInputFrom(one.ID, one.Barcode, one.ScannedAt, one.Direction, one.UnitCount, one.Heartbeat, one.AgeMs, one.BootID)
	if rejectSingleScan(item) {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	results, err := s.svc.IngestScans(r.Context(), p, []auth.ScanInput{item}, 0)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if len(results) == 0 {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	if results[0].Status == "rejected" {
		msg := auth.SentenceValidation
		if results[0].Message != "" {
			msg = results[0].Message
		}
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: msg})
		return
	}
	if results[0].Status == "conflict" {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeConflict, Message: "scan id already used with different payload"})
		return
	}
	status := results[0].Status
	if status == "created" {
		status = "accepted"
	}
	out := results[0]
	out.Status = status
	writeJSON(w, http.StatusOK, out)
}

func scanInputFrom(id, barcode string, scannedAt json.RawMessage, direction *string, unit int, heartbeat bool, age *int64, bootID string) auth.ScanInput {
	item := auth.ScanInput{
		ID: id, Barcode: barcode, UnitCount: unit, Heartbeat: heartbeat,
		HasBarcode: scan.TrimASCII(barcode) != "", AgeMs: age, BootID: bootID,
	}
	if direction != nil {
		item.Direction = *direction
	}
	if len(scannedAt) == 0 || string(scannedAt) == "null" {
		return item
	}
	var text string
	if err := json.Unmarshal(scannedAt, &text); err != nil {
		item.ScannedAtInvalid = true
		return item
	}
	at, err := time.Parse(time.RFC3339Nano, text)
	if err != nil {
		item.ScannedAtInvalid = true
		return item
	}
	item.HasScannedAt = true
	item.ScannedAt = at
	return item
}

func rejectSingleScan(item auth.ScanInput) bool {
	if item.ID == "" || item.ScannedAtInvalid {
		return true
	}
	if item.Heartbeat && !item.HasBarcode {
		return false
	}
	if !item.HasBarcode {
		return true
	}
	barcode := scan.TrimASCII(item.Barcode)
	if barcode == "" || len(barcode) > 64 || !printableScan(barcode) || scan.LooksLikePairingCode(item.Barcode) || !scan.IsProductBarcode(barcode) {
		return true
	}
	if item.Direction != "" && item.Direction != "stock_in" && item.Direction != "stock_out" {
		return true
	}
	if item.UnitCount < 0 || item.UnitCount > 999 {
		return true
	}
	return false
}

func printableScan(value string) bool {
	for i := 0; i < len(value); i++ {
		if value[i] < 0x21 || value[i] > 0x7E {
			return false
		}
	}
	return true
}

type heartbeatBody struct {
	Version      string                       `json:"version"`
	BootID       string                       `json:"bootId"`
	UptimeS      int                          `json:"uptimeS"`
	Queued       int                          `json:"queued"`
	DroppedCount int                          `json:"droppedCount"`
	ClockSynced  bool                         `json:"clockSynced"`
	Rollback     bool                         `json:"rollback"`
	BatteryPct   *int                         `json:"batteryPct"`
	Charging     *bool                        `json:"charging"`
	Diagnostics  []auth.DeviceDiagnosticInput `json:"diagnostics"`
}

func (s *accounts) serveHeartbeat(w http.ResponseWriter, r *http.Request) {
	p, ok := s.devicePrincipal(w, r)
	if !ok {
		return
	}
	var body heartbeatBody
	if !readAccounts(w, r, &body) {
		return
	}
	if err := s.svc.ReceiveDeviceDiagnostics(r.Context(), p, body.Diagnostics); err != nil {
		writeAccounts(w, r, err)
		return
	}
	rotate, err := s.svc.Heartbeat(r.Context(), p, auth.Heartbeat{
		Version: body.Version, BootID: body.BootID, UptimeS: body.UptimeS,
		Queued: body.Queued, Dropped: body.DroppedCount, ClockSynced: body.ClockSynced,
		Rollback: body.Rollback, BatteryPct: body.BatteryPct, Charging: body.Charging,
	})
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		ServerTime          string               `json:"serverTime"`
		Config              auth.DeviceHubConfig `json:"config"`
		HeartbeatSeconds    int                  `json:"heartbeatSeconds"`
		RotateToken         bool                 `json:"rotateToken"`
		DiagnosticsAccepted bool                 `json:"diagnosticsAccepted"`
	}{
		ServerTime:          s.svc.Now().UTC().Format("2006-01-02T15:04:05Z"),
		Config:              s.deviceHubConfig(r.Context(), p.HouseholdID, p.DeviceID),
		HeartbeatSeconds:    60,
		RotateToken:         rotate,
		DiagnosticsAccepted: true,
	})
}

func (s *accounts) serveRotateToken(w http.ResponseWriter, r *http.Request) {
	if s.unavailable(w, r) {
		return
	}
	token := bearerToken(r)
	next, err := s.svc.RotateDeviceToken(r.Context(), token)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Token      string `json:"token"`
		GraceUntil string `json:"graceUntil,omitempty"`
	}{Token: next.Token, GraceUntil: next.GraceUntil})
}

func (s *accounts) serveOperatorHouseholds(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	if !p.Operator {
		writeAccounts(w, r, auth.OperatorForbidden())
		return
	}
	list, err := s.svc.ListAllHouseholdsForOperator(r.Context())
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if list == nil {
		list = []auth.OperatorHouseholdSummary{}
	}
	writeJSON(w, http.StatusOK, struct {
		Households []auth.OperatorHouseholdSummary `json:"households"`
	}{Households: list})
}

func (s *accounts) serveOperatorAlerts(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	list, err := s.svc.ListOperatorAlerts(r.Context(), p.UserID)
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if list == nil {
		list = []auth.OperatorAlert{}
	}
	writeJSON(w, http.StatusOK, struct {
		Alerts []auth.OperatorAlert `json:"alerts"`
	}{Alerts: list})
}

func (s *accounts) serveDeleteAccount(w http.ResponseWriter, r *http.Request) {
	p, ok := s.account(w, r)
	if !ok {
		return
	}
	var body confirmBody
	if !readAccounts(w, r, &body) {
		return
	}
	if err := s.svc.DeleteAccount(r.Context(), p.UserID, body.Confirmation); err != nil {
		writeAccounts(w, r, err)
		return
	}
	if token := presentedToken(r, s.site); token != "" {
		_ = s.svc.RevokeSession(r.Context(), token)
	}
	s.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *accounts) serveSetupPage(w http.ResponseWriter, r *http.Request, next http.Handler) {
	if err := s.svc.Ensure(r.Context()); err != nil {
		writeAccounts(w, r, err)
		return
	}
	has, err := s.svc.HasAccount(r.Context())
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	mode, valid, err := s.svc.ActiveSetupMode(r.Context())
	if err != nil {
		writeAccounts(w, r, err)
		return
	}
	if has && !(valid && mode == "recover") {
		if s.site.AppBaseURL != "" {
			http.Redirect(w, r, s.site.AppBaseURL, http.StatusFound)
			return
		}
		writeAccounts(w, r, &auth.Error{Code: auth.CodeNotFound, Message: auth.SentenceNotFound})
		return
	}
	next.ServeHTTP(w, r)
}

type setupBody struct {
	SetupCode   string `json:"setupCode"`
	Name        string `json:"name"`
	Email       string `json:"email"`
	Password    string `json:"password"`
	NewPassword string `json:"newPassword"`
}

func (s *accounts) serveSetupPost(w http.ResponseWriter, r *http.Request) {
	var body setupBody
	if !readAccounts(w, r, &body) {
		return
	}
	recover := body.NewPassword != ""
	if body.SetupCode == "" || body.Email == "" || (recover && (body.Password != "" || strings.TrimSpace(body.Name) != "")) || (!recover && (body.Password == "" || strings.TrimSpace(body.Name) == "")) {
		writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
		return
	}
	ip := accountsClientIP(r)
	if err := s.svc.BlockLoginIP(ip); err != nil {
		writeAccounts(w, r, err)
		return
	}
	err := s.svc.RedeemSetup(r.Context(), body.SetupCode, body.Name, body.Email, body.Password, body.NewPassword)
	if err != nil {
		var ae *auth.Error
		if errors.As(err, &ae) && ae.Code == auth.CodeNotFound {
			_ = s.svc.FailLoginIP(ip)
		}
		writeAccounts(w, r, err)
		return
	}
	s.svc.ClearLogin(ip, "")
	writeJSON(w, http.StatusOK, struct{}{})
}

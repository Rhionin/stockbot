package server

import (
	"net/http"
	"strings"

	"github.com/Rhionin/stockbot/internal/api"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/changes"
)

type idPath struct {
	ID string `json:"id"`
}

type memberPath struct {
	ID     string `json:"id"`
	UserID string `json:"userId"`
}

type devicePatchBody struct {
	Label                   *string `json:"label"`
	Name                    *string `json:"name"`
	DefaultDirection        *string `json:"defaultDirection"`
	InactivityRevertSeconds *int    `json:"inactivityRevertSeconds"`
	CommitMode              *string `json:"commitMode"`
}

type deviceListBody struct {
	Devices []auth.DeviceView `json:"devices"`
}

type deviceChangesBody struct {
	Cursor  string            `json:"cursor"`
	Changed bool              `json:"changed"`
	Devices []auth.DeviceView `json:"devices,omitzero"`
}

func (s *accounts) registerHouseholdRoutes(apiMux *http.ServeMux) {
	apiMux.HandleFunc("POST /api/auth/session/household", accountJSON(s, s.switchHousehold))
	apiMux.HandleFunc("GET /api/households", accountJSON(s, s.listHouseholds))
	apiMux.HandleFunc("POST /api/households", accountJSON(s, s.createHousehold))
	apiMux.HandleFunc("GET /api/households/{id}", accountJSON(s, s.getHousehold))
	apiMux.HandleFunc("PATCH /api/households/{id}", accountJSON(s, s.renameHousehold))
	apiMux.HandleFunc("DELETE /api/households/{id}", accountJSON(s, s.deleteHousehold))
	apiMux.HandleFunc("POST /api/households/{id}/restore", accountJSON(s, s.restoreHousehold))
	apiMux.HandleFunc("GET /api/households/{id}/members", accountJSON(s, s.listMembers))
	apiMux.HandleFunc("PATCH /api/households/{id}/members/{userId}", accountJSON(s, s.changeRole))
	apiMux.HandleFunc("DELETE /api/households/{id}/members/{userId}", accountJSON(s, s.removeMember))
	apiMux.HandleFunc("POST /api/households/{id}/members/{userId}/reset-link", accountJSON(s, s.resetLink))
	apiMux.HandleFunc("GET /api/household/settings", accountJSON(s, s.settings))
	apiMux.HandleFunc("PATCH /api/household/settings", accountJSON(s, s.patchSettings))
	apiMux.HandleFunc("POST /api/invites", accountJSONOptional(s, s.createInvite))
	apiMux.HandleFunc("GET /api/invites", accountJSON(s, s.listInvites))
	apiMux.HandleFunc("POST /api/invites/{id}/revoke", accountJSON(s, s.revokeInvite))
	apiMux.HandleFunc("POST /api/operator/household-invites", accountJSON(s, s.operatorInvite))
	apiMux.HandleFunc("GET /api/operator/alerts", accountJSON(s, s.operatorAlerts))
	apiMux.HandleFunc("GET /api/operator/households", accountJSON(s, s.operatorHouseholds))
	apiMux.HandleFunc("POST /api/devices/pair", accountJSON(s, s.startPairing))
	apiMux.HandleFunc("GET /api/devices/pair/{id}", accountJSON(s, s.pairingStatus))
	apiMux.HandleFunc("GET /api/devices", accountJSON(s, s.listDevices))
	apiMux.HandleFunc("PATCH /api/devices/{id}", accountJSON(s, s.patchDevice))
	apiMux.HandleFunc("DELETE /api/devices/{id}", accountJSON(s, s.revokeDevice))
}

func (s *accounts) switchHousehold(req Request[api.SwitchHouseholdRequest, noBody], _ auth.Principal) (auth.SessionView, error) {
	return s.svc.SwitchHousehold(req.Context, presentedToken(req.RawRequest, s.site), req.Body.HouseholdID)
}

func (s *accounts) listHouseholds(req Request[noBody, noBody], p auth.Principal) (any, error) {
	list, err := s.svc.ListHouseholds(req.Context, p.UserID)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []auth.SessionHousehold{}
	}
	return api.HouseholdListResponse{Households: list}, nil
}

func (s *accounts) createHousehold(req Request[api.CreateHouseholdRequest, noBody], p auth.Principal) (any, error) {
	r := req.RawRequest
	ip := accountsClientIP(r)
	if err := s.svc.BlockInviteIP(ip); err != nil {
		return nil, err
	}
	body := req.Body
	detail, err := s.svc.CreateHousehold(req.Context, p.UserID, presentedToken(r, s.site), body.Name, body.RestockMode, body.InviteCode)
	if err == nil || countsAttempt(err) {
		_ = s.svc.NoteInviteIP(ip)
	}
	if err != nil {
		return nil, err
	}
	return Created{Value: api.CreateHouseholdResponse{ID: detail.ID, Name: detail.Name, Role: string(api.RoleOwner)}}, nil
}

func (s *accounts) getHousehold(req Request[noBody, idPath], p auth.Principal) (auth.HouseholdDetail, error) {
	return s.svc.GetHousehold(req.Context, p.UserID, req.PathParams.ID)
}

func (s *accounts) renameHousehold(req Request[api.RenameHouseholdRequest, idPath], p auth.Principal) (auth.HouseholdDetail, error) {
	return s.svc.RenameHousehold(req.Context, p.UserID, req.PathParams.ID, req.Body.Name)
}

func (s *accounts) deleteHousehold(req Request[api.DeleteHouseholdRequest, idPath], p auth.Principal) (api.HouseholdDeletedResponse, error) {
	detail, err := s.svc.DeleteHousehold(req.Context, p.UserID, req.PathParams.ID, req.Body.Confirmation)
	if err != nil {
		return api.HouseholdDeletedResponse{}, err
	}
	return api.HouseholdDeletedResponse{Household: detail.Household, Message: detail.Message}, nil
}

func (s *accounts) restoreHousehold(req Request[noBody, idPath], p auth.Principal) (auth.HouseholdDetail, error) {
	return s.svc.RestoreHousehold(req.Context, p.UserID, req.PathParams.ID)
}

func (s *accounts) listMembers(req Request[noBody, idPath], p auth.Principal) (any, error) {
	members, err := s.svc.ListMembers(req.Context, p.UserID, req.PathParams.ID)
	if err != nil {
		return nil, err
	}
	if members == nil {
		members = []auth.Member{}
	}
	return api.MemberListResponse{Members: members}, nil
}

func (s *accounts) changeRole(req Request[api.ChangeRoleRequest, memberPath], p auth.Principal) (auth.Member, error) {
	return s.svc.ChangeRole(req.Context, p.UserID, req.PathParams.ID, req.PathParams.UserID, req.Body.Role)
}

func (s *accounts) removeMember(req Request[noBody, memberPath], p auth.Principal) (NoContent, error) {
	return NoContent{}, s.svc.RemoveMember(req.Context, p.UserID, req.PathParams.ID, req.PathParams.UserID)
}

func (s *accounts) resetLink(req Request[noBody, memberPath], p auth.Principal) (any, error) {
	link, err := s.svc.CreateResetLink(req.Context, p.UserID, req.PathParams.ID, req.PathParams.UserID, p.Operator)
	if err != nil {
		return nil, err
	}
	return Created{Value: api.ResetLinkCreated{URL: s.site.AbsoluteURL("/reset/" + link.Code), ExpiresAt: link.ExpiresAt}}, nil
}

func (s *accounts) settings(req Request[noBody, noBody], p auth.Principal) (auth.HouseholdSettings, error) {
	if p.HouseholdID == "" {
		return auth.HouseholdSettings{}, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: householdHeader}
	}
	return s.svc.Settings(req.Context, p.HouseholdID)
}

func (s *accounts) patchSettings(req Request[settingsBody, noBody], p auth.Principal) (auth.HouseholdSettings, error) {
	return s.svc.UpdateRestock(req.Context, p.UserID, p.HouseholdID, req.Body.RestockMode)
}

func (s *accounts) createInvite(req Request[api.InviteCreateRequest, noBody], p auth.Principal) (any, error) {
	created, err := s.svc.CreateJoinInvite(req.Context, p.UserID, p.HouseholdID, req.Body.Role)
	if err != nil {
		return nil, err
	}
	created.URL = s.site.AbsoluteURL("/invite/" + created.Code)
	return Created{Value: created}, nil
}

func (s *accounts) listInvites(req Request[noBody, noBody], p auth.Principal) (any, error) {
	list, err := s.svc.ListInvites(req.Context, p.UserID, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []auth.InviteSummary{}
	}
	return api.InviteListResponse{Invites: list}, nil
}

func (s *accounts) revokeInvite(req Request[noBody, idPath], p auth.Principal) (NoContent, error) {
	return NoContent{}, s.svc.RevokeInvite(req.Context, p.UserID, revokeHouseholdID(req.RawRequest, p.HouseholdID), req.PathParams.ID, p.Operator)
}

func (s *accounts) operatorInvite(req Request[noBody, noBody], p auth.Principal) (any, error) {
	if err := rejectOperatorInviteBody(req.RawRequest); err != nil {
		return nil, err
	}
	created, err := s.svc.CreateStartInvite(req.Context, p.UserID, p.Operator)
	if err != nil {
		return nil, err
	}
	created.URL = s.site.AbsoluteURL("/invite/" + created.Code)
	return Created{Value: created}, nil
}

func (s *accounts) operatorHouseholds(req Request[noBody, noBody], p auth.Principal) (any, error) {
	if !p.Operator {
		return nil, auth.OperatorForbidden()
	}
	list, err := s.svc.ListAllHouseholdsForOperator(req.Context)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []auth.OperatorHouseholdSummary{}
	}
	return struct {
		Households []auth.OperatorHouseholdSummary `json:"households"`
	}{Households: list}, nil
}

func (s *accounts) operatorAlerts(req Request[noBody, noBody], p auth.Principal) (any, error) {
	list, err := s.svc.ListOperatorAlerts(req.Context, p.UserID)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []auth.OperatorAlert{}
	}
	return struct {
		Alerts []auth.OperatorAlert `json:"alerts"`
	}{Alerts: list}, nil
}

func (s *accounts) startPairing(req Request[noBody, noBody], p auth.Principal) (any, error) {
	code, err := s.svc.StartPairing(req.Context, p.UserID, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	return Created{Value: code}, nil
}

func (s *accounts) pairingStatus(req Request[noBody, idPath], p auth.Principal) (any, error) {
	return s.svc.PairingStatus(req.Context, p.UserID, p.HouseholdID, req.PathParams.ID)
}

func (s *accounts) listDevices(req Request[noBody, noBody], p auth.Principal) (any, error) {
	list, err := s.svc.ListDevices(req.Context, p.UserID, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []auth.DeviceView{}
	}
	since := strings.TrimSpace(req.RawRequest.URL.Query().Get("since"))
	if since == "" {
		return deviceListBody{Devices: list}, nil
	}
	out, err := changes.Compare(req.Context, s.db(), p.HouseholdID, changes.ScopeDevices, since)
	if err != nil {
		return nil, err
	}
	if !out.Changed {
		return NoStoreJSON{Value: deviceChangesBody{Cursor: out.Cursor}}, nil
	}
	return NoStoreJSON{Value: deviceChangesBody{Cursor: out.Cursor, Changed: true, Devices: list}}, nil
}

func (s *accounts) patchDevice(req Request[devicePatchBody, idPath], p auth.Principal) (auth.DeviceView, error) {
	body := req.Body
	if body.Label == nil && body.Name != nil && strings.TrimSpace(*body.Name) != "" {
		body.Label = body.Name
	}
	return s.svc.UpdateDevice(req.Context, p.UserID, p.HouseholdID, req.PathParams.ID, auth.UpdateDevicePatch{
		Label:                   body.Label,
		DefaultDirection:        body.DefaultDirection,
		InactivityRevertSeconds: body.InactivityRevertSeconds,
		CommitMode:              body.CommitMode,
	})
}

func (s *accounts) revokeDevice(req Request[noBody, idPath], p auth.Principal) (NoContent, error) {
	return NoContent{}, s.svc.RevokeDevice(req.Context, p.UserID, p.HouseholdID, req.PathParams.ID)
}

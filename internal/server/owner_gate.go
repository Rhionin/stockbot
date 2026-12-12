package server

import (
	"context"
	"net/http"
	"net/url"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type ownerVerdict int

const (
	verdictOwner ownerVerdict = iota
	verdictNotAccount
	verdictNotMember
	verdictDeniedRole
)

func householdOwnerVerdict(ctx context.Context, authSvc *auth.Service, householdID string) (ownerVerdict, tenant.Scope, auth.Principal, error) {
	p, ok := auth.PrincipalFrom(ctx)
	if !ok || p.Kind != "account" {
		return verdictNotAccount, tenant.Scope{}, p, nil
	}
	scope, deniedRole, notMember, err := auth.HouseholdOwnerScope(ctx, authSvc, householdID)
	if err != nil {
		return verdictNotAccount, tenant.Scope{}, p, err
	}
	if notMember {
		return verdictNotMember, tenant.Scope{}, p, nil
	}
	if deniedRole {
		return verdictDeniedRole, tenant.Scope{}, p, nil
	}
	return verdictOwner, scope, p, nil
}

// viewerIsHouseholdOwner reports whether the caller is an account owner of the
// household. A nil authSvc is the test harness and counts as an owner, as in
// ProvidersHandler.requireOwner.
func viewerIsHouseholdOwner(ctx context.Context, authSvc *auth.Service, householdID string) (bool, error) {
	if authSvc == nil {
		return true, nil
	}
	verdict, _, _, err := householdOwnerVerdict(ctx, authSvc, householdID)
	if err != nil {
		return false, err
	}
	return verdict == verdictOwner, nil
}

func requireHouseholdOwner(ctx context.Context, authSvc *auth.Service, householdID string) (tenant.Scope, auth.Principal, error) {
	verdict, scope, p, err := householdOwnerVerdict(ctx, authSvc, householdID)
	if err != nil {
		return tenant.Scope{}, auth.Principal{}, InternalError(err)
	}
	switch verdict {
	case verdictNotAccount:
		return tenant.Scope{}, auth.Principal{}, Unauthorized()
	case verdictNotMember:
		return tenant.Scope{}, auth.Principal{}, NotFound(auth.SentenceNotFound)
	case verdictDeniedRole:
		return tenant.Scope{}, auth.Principal{}, &HTTPError{
			Code: http.StatusForbidden, Message: auth.SentenceForbidden, ErrorCode: "forbidden_role",
		}
	}
	if authSvc != nil {
		role, _, memberOK, err := auth.ResolveMembership(ctx, authSvc, p.UserID, householdID)
		if err != nil {
			return tenant.Scope{}, auth.Principal{}, InternalError(err)
		}
		if memberOK {
			p.Role = role
		}
	}
	return scope, p, nil
}

func (h *ProvidersHandler) requireOwner(ctx context.Context) (tenant.Scope, auth.Principal, error) {
	scope, err := requestScope(ctx)
	if err != nil {
		return tenant.Scope{}, auth.Principal{}, InternalError(err)
	}
	if h.Auth == nil {
		// Nil Auth is test-harness only; production always wires WithAccounts (cmd/server/main.go:349-350).
		return scope, auth.Principal{}, nil
	}
	return requireHouseholdOwner(ctx, h.Auth, scope.HouseholdID())
}

func (h *ProvidersHandler) providerCallbackReturnPath(ctx context.Context, scope tenant.Scope, providerID string) string {
	returnPath := "/shopping"
	if h.ConnectionDir != nil {
		if pending, _ := h.ConnectionDir.Read(ctx, scope, providerID); pending != nil && pending.AuthReturn == "household" {
			returnPath = "/household"
		}
	}
	return returnPath
}

func providerCallbackOutcomeLocation(returnPath, providerID, outcome string) string {
	return returnPath + "?" + providerID + "=" + url.QueryEscape(outcome)
}

func (h *ProvidersHandler) callbackForbiddenRole(ctx context.Context, scope tenant.Scope, providerID string) (SeeOther, bool, error) {
	if h.Auth == nil {
		return SeeOther{}, false, nil
	}
	_, deniedRole, notMember, err := auth.HouseholdOwnerScope(ctx, h.Auth, scope.HouseholdID())
	if err != nil {
		return SeeOther{}, false, InternalError(err)
	}
	if notMember {
		return SeeOther{}, false, NotFound(auth.SentenceNotFound)
	}
	if !deniedRole {
		return SeeOther{}, false, nil
	}
	returnPath := h.providerCallbackReturnPath(ctx, scope, providerID)
	if h.ConnectionDir != nil {
		if err := h.ConnectionDir.DiscardAuthState(ctx, scope, providerID); err != nil {
			return SeeOther{}, false, InternalError(err)
		}
	}
	return SeeOther{Location: providerCallbackOutcomeLocation(returnPath, providerID, "not_allowed")}, true, nil
}

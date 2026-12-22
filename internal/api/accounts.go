package api

import "github.com/Rhionin/stockbot/internal/auth"

// HouseholdRole is a member's role in one household.
type HouseholdRole string

const (
	RoleOwner  HouseholdRole = "owner"
	RoleMember HouseholdRole = "member"
)

// SessionKind says whether the session belongs to a signed-in account.
type SessionKind string

const (
	SessionSignedOut SessionKind = "signed_out"
	SessionAccount   SessionKind = "account"
)

// LoginRequest is POST /api/auth/login.
type LoginRequest struct {
	Email    string `json:"email,omitempty"`
	Password string `json:"password,omitempty"`
}

// SwitchHouseholdRequest is POST /api/auth/session/household.
type SwitchHouseholdRequest struct {
	HouseholdID string `json:"householdId"`
}

// ResetPasswordRequest is the reset-link redemption body.
type ResetPasswordRequest struct {
	Code     string `json:"code"`
	Password string `json:"password"`
}

// ResetLinkCreated answers POST /api/households/{id}/members/{userId}/reset-link.
type ResetLinkCreated struct {
	URL       string `json:"url"`
	ExpiresAt string `json:"expiresAt"`
}

// CreateHouseholdRequest is POST /api/households.
type CreateHouseholdRequest struct {
	Name        string `json:"name"`
	RestockMode string `json:"restockMode,omitempty" tstype:"RestockMode"`
	// InviteCode: stage 1 requires a start_household code. Later stages may omit it.
	InviteCode string `json:"inviteCode,omitempty"`
}

// CreateHouseholdResponse answers POST /api/households.
type CreateHouseholdResponse struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role string `json:"role" tstype:"'owner'"`
}

// RenameHouseholdRequest is PATCH /api/households/{id}.
type RenameHouseholdRequest struct {
	Name string `json:"name"`
}

// DeleteHouseholdRequest is DELETE /api/households/{id}.
type DeleteHouseholdRequest struct {
	Confirmation string `json:"confirmation"`
}

// HouseholdDeletedResponse is the household after a delete, with the notice
// about the restore window.
type HouseholdDeletedResponse struct {
	auth.Household `json:",inline"`
	Message        string `json:"message" tstype:"'Your household will be permanently deleted after 30 days. Backup copies are cleared within two weeks after that.'"`
}

// HouseholdListResponse answers GET /api/households.
type HouseholdListResponse struct {
	Households []auth.SessionHousehold `json:"households"`
}

// MemberListResponse answers GET /api/households/{id}/members.
type MemberListResponse struct {
	Members []auth.Member `json:"members"`
}

// ChangeRoleRequest is PATCH /api/households/{id}/members/{userId}.
type ChangeRoleRequest struct {
	Role string `json:"role" tstype:"HouseholdRole"`
}

// InviteCreateRequest is POST /api/invites.
type InviteCreateRequest struct {
	Email string `json:"email,omitempty"`
	// Role is stored at create. Omit for member. Only an owner may send owner.
	Role string `json:"role,omitempty" tstype:"HouseholdRole"`
}

// InviteListResponse answers GET /api/invites.
type InviteListResponse struct {
	Invites []auth.InviteSummary `json:"invites"`
}

// AcceptInviteAccount is the account an invite creates.
type AcceptInviteAccount struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

// AcceptInviteHousehold is the household a start_household invite creates.
type AcceptInviteHousehold struct {
	Name        string `json:"name"`
	RestockMode string `json:"restockMode,omitempty" tstype:"RestockMode"`
}

// AcceptInviteRequest is POST /api/invites/accept. It has no role: the role
// was stored when the invite was created.
type AcceptInviteRequest struct {
	Code      string                 `json:"code"`
	Account   *AcceptInviteAccount   `json:"account,omitempty"`
	Household *AcceptInviteHousehold `json:"household,omitempty"`
}

// AcceptInviteResponse is the login payload plus the household the invite
// joined. token is set only when account was sent.
type AcceptInviteResponse struct {
	auth.SessionView `json:",inline"`
	HouseholdID      string `json:"householdId"`
	Name             string `json:"name"`
	// Role echoes the role stored on the invite. Accept cannot choose or raise it.
	Role string `json:"role" tstype:"HouseholdRole"`
}

// DeleteAccountRequest is DELETE /api/me.
type DeleteAccountRequest struct {
	Confirmation string `json:"confirmation"`
}

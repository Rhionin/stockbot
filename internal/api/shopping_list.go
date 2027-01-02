package api

import (
	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/supply"
)

// ShoppingListPlanBasis is read-time planner numbers for one line.
type ShoppingListPlanBasis struct {
	OnHand       int                `json:"onHand"`
	OnHandAmount *float64           `json:"onHandAmount,omitempty"`
	Unit         string             `json:"unit,omitempty" tstype:"'g' | 'ml'"`
	Target       ShoppingPlanTarget `json:"target" tstype:"{ kind: 'amount'; value: number } | { kind: 'months'; value: number; par: number; units?: number } | { kind: 'group_amount'; goal: number; unit: 'g' | 'ml' } | { kind: 'none' }"`
	RatePerMonth *float64           `json:"ratePerMonth,omitempty"`
	Replacing    *int               `json:"replacing,omitempty"`
	Short        int                `json:"short"`
}

// ListLineChangeResponse is the wire shape for lastChange.
type ListLineChangeResponse struct {
	Effect           shopping.Effect `json:"effect"`
	Reason           string          `json:"reason,omitempty" tstype:"ListTakenOffReason"`
	Cause            shopping.Cause  `json:"cause"`
	FromQty          *int            `json:"fromQty,omitempty"`
	ToQty            *int            `json:"toQty,omitempty"`
	N                *int            `json:"n,omitempty"`
	ActorUserID      *string         `json:"actorUserId"`
	ActorDisplayName *string         `json:"actorDisplayName"`
	At               string          `json:"at"`
	TripSeq          int             `json:"tripSeq"`
}

// ListEditResponse says who changed a list line this trip. Both actor
// fields are null when that isn't known.
type ListEditResponse struct {
	ActorUserID      *string `json:"actorUserId"`
	ActorDisplayName *string `json:"actorDisplayName"`
	At               *string `json:"at"`
}

type NeedsAttentionFixTarget struct {
	EntryID    *string `json:"entryId"`
	ItemID     *string `json:"itemId"`
	GroupID    *string `json:"groupId"`
	ProductID  *string `json:"productId"`
	ProviderID *string `json:"providerId"`
}

type NeedsAttentionFixResponse struct {
	Code    string                  `json:"code" tstype:"NeedsAttentionFixCode"`
	Allowed bool                    `json:"allowed"`
	Who     *NeedsAttentionWho      `json:"who" tstype:"{ role: 'owner' } | null"`
	Target  NeedsAttentionFixTarget `json:"target"`
}

// NeedsAttentionResponse mirrors attention.NeedsAttention on the wire.
type NeedsAttentionResponse struct {
	Reason string                    `json:"reason" tstype:"NeedsAttentionReason"`
	Detail string                    `json:"detail,omitempty"`
	Others []string                  `json:"others" tstype:"NeedsAttentionReason[]"`
	Fix    NeedsAttentionFixResponse `json:"fix"`
	Stuck  bool                      `json:"stuck"`
}

// ShoppingListBasis is the arithmetic behind one entry's computed quantity.
type ShoppingListBasis struct {
	Mode           string `json:"mode" tstype:"ReplenishmentMode"`
	TargetQuantity *int   `json:"targetQuantity,omitempty"`
	InstanceCount  int    `json:"instanceCount"`
	ConsumedUnits  int    `json:"consumedUnits"`
	Requested      int    `json:"requested"`
}

// ShoppingListGroupMemberResponse is one product the shopper can buy for a group line.
type ShoppingListGroupMemberResponse struct {
	ItemID        string   `json:"itemId"`
	ProductID     string   `json:"productId"`
	Name          string   `json:"name"`
	ImageURL      string   `json:"imageUrl,omitempty"`
	Brand         string   `json:"brand,omitempty"`
	NetAmount     *float64 `json:"netAmount,omitempty"`
	NetUnit       string   `json:"netUnit,omitempty" tstype:"'oz' | 'fl oz'"`
	PackCount     *int     `json:"packCount,omitempty"`
	OnHand        int      `json:"onHand"`
	LastStockedAt *string  `json:"lastStockedAt,omitempty"`
	Barcodes      []string `json:"barcodes,omitempty"`
}

// ShoppingListGroupResponse is the product group a line was planned for.
type ShoppingListGroupResponse struct {
	ID            string                            `json:"id"`
	Name          string                            `json:"name"`
	Rule          string                            `json:"rule" tstype:"GroupRule"`
	RuleConfirmed bool                              `json:"ruleConfirmed"`
	Members       []ShoppingListGroupMemberResponse `json:"members"`
	// UsualItemID is the member the group rule picks, ignoring any swap made for this trip.
	UsualItemID string `json:"usualItemId,omitempty"`
}

type ShoppingListStoreInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Kind          string `json:"kind"`
	CanSendToCart bool   `json:"canSendToCart"`
}

type OffListZeroForTripResponse struct {
	EntryID          string  `json:"entryId"`
	ProviderID       string  `json:"providerId"`
	ActorUserID      *string `json:"actorUserId"`
	ActorDisplayName *string `json:"actorDisplayName"`
	SetAt            *string `json:"setAt"`
}

type OffListRowResponse struct {
	ID             string                      `json:"id"`
	ItemID         string                      `json:"itemId,omitempty"`
	GroupID        string                      `json:"groupId,omitempty"`
	ProductID      string                      `json:"productId,omitempty"`
	Name           string                      `json:"name"`
	OffListReason  string                      `json:"offListReason"`
	Quantity       int                         `json:"quantity,omitempty"`
	Basis          *ShoppingListBasis          `json:"basis,omitempty"`
	PlanBasis      *ShoppingListPlanBasis      `json:"planBasis,omitempty"`
	Sent           int                         `json:"sent"`
	StoreID        *string                     `json:"storeId"`
	CanSendToCart  bool                        `json:"canSendToCart"`
	LastChange     *ListLineChangeResponse     `json:"lastChange,omitempty"`
	NeedsAttention *NeedsAttentionResponse     `json:"needsAttention"`
	ZeroForTrip    *OffListZeroForTripResponse `json:"zeroForTrip,omitempty"`
	// Blockers and Goal explain a saved group amount goal that can't be counted.
	Blockers []group.Blocker   `json:"blockers,omitempty"`
	Goal     *supply.GroupGoal `json:"goal,omitempty"`
}

type AttentionGroupResponse struct {
	Reason  string   `json:"reason" tstype:"NeedsAttentionReason"`
	Detail  string   `json:"detail,omitempty"`
	Count   int      `json:"count"`
	Stuck   int      `json:"stuck"`
	RowKeys []string `json:"rowKeys"`
}

type StoreDisabledResponse struct {
	ProviderID string `json:"providerId"`
}

// ShoppingListStatusEntryResponse is one status=1 items[] row (default GET unchanged).
type ShoppingListStatusEntryResponse struct {
	ShoppingListEntryResponse `json:",inline"`
	Name                      string                  `json:"name"`
	NeedsAttention            *NeedsAttentionResponse `json:"needsAttention"`
}

// CartStateResponse says whether the next send to a provider starts a new cart
// or adds to the open one. Keyed by provider id in the status response.
type CartStateResponse struct {
	State         string `json:"state" tstype:"'new' | 'open'"`
	OpenSince     string `json:"openSince,omitempty"`
	SentLines     int    `json:"sentLines"`
	RestartReason string `json:"restartReason,omitempty" tstype:"'put_away' | 'stale'"`
}

// ShoppingListStatusResponse is GET ?status=1.
type ShoppingListStatusResponse struct {
	Cursor          string                            `json:"cursor"`
	ListStale       bool                              `json:"listStale"`
	Items           []ShoppingListStatusEntryResponse `json:"items"`
	OffList         []OffListRowResponse              `json:"offList"`
	Stores          []ShoppingListStoreInfo           `json:"stores"`
	AttentionGroups []AttentionGroupResponse          `json:"attentionGroups"`
	StoreDisabled   *StoreDisabledResponse            `json:"storeDisabled"`
	LastTripEndedAt *string                           `json:"lastTripEndedAt"`
	LastTripEndedBy *string                           `json:"lastTripEndedBy" tstype:"'new_cart' | 'put_away' | null"`
	Cart            map[string]CartStateResponse      `json:"cart"`
}

// ShoppingListEntryResponse is the API representation of a shopping list entry.
type ShoppingListEntryResponse struct {
	ID     string `json:"id"`
	ItemID string `json:"itemId"`
	// Quantity is what a send provisions: the adjustment when one is set,
	// otherwise the computed quantity.
	Quantity          int                        `json:"quantity"`
	Source            string                     `json:"source" tstype:"'auto' | 'manual'"`
	Note              string                     `json:"note"`
	PurchasedAt       *string                    `json:"purchasedAt"` // ISO 8601 or null
	ReplenishmentMode string                     `json:"replenishmentMode,omitempty" tstype:"ReplenishmentMode"`
	Provider          string                     `json:"provider,omitempty"`
	ComputedQuantity  int                        `json:"computedQuantity,omitempty"`
	Adjustment        *int                       `json:"adjustment,omitempty"`
	Basis             *ShoppingListBasis         `json:"basis,omitempty"`
	Group             *ShoppingListGroupResponse `json:"group,omitempty"`
	PlanBasis         *ShoppingListPlanBasis     `json:"planBasis,omitempty"`
	Sent              int                        `json:"sent"`
	StoreID           *string                    `json:"storeId"`
	// StoreIDs are the stores that carry the line; absent when untagged.
	StoreIDs       []string                `json:"storeIds,omitempty"`
	CanSendToCart  bool                    `json:"canSendToCart"`
	Touched        bool                    `json:"touched,omitempty"`
	Edited         *ListEditResponse       `json:"edited,omitempty"`
	LastChange     *ListLineChangeResponse `json:"lastChange,omitempty"`
	LineKey        string                  `json:"lineKey,omitempty"`
	NeedsAttention *NeedsAttentionResponse `json:"needsAttention,omitempty"`
	// LineDisplayName is the row label used when building offList; not emitted on items[].
	LineDisplayName string `json:"-"`
}

type ShoppingPlanTarget struct {
	Kind  string `json:"kind"`
	Value int    `json:"value,omitempty"`
	Par   int    `json:"par,omitempty"`
	Goal  int    `json:"goal,omitempty"`
	Unit  string `json:"unit,omitempty"`
	// Units is a months target's stock level in item units (the measured pace
	// over the window); absent until the pace can be measured.
	Units *int `json:"units,omitempty"`
}

type NeedsAttentionWho struct {
	Role string `json:"role"`
}

// ShoppingListBoughtLine is one line marked bought this trip that has not been
// stocked in yet. PATCH the line with purchased false to move it back.
type ShoppingListBoughtLine struct {
	ID          string   `json:"id"`
	ItemID      string   `json:"itemId"`
	GroupID     string   `json:"groupId,omitempty"`
	Name        string   `json:"name"`
	Quantity    int      `json:"quantity"`
	Source      string   `json:"source" tstype:"'auto' | 'manual'"`
	PurchasedAt string   `json:"purchasedAt"`
	StoreIDs    []string `json:"storeIds,omitempty"`
}

// ShoppingListBoughtResponse is GET /api/shopping-list/bought, newest first.
type ShoppingListBoughtResponse struct {
	Items []ShoppingListBoughtLine `json:"items"`
}

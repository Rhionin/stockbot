package attention

// FixTarget holds navigation ids for a needs-attention fix.
type FixTarget struct {
	EntryID    *string `json:"entryId"`
	ItemID     *string `json:"itemId"`
	GroupID    *string `json:"groupId"`
	ProductID  *string `json:"productId"`
	ProviderID *string `json:"providerId"`
}

// Fix is the full wire fix object (rev2 §3.2).
type Fix struct {
	Code    string    `json:"code"`
	Allowed bool      `json:"allowed"`
	Who     *FixWho   `json:"who"`
	Target  FixTarget `json:"target"`
}

type FixWho struct {
	Role string `json:"role"`
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	v := s
	return &v
}

// fixForFact builds the fix for one emittable reason.
func fixForFact(reason Reason, entryID, itemID, groupID, providerID string, viewerIsOwner bool) Fix {
	target := FixTarget{
		EntryID:    strPtr(entryID),
		ItemID:     strPtr(itemID),
		GroupID:    strPtr(groupID),
		ProviderID: strPtr(providerID),
	}
	switch reason {
	case ReasonNotConnected, ReasonReconnectRequired:
		fix := Fix{
			Code:    "connect_store",
			Allowed: viewerIsOwner,
			Target:  FixTarget{ItemID: target.ItemID, GroupID: target.GroupID, ProviderID: target.ProviderID},
		}
		if !viewerIsOwner {
			fix.Who = &FixWho{Role: "owner"}
		}
		return fix
	case ReasonSendUnsure:
		return Fix{Code: "resolve_unknown", Allowed: true, Who: nil, Target: target}
	case ReasonSendFailed:
		return Fix{Code: "none", Allowed: false, Who: nil, Target: target}
	case ReasonNotPlanned:
		return Fix{Code: "none", Allowed: false, Who: nil, Target: FixTarget{GroupID: strPtr(groupID)}}
	case ReasonNoBarcode, ReasonNoStoreMatch:
		return Fix{Code: "none", Allowed: false, Who: nil, Target: target}
	default:
		return Fix{Code: "none", Allowed: false, Who: nil, Target: target}
	}
}

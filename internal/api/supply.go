package api

type SupplySettingsResponse struct {
	Months     int    `json:"months"`
	Opening    bool   `json:"opening"`
	WipePhrase string `json:"wipePhrase"`
}

type SupplyOverrideResponse struct {
	WindowMonths *int `json:"windowMonths,omitempty"`
	Quantity     *int `json:"quantity,omitempty"`
}

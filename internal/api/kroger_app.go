package api

// KrogerApp is the GET shape for a household store app.
type KrogerApp struct {
	Configured    bool                   `json:"configured"`
	ClientIDLast4 *string                `json:"clientIdLast4"`
	RedirectURI   *string                `json:"redirectUri"`
	Modality      *string                `json:"modality"`
	ProductAccess KrogerAppProductAccess `json:"productAccess"`
	Status        KrogerAppStatus        `json:"status"`
	CanManage     bool                   `json:"canManage"`
}

// KrogerAppTest is the test result payload.
type KrogerAppTest struct {
	OK   bool              `json:"ok"`
	Code KrogerAppTestCode `json:"code,omitempty"`
}

// KrogerAppStatus is where a household stands with its store app.
type KrogerAppStatus string

// KrogerAppProductAccess says whether the saved keys can read products.
type KrogerAppProductAccess string

// KrogerAppTestCode names why a key test failed or came back limited.
type KrogerAppTestCode string

const (
	KrogerAppNotSetUp       KrogerAppStatus = "not_set_up"
	KrogerAppReadyToConnect KrogerAppStatus = "ready_to_connect"
	KrogerAppConnected      KrogerAppStatus = "connected"
	KrogerAppNeedsReconnect KrogerAppStatus = "needs_reconnect"
)

const (
	ProductAccessYes     KrogerAppProductAccess = "true"
	ProductAccessNo      KrogerAppProductAccess = "false"
	ProductAccessUnknown KrogerAppProductAccess = "unknown"
)

const (
	// TestRedirectMismatch is reserved: the key test does not return it yet, but
	// the setup screen already handles it.
	TestRedirectMismatch  KrogerAppTestCode = "redirect_mismatch"
	TestWrongKeys         KrogerAppTestCode = "wrong_keys"
	TestKrogerUnreachable KrogerAppTestCode = "kroger_unreachable"
	TestNoProductAccess   KrogerAppTestCode = "no_product_access"
)

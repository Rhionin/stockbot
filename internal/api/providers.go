package api

// ProviderCapabilities represents the five capability dimensions of a provider.
type ProviderCapabilities struct {
	Auth         string `json:"auth"`
	Delivery     string `json:"delivery"`
	Confirmation string `json:"confirmation"`
	Mutation     string `json:"mutation"`
	Identity     string `json:"identity"`
}

// CredentialView is safe to return from GET. It never includes a client secret.
type CredentialView struct {
	ClientID    string `json:"clientId"`
	RedirectURI string `json:"redirectUri"`
	Modality    string `json:"modality"`
	SecretSet   bool   `json:"secretSet"`
	Source      string `json:"source" tstype:"'saved' | 'environment' | 'none'"`
}

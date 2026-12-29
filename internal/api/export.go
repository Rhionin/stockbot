package api

// ExportJobCreated answers POST /api/export.
type ExportJobCreated struct {
	JobID  string `json:"jobId"`
	Status string `json:"status" tstype:"'pending' | 'ready'"`
}

// ExportJobResponse answers GET /api/export/{id}.
type ExportJobResponse struct {
	JobID     string `json:"jobId"`
	Status    string `json:"status" tstype:"'pending' | 'ready' | 'failed'"`
	JSONURL   string `json:"jsonUrl"`
	CSVURL    string `json:"csvUrl"`
	ExpiresAt string `json:"expiresAt"`
}

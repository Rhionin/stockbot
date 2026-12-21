package server

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/export"
	"github.com/google/uuid"
)

const exportTTL = 15 * time.Minute

// One household keeps a few recent bundles. The server keeps a small pile
// so a flood of exports cannot hold every household's zip in memory.
const (
	maxHouseholdExports = 3
	maxServerExports    = 24
)

type savedExport struct {
	id          string
	householdID string
	bundle      export.Bundle
	expires     time.Time
}

type exportJobs struct {
	mu       sync.Mutex
	jobs     map[string]*savedExport
	building map[string]int
}

func (s *accounts) registerExportRoutes(apiMux *http.ServeMux) {
	apiMux.HandleFunc("POST /api/export", accountJSON(s, s.createExport))
	apiMux.HandleFunc("GET /api/export/{id}", accountJSON(s, s.exportStatus))
	apiMux.HandleFunc("GET /api/export/{id}/download", accountJSON(s, s.exportFile("application/zip", "stockbot-export.zip", func(b export.Bundle) []byte { return b.Zip })))
	apiMux.HandleFunc("GET /api/export/{id}/stockbot-export.json", accountJSON(s, s.exportFile("application/json", "stockbot-export.json", func(b export.Bundle) []byte { return b.JSON })))
	apiMux.HandleFunc("GET /api/export/{id}/items.csv", accountJSON(s, s.exportFile("text/csv; charset=utf-8", "items.csv", func(b export.Bundle) []byte { return b.ItemsCSV })))
	apiMux.HandleFunc("GET /api/export/{id}/shopping-list.csv", accountJSON(s, s.exportFile("text/csv; charset=utf-8", "shopping-list.csv", func(b export.Bundle) []byte { return b.ShoppingCSV })))
	// The contract names the export routes under /api/household/exports too;
	// the app uses /api/export. Both reach the same handlers, so keep the pair
	// in step until the contract drops one.
	apiMux.HandleFunc("POST /api/household/exports", accountJSON(s, s.createExport))
	apiMux.HandleFunc("GET /api/household/exports/{id}", accountJSON(s, s.exportStatus))
	apiMux.HandleFunc("GET /api/household/exports/{id}/download", accountJSON(s, s.exportFile("application/zip", "stockbot-export.zip", func(b export.Bundle) []byte { return b.Zip })))
	apiMux.HandleFunc("GET /api/households/{id}/export", accountJSON(s, s.householdExport))
}

func (s *accounts) createExport(req Request[noBody, noBody], p auth.Principal) (any, error) {
	p, err := s.ownerHousehold(req.Context, p, "")
	if err != nil {
		return nil, err
	}
	if err := s.beginExport(p.HouseholdID); err != nil {
		return nil, err
	}
	defer s.endExport(p.HouseholdID)
	bundle, err := s.buildExport(req.Context, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	job := s.saveExport(p.HouseholdID, bundle)
	return jsonStatus(http.StatusAccepted, struct {
		JobID  string `json:"jobId"`
		Status string `json:"status"`
	}{JobID: job.id, Status: "ready"}), nil
}

func (s *accounts) exportStatus(req Request[noBody, idPath], p auth.Principal) (any, error) {
	job, err := s.exportForOwner(req.Context, p, req.PathParams.ID)
	if err != nil {
		return nil, err
	}
	expires := job.expires.UTC().Format(time.RFC3339)
	return struct {
		JobID     string `json:"jobId"`
		Status    string `json:"status"`
		JSONURL   string `json:"jsonUrl"`
		CSVURL    string `json:"csvUrl"`
		ExpiresAt string `json:"expiresAt"`
	}{
		JobID: job.id, Status: "ready",
		JSONURL:   "/api/export/" + job.id + "/stockbot-export.json",
		CSVURL:    "/api/export/" + job.id + "/items.csv",
		ExpiresAt: expires,
	}, nil
}

// exportFile serves one file of a saved export as a download. Streaming a
// file does not fit the JSON writer, so the route answers with an attachment.
func (s *accounts) exportFile(contentType, filename string, pick func(export.Bundle) []byte) accountHandler[noBody, idPath, any] {
	return func(req Request[noBody, idPath], p auth.Principal) (any, error) {
		job, err := s.exportForOwner(req.Context, p, req.PathParams.ID)
		if err != nil {
			return nil, err
		}
		if err := s.auditExport(req.Context, job.householdID); err != nil {
			return nil, err
		}
		return attachment(contentType, filename, pick(job.bundle)), nil
	}
}

func (s *accounts) householdExport(req Request[noBody, idPath], p auth.Principal) (any, error) {
	p, err := s.ownerHousehold(req.Context, p, req.PathParams.ID)
	if err != nil {
		return nil, err
	}
	bundle, err := s.buildExport(req.Context, p.HouseholdID)
	if err != nil {
		return nil, err
	}
	if err := s.auditExport(req.Context, p.HouseholdID); err != nil {
		return nil, err
	}
	return attachment("application/zip", "stockbot-export.zip", bundle.Zip), nil
}

func (s *accounts) ownerHousehold(ctx context.Context, p auth.Principal, householdID string) (auth.Principal, error) {
	if householdID == "" {
		householdID = p.HouseholdID
	}
	if householdID == "" {
		return auth.Principal{}, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation, Field: householdHeader}
	}
	if err := s.svc.ExportAllowed(ctx, p.UserID, householdID); err != nil {
		return auth.Principal{}, err
	}
	p.HouseholdID = householdID
	p.Role = "owner"
	return p, nil
}

func (s *accounts) buildExport(ctx context.Context, householdID string) (export.Bundle, error) {
	bundle, err := export.Build(ctx, s.db(), householdID, s.svc.Now())
	if errors.Is(err, export.ErrNotFound) {
		return export.Bundle{}, &auth.Error{Code: auth.CodeNotFound, Message: auth.SentenceNotFound}
	}
	return bundle, err
}

func (s *accounts) beginExport(householdID string) error {
	s.exports.mu.Lock()
	defer s.exports.mu.Unlock()
	s.sweepExportsLocked()
	if s.exports.building[householdID] > 0 || s.exportCountLocked(householdID) >= maxHouseholdExports || s.exportCountLocked("") >= maxServerExports {
		return auth.AsError(auth.ErrBusy)
	}
	if s.exports.building == nil {
		s.exports.building = map[string]int{}
	}
	s.exports.building[householdID]++
	return nil
}

func (s *accounts) endExport(householdID string) {
	s.exports.mu.Lock()
	defer s.exports.mu.Unlock()
	if s.exports.building[householdID] > 0 {
		s.exports.building[householdID]--
	}
}

func (s *accounts) exportCountLocked(householdID string) int {
	n := 0
	for _, saved := range s.exports.jobs {
		if householdID == "" || saved.householdID == householdID {
			n++
		}
	}
	return n
}

func (s *accounts) sweepExportsLocked() {
	if s.exports.jobs == nil || s.svc == nil {
		return
	}
	now := s.svc.Now()
	for id, saved := range s.exports.jobs {
		if !now.Before(saved.expires) {
			delete(s.exports.jobs, id)
		}
	}
}

func (s *accounts) auditExport(ctx context.Context, householdID string) error {
	p, ok := auth.PrincipalFrom(ctx)
	actor := ""
	if ok {
		actor = p.UserID
	}
	return s.svc.RecordExport(ctx, "account", actor, householdID)
}

func (s *accounts) exportForOwner(ctx context.Context, p auth.Principal, id string) (*savedExport, error) {
	job, ok := s.lookupExport(id)
	if !ok {
		return nil, &auth.Error{Code: auth.CodeNotFound, Message: auth.SentenceNotFound}
	}
	if err := s.svc.ExportAllowed(ctx, p.UserID, job.householdID); err != nil {
		return nil, err
	}
	return job, nil
}

func (s *accounts) saveExport(householdID string, bundle export.Bundle) *savedExport {
	job := &savedExport{
		id: uuid.NewString(), householdID: householdID, bundle: bundle,
		expires: s.svc.Now().Add(exportTTL),
	}
	s.exports.mu.Lock()
	defer s.exports.mu.Unlock()
	if s.exports.jobs == nil {
		s.exports.jobs = map[string]*savedExport{}
	}
	s.sweepExportsLocked()
	s.exports.jobs[job.id] = job
	return job
}

func (s *accounts) lookupExport(id string) (*savedExport, bool) {
	s.exports.mu.Lock()
	defer s.exports.mu.Unlock()
	job := s.exports.jobs[id]
	if job == nil || s.svc == nil || !s.svc.Now().Before(job.expires) {
		if job != nil {
			delete(s.exports.jobs, id)
		}
		return nil, false
	}
	return job, true
}

func writeAttachment(w http.ResponseWriter, contentType, filename string, body []byte) {
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

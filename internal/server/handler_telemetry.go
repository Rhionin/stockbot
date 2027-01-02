package server

import (
	"bytes"
	"errors"
	"io"
	"net/http"

	"github.com/Rhionin/stockbot/internal/telemetry"
	"github.com/go-json-experiment/json"
)

// maxClientReportBytes bounds a browser report. The fields are short on
// purpose; anything larger is rejected rather than stored.
const maxClientReportBytes = 4096

// The page sends its reports in batches (a JSON array) so a page load costs
// one request, not one per API call. A batch holds at most
// maxClientBatchReports reports and maxClientBatchBytes in all.
const (
	maxClientBatchReports = 32
	maxClientBatchBytes   = 32 * 1024
)

// TelemetryHandler serves the in-process snapshot and accepts browser reports.
type TelemetryHandler struct {
	Registry *telemetry.Registry
}

// Get implements GET /api/telemetry.
func (h *TelemetryHandler) Get(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.Registry.Snapshot())
}

// PostClient implements POST /api/telemetry/client. The body is one report
// object or an array of them.
func (h *TelemetryHandler) PostClient(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxClientBatchBytes))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, r, http.StatusBadRequest, codePayloadTooLarge, "report is too large")
			return
		}
		writeError(w, r, http.StatusBadRequest, codeValidation, "invalid report")
		return
	}
	reports, err := decodeClientReports(body)
	if errors.Is(err, errClientReportTooLarge) {
		writeError(w, r, http.StatusBadRequest, codePayloadTooLarge, "report is too large")
		return
	}
	if err != nil {
		writeError(w, r, http.StatusBadRequest, codeValidation, "invalid report")
		return
	}
	if err := h.Registry.AcceptClientReports(reports); err != nil {
		writeError(w, r, http.StatusBadRequest, codeValidation, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

var (
	errClientReportTooLarge = errors.New("report is too large")
	errClientReportInvalid  = errors.New("invalid report")
)

func decodeClientReports(body []byte) ([]telemetry.InboundReport, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		var batch []telemetry.InboundReport
		if err := json.Unmarshal(trimmed, &batch); err != nil || len(batch) == 0 {
			return nil, errClientReportInvalid
		}
		if len(batch) > maxClientBatchReports {
			return nil, errClientReportTooLarge
		}
		return batch, nil
	}
	if len(body) > maxClientReportBytes {
		return nil, errClientReportTooLarge
	}
	var one telemetry.InboundReport
	if err := json.Unmarshal(trimmed, &one); err != nil {
		return nil, errClientReportInvalid
	}
	return []telemetry.InboundReport{one}, nil
}

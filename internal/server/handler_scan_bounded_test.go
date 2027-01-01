package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/scan"
	"github.com/Rhionin/stockbot/internal/tenant"
)

func listedScanIDs(t *testing.T, body []byte) []string {
	t.Helper()
	type row struct {
		ID string `json:"id"`
	}
	var rows []row
	if strings.HasPrefix(string(body), "{") {
		var envelope struct {
			Scans []row `json:"scans"`
		}
		if err := json.Unmarshal(body, &envelope); err != nil {
			t.Fatal(err)
		}
		rows = envelope.Scans
	} else if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	ids := make([]string, len(rows))
	for i, row := range rows {
		ids[i] = row.ID
	}
	return ids
}

func seedBoundedScans(t *testing.T, env testEnv, committed int) {
	t.Helper()
	at := time.Date(2026, 5, 1, 8, 0, 0, 0, time.UTC)
	for i := range committed {
		seedLooseScan(env, fmt.Sprintf("done-%03d", i), fmt.Sprintf("0100%08d", i), scan.StockIn, 1, nil, scan.Committed, at.Add(time.Duration(i)*time.Minute))
	}
	seedLooseScan(env, "open-a", "020000000001", scan.StockIn, 1, nil, scan.Pending, at.Add(-time.Hour))
	seedLooseScan(env, "open-b", "020000000002", scan.StockIn, 1, nil, scan.Flagged, at.Add(-2*time.Hour))
	seedLooseScan(env, "gone", "020000000003", scan.StockIn, 1, nil, scan.Cancelled, at)
}

func TestScanQueueReturnsOnlyOpenRowsOldestFirst(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	seedBoundedScans(t, env, scan.HistoryPageSize*3)
	seedLooseScan(env, "open-qr", "https://example.test/qr", scan.StockIn, 1, nil, scan.QR, time.Date(2026, 5, 1, 7, 30, 0, 0, time.UTC))
	other, err := tenant.New(cedarHousehold(t, env.DB))
	if err != nil {
		t.Fatal(err)
	}
	direction := scan.StockIn
	if _, err := scan.NewQueue(env.DB).CreateScanEntry(context.Background(), other, scan.ScanEntry{
		ID: "cedar-open", UserID: "user-9", Barcode: "090000000001", Direction: &direction, UnitCount: 1,
		ScannedAt: time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC), Status: scan.Pending,
	}); err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{"/api/scans", "/api/scans?since=0", "/api/scans?userId=user-1"} {
		got := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, path, "", http.StatusOK))
		if strings.Join(got, ",") != "open-b,open-a,open-qr" {
			t.Fatalf("%s = %v, want the open rows oldest first and nothing from another household", path, got)
		}
	}
}

func TestScanHistoryIsCappedAndPages(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	total := scan.HistoryPageSize*2 + 5
	seedBoundedScans(t, env, total)

	first := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans/history", "", http.StatusOK))
	if len(first) != scan.HistoryPageSize {
		t.Fatalf("first page = %d rows, want %d", len(first), scan.HistoryPageSize)
	}
	if first[len(first)-1] != fmt.Sprintf("done-%03d", total-1) || first[0] != fmt.Sprintf("done-%03d", total-scan.HistoryPageSize) {
		t.Fatalf("first page should be the newest rows oldest-first, got %s..%s", first[0], first[len(first)-1])
	}
	second := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans/history?before="+first[0], "", http.StatusOK))
	if len(second) != scan.HistoryPageSize || second[len(second)-1] != fmt.Sprintf("done-%03d", total-scan.HistoryPageSize-1) {
		t.Fatalf("second page = %v", second)
	}
	third := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans/history?before="+second[0], "", http.StatusOK))
	if len(third) != 5 || third[0] != "done-000" {
		t.Fatalf("third page = %v, want the 5 oldest", third)
	}
	viaList := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans?status=committed", "", http.StatusOK))
	if len(viaList) != scan.HistoryPageSize {
		t.Fatalf("committed list = %d rows, want the same cap", len(viaList))
	}
}

func TestScanHistoryIgnoresAnotherHouseholdsCursor(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	seedBoundedScans(t, env, 3)
	other, err := tenant.New(cedarHousehold(t, env.DB))
	if err != nil {
		t.Fatal(err)
	}
	direction := scan.StockIn
	queue := scan.NewQueue(env.DB)
	if _, err := queue.CreateScanEntry(context.Background(), other, scan.ScanEntry{
		ID: "cedar-done", UserID: "user-9", Barcode: "090000000002", Direction: &direction, UnitCount: 1,
		ScannedAt: time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC), Status: scan.Committed,
	}); err != nil {
		t.Fatal(err)
	}
	got := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans/history", "", http.StatusOK))
	if strings.Join(got, ",") != "done-000,done-001,done-002" {
		t.Fatalf("history = %v, want only this household's rows", got)
	}
	// A cursor naming another household's row matches nothing there, so the
	// subquery yields NULL and the page is empty rather than leaking rows.
	got = listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans/history?before=cedar-done", "", http.StatusOK))
	if len(got) != 0 {
		t.Fatalf("foreign cursor returned %v", got)
	}
}

func TestScanQueueRejectsBefore(t *testing.T) {
	handler, env := setupTestWithDB(t)
	finishOpening(env)
	seedBoundedScans(t, env, 3)
	for _, path := range []string{"/api/scans?before=done-001", "/api/scans?status=pending&before=done-001", "/api/scans?status=qr&before=x"} {
		exchangeJSON(t, handler, http.MethodGet, path, "", http.StatusBadRequest)
	}
	got := listedScanIDs(t, exchangeJSON(t, handler, http.MethodGet, "/api/scans?status=committed&before=done-002", "", http.StatusOK))
	if strings.Join(got, ",") != "done-000,done-001" {
		t.Fatalf("committed before = %v", got)
	}
}

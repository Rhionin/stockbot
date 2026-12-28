package main

import (
	"context"
	"database/sql"
	"io"
	"runtime"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/auth"
)

func bootDirectScannerFixture(t *testing.T) (*auth.Service, *sql.DB, string, string) {
	t.Helper()
	t.Setenv("STOCK_IN_CONTROL_BARCODE", "IN")
	t.Setenv("STOCK_OUT_CONTROL_BARCODE", "OUT")
	t.Setenv("SCAN_INPUT", "")
	t.Setenv("SCANNER_DEVICE", t.TempDir()+"/missing-scanner")

	db := newCartDB(t)
	dir := t.TempDir()
	svc := auth.NewService(db, dir)
	ctx := context.Background()
	if err := svc.Boot(ctx); err != nil {
		t.Fatal(err)
	}
	code, err := auth.ReadSetupCode(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RedeemSetup(ctx, code, "Nia North", "nia@example.test", "correct horse", ""); err != nil {
		t.Fatal(err)
	}
	user, err := svc.Authenticate(ctx, "nia@example.test", "correct horse")
	if err != nil {
		t.Fatal(err)
	}
	var house string
	if err := db.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&house); err != nil {
		t.Fatal(err)
	}
	if _, err := auth.DirectScanner(ctx, db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO devices (id, household_id, kind, label, created_at, last_seen_at)
		VALUES ('hub-1', ?, ?, 'hub-1', ?, ?)`, house, string(auth.DeviceKindPiHub),
		time.Now().UTC().Format(time.RFC3339), time.Now().UTC().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	return svc, db, user.ID, house
}

func operatorCounts(t *testing.T, svc *auth.Service, house string) (online, offline int) {
	t.Helper()
	list, err := svc.ListAllHouseholdsForOperator(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range list {
		if row.ID == house {
			return row.ScannersOnline, row.ScannersOffline
		}
	}
	t.Fatalf("household %s missing from operator list", house)
	return 0, 0
}

func TestStartupHidesDirectScannerWhenNoScannerIsPlugged(t *testing.T) {
	svc, db, userID, house := bootDirectScannerFixture(t)
	ctx := context.Background()

	listener, ok := loadScanListenerConfigWithSource()
	if !ok {
		t.Fatal("valid control barcodes must give a listener config")
	}
	wireDirectScanner(svc, listener, ok)

	devices, err := svc.ListDevices(ctx, userID, house)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range devices {
		if d.Kind == string(auth.DeviceKindDirect) {
			t.Fatalf("direct scanner listed with no scanner connected: %+v", d)
		}
	}
	var direct int
	if err := db.QueryRow(`SELECT COUNT(*) FROM devices WHERE kind = 'direct'`).Scan(&direct); err != nil || direct != 1 {
		t.Fatalf("direct row must still exist so the wiring is what hides it: %d %v", direct, err)
	}
	if online, offline := operatorCounts(t, svc, house); online != 1 || offline != 0 {
		t.Fatalf("operator counts online=%d offline=%d, want the hub only (1, 0)", online, offline)
	}
}

func TestStartupListsDirectScannerOnlineWhenScannerIsConnected(t *testing.T) {
	svc, _, userID, house := bootDirectScannerFixture(t)
	ctx, cancel := context.WithCancel(context.Background())

	listener, ok := loadScanListenerConfigWithSource()
	if !ok {
		t.Fatal("valid control barcodes must give a listener config")
	}
	pr, pw := io.Pipe()
	listener.Open = func(string) (io.ReadCloser, bool, error) { return pr, true, nil }
	done := make(chan struct{})
	go func() {
		defer close(done)
		listener.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		pw.Close()
		pr.Close()
		<-done
	})
	deadline := time.Now().Add(5 * time.Second)
	for !listener.Status().Connected {
		if time.Now().After(deadline) {
			t.Fatal("listener never reported a connected scanner")
		}
		runtime.Gosched()
	}
	wireDirectScanner(svc, listener, ok)

	devices, err := svc.ListDevices(context.Background(), userID, house)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, d := range devices {
		if d.Kind == string(auth.DeviceKindDirect) {
			found = true
			if !d.Online {
				t.Fatalf("connected direct scanner must be online: %+v", d)
			}
		}
	}
	if !found {
		t.Fatal("connected direct scanner must be listed")
	}
	if online, _ := operatorCounts(t, svc, house); online != 2 {
		t.Fatalf("operator online count = %d, want hub + direct (2)", online)
	}
}

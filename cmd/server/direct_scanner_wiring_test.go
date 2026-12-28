package main

import (
	"context"
	"testing"

	"github.com/Rhionin/stockbot/internal/auth"
)

func TestStartupHidesDirectScannerWhenNoScannerIsPlugged(t *testing.T) {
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

	listener, ok := loadScanListenerConfigWithSource()
	if !ok {
		t.Fatal("valid control barcodes must give a listener config")
	}
	wireDirectScanner(svc, listener, ok)

	devices, err := svc.ListDevices(ctx, user.ID, house)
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
}

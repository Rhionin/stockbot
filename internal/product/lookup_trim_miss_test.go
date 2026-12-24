package product

import (
	"context"
	"testing"
)

// Pins that the confirmed-miss gate and the miss recorder use the ASCII-trimmed
// barcode: a padded scan records the trimmed key, and a later unpadded scan of
// the same barcode is answered by the gate without another upstream call.
func TestLookupService_ConfirmedMissUsesTrimmedKey(t *testing.T) {
	db := setupTestDB(t)
	catalog := NewCatalog(db)
	scope := primaryScope(t, db)
	ctx := context.Background()
	upstreamCalls := 0
	service := &LookupService{
		Catalog: catalog,
		Upstream: mockUpstream{fn: func(ctx context.Context, barcode string) FanOutResult {
			upstreamCalls++
			return FanOutResult{Outcome: FanOutConfirmedMiss}
		}},
	}
	const upc = "036000291452"

	if _, err := service.Lookup(ctx, scope, "\t "+upc+"\r\n"); err != nil {
		t.Fatal(err)
	}
	if upstreamCalls != 1 {
		t.Fatalf("upstream calls after padded scan = %d, want 1", upstreamCalls)
	}
	trimmedMiss, err := catalog.GetBarcodeMiss(ctx, upc)
	if err != nil {
		t.Fatal(err)
	}
	if trimmedMiss == nil {
		t.Fatal("miss was not recorded under the trimmed barcode")
	}
	paddedMiss, err := catalog.GetBarcodeMiss(ctx, " "+upc+" ")
	if err != nil {
		t.Fatal(err)
	}
	if paddedMiss != nil {
		t.Fatal("miss was recorded under the padded barcode")
	}

	if _, err := service.Lookup(ctx, scope, upc); err != nil {
		t.Fatal(err)
	}
	if upstreamCalls != 1 {
		t.Fatalf("unpadded rescan reached upstream (calls=%d), want the miss gate to answer", upstreamCalls)
	}
	if _, err := service.Lookup(ctx, scope, "  "+upc+"\n"); err != nil {
		t.Fatal(err)
	}
	if upstreamCalls != 1 {
		t.Fatalf("padded rescan reached upstream (calls=%d), want the miss gate to answer", upstreamCalls)
	}
}

package auth

import "testing"

func TestOperatorScannerCountsIncludeDirectScannerOnlyWhenAttached(t *testing.T) {
	for _, tc := range []struct {
		name                    string
		attached                bool
		wantOnline, wantOffline int
	}{
		{name: "listener running", attached: true, wantOnline: 1, wantOffline: 1},
		{name: "no listener", attached: false, wantOnline: 0, wantOffline: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, svc, _, house := bootDeviceAPI(t)
			if _, err := DirectScanner(ctx, svc.db); err != nil {
				t.Fatal(err)
			}
			seedOperatorDevice(t, svc.db, house, "hub-1", string(DeviceKindPiHub), "", "")
			svc.SetDirectScanner(func() bool { return tc.attached })

			list, err := svc.ListAllHouseholdsForOperator(ctx)
			if err != nil {
				t.Fatal(err)
			}
			for _, row := range list {
				if row.ID != house {
					continue
				}
				if row.ScannersOnline != tc.wantOnline || row.ScannersOffline != tc.wantOffline {
					t.Fatalf("online=%d offline=%d, want online=%d offline=%d",
						row.ScannersOnline, row.ScannersOffline, tc.wantOnline, tc.wantOffline)
				}
				return
			}
			t.Fatalf("household %s missing from operator list", house)
		})
	}
}

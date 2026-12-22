package auth

import "testing"

func TestDeviceListShowsDirectScannerOnlyWhenAttached(t *testing.T) {
	_, svc, userID, house := bootDeviceAPI(t)
	if _, err := DirectScanner(t.Context(), svc.db); err != nil {
		t.Fatal(err)
	}
	seedOperatorDevice(t, svc.db, house, "hub-1", string(DeviceKindPiHub), "", "")

	find := func() (direct *DeviceView, hub bool) {
		for _, d := range listOrFail(t, svc, userID, house) {
			d := d
			if d.Kind == string(DeviceKindDirect) {
				direct = &d
			}
			if d.ID == "hub-1" {
				hub = true
			}
		}
		return
	}

	svc.SetDirectScannerAttached(true)
	direct, hub := find()
	if direct == nil || !direct.Online || !hub {
		t.Fatalf("attached: direct=%v hub=%v, want online direct and hub", direct, hub)
	}

	svc.SetDirectScannerAttached(false)
	direct, hub = find()
	if direct != nil || !hub {
		t.Fatalf("no listener: direct=%v hub=%v, want hub only", direct, hub)
	}
}
